// Cloudflare Pages Functions entry point.
// Every /api/* request (see public/_routes.json) is handed to the same Worker
// handler that powers the standalone Worker deployment in src/worker.js.
// Static files in /public are served directly by Pages and never reach here.
// `context.waitUntil` is forwarded so logging/metrics/cache writes run in the
// background after the response is sent.
import worker from "../../src/worker.js";

export const onRequest = (context) => {
  const { request, env, waitUntil } = context;
  const ctx = typeof waitUntil === "function" ? { waitUntil: (promise) => waitUntil(promise) } : undefined;
  return worker.fetch(request, env, ctx);
};
