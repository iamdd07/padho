// Parses third-party ad-unit snippets (Adsterra, Monetag, generic networks) into a
// small, safe, JSON-serialisable description the SPA can mount inside the rewarded-ad
// modal. The snippet is supplied by the site owner via the `AD_UNIT_CODE` env var
// (server-side only), so it is trusted input — but we still validate every field and
// never emit arbitrary HTML/JS to the browser.
//
// Supported snippet shapes:
//   1. Adsterra banner  : `atOptions = { key, format, height, width, params }` + `.../invoke.js`
//   2. Adsterra JS async: `atAsyncOptions.push({ key, format:"js", container, ... })` + `.../invoke.js`
//   3. Native banner    : `<script src=".../invoke.js"></script><div id="container-xxx"></div>`
//   4. Single script    : `<script src="..."></script>` (Social Bar, Direct Link, Popunder, ...)
//   5. Plain URL        : `https://.../invoke.js`

const KEY_RE = /^[A-Za-z0-9_-]{4,128}$/;
const CONTAINER_RE = /^[A-Za-z0-9_-]{1,80}$/;
const FORMAT_RE = /^[a-z0-9_-]{1,24}$/i;

// Normalises `//host/path`, `http://...` and `https://...` to an absolute https URL.
// Returns "" for anything that is not a plain http(s) URL.
export function normalizeAdScriptUrl(raw) {
  let u = String(raw == null ? "" : raw)
    .trim()
    .replace(/&amp;/g, "&");
  if (!u) return "";
  if (!/^(?:https?:)?\/\//i.test(u)) return "";
  if (u.startsWith("//")) u = "https:" + u;
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    parsed.protocol = "https:";
    return parsed.toString();
  } catch {
    return "";
  }
}

function extractBalanced(text, start) {
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

// Tolerant parser for JavaScript object literals (single quotes, unquoted keys,
// trailing commas, comments, nested objects/arrays).
function parseJsLiteral(src) {
  const s = String(src || "");
  let i = 0;
  const fail = () => {
    throw new Error("not a literal");
  };
  const ws = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith("//", i)) {
        const n = s.indexOf("\n", i);
        i = n < 0 ? s.length : n + 1;
      } else if (s.startsWith("/*", i)) {
        const n = s.indexOf("*/", i + 2);
        i = n < 0 ? s.length : n + 2;
      } else break;
    }
  };
  const parseString = () => {
    const q = s[i++];
    let out = "";
    while (i < s.length) {
      const c = s[i++];
      if (c === "\\") {
        const e = s[i++];
        if (e === undefined) break;
        if (e === "n") out += "\n";
        else if (e === "t") out += "\t";
        else if (e === "r") out += "\r";
        else if (e === "u") {
          out += String.fromCharCode(parseInt(s.slice(i, i + 4), 16) || 0);
          i += 4;
        } else if (e === "x") {
          out += String.fromCharCode(parseInt(s.slice(i, i + 2), 16) || 0);
          i += 2;
        } else out += e;
      } else if (c === q) {
        return out;
      } else out += c;
    }
    return fail();
  };
  const parseValue = () => {
    ws();
    const c = s[i];
    if (c === "{") {
      i++;
      const obj = {};
      ws();
      if (s[i] === "}") {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        let key;
        if (s[i] === '"' || s[i] === "'") key = parseString();
        else {
          const m = /^[A-Za-z_$][\w$]*/.exec(s.slice(i));
          if (!m) fail();
          key = m[0];
          i += key.length;
        }
        ws();
        if (s[i++] !== ":") fail();
        obj[key] = parseValue();
        ws();
        if (s[i] === ",") {
          i++;
          ws();
          if (s[i] === "}") {
            i++;
            return obj;
          }
          continue;
        }
        if (s[i] === "}") {
          i++;
          return obj;
        }
        fail();
      }
    }
    if (c === "[") {
      i++;
      const arr = [];
      ws();
      if (s[i] === "]") {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(parseValue());
        ws();
        if (s[i] === ",") {
          i++;
          ws();
          if (s[i] === "]") {
            i++;
            return arr;
          }
          continue;
        }
        if (s[i] === "]") {
          i++;
          return arr;
        }
        fail();
      }
    }
    if (c === '"' || c === "'" || c === "`") return parseString();
    const rest = s.slice(i);
    const num = /^-?(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(rest);
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    const word = /^(true|false|null|undefined)/.exec(rest);
    if (word) {
      i += word[0].length;
      return word[0] === "true" ? true : word[0] === "false" ? false : null;
    }
    return fail();
  };
  const value = parseValue();
  return value && typeof value === "object" ? value : null;
}

function collectScriptUrls(raw) {
  const urls = [];
  const add = (u) => {
    const n = normalizeAdScriptUrl(u);
    if (n && !urls.includes(n)) urls.push(n);
  };
  if (!raw.includes("<")) {
    const trimmed = raw.trim();
    if (trimmed && !/\s/.test(trimmed)) add(trimmed);
  }
  const tagRe = /<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let m;
  while ((m = tagRe.exec(raw))) add(m[1] || m[2] || m[3] || "");
  // Legacy Adsterra snippets build the tag via document.write('<scr'+'ipt src="'+...+'://host/KEY/invoke.js">').
  const inlineRe = /(?:https?:)?\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_./%-]*invoke\.js[A-Za-z0-9_./?&=%#-]*/gi;
  while ((m = inlineRe.exec(raw))) add(m[0]);
  // Prefer the network's invoke.js over any auxiliary script in the snippet.
  return urls.sort((a, b) => Number(/invoke\.js/i.test(b)) - Number(/invoke\.js/i.test(a)));
}

function findLiteralAfter(raw, anchorRe, searchRe) {
  const m = anchorRe.exec(raw);
  if (!m) return null;
  const tail = raw.slice(m.index + m[0].length);
  const rel = searchRe ? tail.search(searchRe) : 0;
  if (rel < 0) return null;
  const brace = tail.indexOf("{", rel);
  if (brace < 0) return null;
  const lit = extractBalanced(tail, brace);
  if (!lit) return null;
  try {
    return parseJsLiteral(lit);
  } catch {
    return null;
  }
}

/**
 * @param {unknown} input raw ad-unit HTML/JS snippet or URL
 * @returns {null | {
 *   kind: "atoptions" | "atasync" | "script",
 *   scriptUrl: string,
 *   key?: string, format?: string, width?: number, height?: number,
 *   params?: Record<string, unknown>, container?: string, async?: boolean
 * }}
 */
export function parseAdUnitCode(input) {
  const raw = String(input == null ? "" : input).trim();
  if (!raw) return null;

  const urls = collectScriptUrls(raw);
  const scriptUrl = urls[0] || "";

  // atAsyncOptions.push({ key, format:"js", container:"...", params:{} })
  const asyncOpts = findLiteralAfter(raw, /\batAsyncOptions\b/, /\.push\s*\(/);
  if (asyncOpts) {
    const key = typeof asyncOpts.key === "string" ? asyncOpts.key.trim() : "";
    if (KEY_RE.test(key)) {
      const contRaw = typeof asyncOpts.container === "string" ? asyncOpts.container.trim() : "";
      const container = CONTAINER_RE.test(contRaw) ? contRaw : `atContainer-${key}`;
      return {
        kind: "atasync",
        scriptUrl: scriptUrl || `https://www.highperformanceformat.com/${key}/invoke.js`,
        key,
        container,
        format: typeof asyncOpts.format === "string" && FORMAT_RE.test(asyncOpts.format) ? asyncOpts.format : "js",
        params: asyncOpts.params && typeof asyncOpts.params === "object" ? asyncOpts.params : {},
        async: true,
      };
    }
  }

  // atOptions = { 'key': '...', 'format': 'iframe', 'height': 250, 'width': 300, 'params': {} }
  const at = findLiteralAfter(raw, /\batOptions\s*=/, null);
  if (at) {
    const key = typeof at.key === "string" ? at.key.trim() : "";
    if (KEY_RE.test(key)) {
      const size = (v, fallback) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.round(Math.min(2000, n)) : fallback;
      };
      return {
        kind: "atoptions",
        scriptUrl: scriptUrl || `https://www.highperformanceformat.com/${key}/invoke.js`,
        key,
        format: typeof at.format === "string" && FORMAT_RE.test(at.format) ? at.format : "iframe",
        width: size(at.width, 300),
        height: size(at.height, 250),
        params: at.params && typeof at.params === "object" ? at.params : {},
      };
    }
  }

  if (scriptUrl) {
    const divMatch = /<div\b[^>]*\bid\s*=\s*["']([^"']+)["']/i.exec(raw);
    const contId = divMatch ? divMatch[1].trim() : "";
    return {
      kind: "script",
      scriptUrl,
      container: CONTAINER_RE.test(contId) ? contId : "",
    };
  }

  return null;
}
