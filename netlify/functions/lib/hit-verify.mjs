/** Fail-safe production detector and public 200-body helpers for hit / visits-stats.
 *
 * Production is the default. Preview behavior runs only when the request host is
 * clearly a non-production Netlify host:
 *   - any host matching *--quillbench.netlify.app (alias, branch, or deploy-preview)
 *   - localhost
 *   - 127.0.0.1
 *
 * CONTEXT is a Netlify build-time variable and is often unset at function runtime
 * (that is what broke the first #7 prod attempt). Rules:
 *   - CONTEXT === "production": always production (prod-safe), even on an alias host.
 *     Decision for "CONTEXT=production with an alias host": prod-safe. Documented here
 *     and in the r2 handoff. An alias URL whose runtime CONTEXT is production will
 *     use the production store and will not echo store or key, and ?preview=1 is off.
 *   - CONTEXT of deploy-preview, branch-deploy, or dev may also count as non-prod,
 *     but only together with a clearly non-prod host. On quillbench.netlify.app or
 *     a custom domain, those CONTEXT values still count as PRODUCTION (the host is
 *     not clearly non-prod). This keeps a forged or stale CONTEXT from opening the
 *     preview path on the live site.
 *   - Unset or unknown CONTEXT on quillbench.netlify.app or any custom domain is
 *     PRODUCTION.
 *   - A missing or empty Host header is PRODUCTION (prod-safe).
 *     X-Forwarded-Host is never read, even when Host is empty. A
 *     client-set X-Forwarded-Host of a preview alias cannot open the
 *     preview path.
 *
 * Production behavior: store quillbench-visits, public 200 bodies are only {ok:true},
 * ?preview=1 is off, and store/key are never echoed.
 */

export function requestHeader(req, name) {
  const headers = (req && req.headers) || {};
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === want) return Array.isArray(v) ? v[0] : String(v);
  }
  return "";
}

/** Hostname only (lowercase, no port), from the Host header only.
 *  Never reads X-Forwarded-Host. An empty or missing Host returns "". */
export function requestHost(req) {
  const raw = requestHeader(req, "host") || "";
  const first = String(raw).split(",")[0].trim().toLowerCase();
  if (!first) return "";
  if (first.startsWith("[") && first.includes("]")) {
    return first.slice(0, first.indexOf("]") + 1);
  }
  return first.replace(/:\d+$/, "");
}

export function isClearlyNonProdHost(host) {
  const h = String(host || "").toLowerCase();
  if (!h) return false;
  if (h === "localhost" || h === "127.0.0.1") return true;
  // Alias, branch, or deploy-preview: name--quillbench.netlify.app
  if (h.endsWith("--quillbench.netlify.app")) return true;
  return false;
}

/**
 * @param {object} req  The Lambda-compat event (headers, etc.).
 * @returns {boolean} true means production-safe behavior.
 */
export function isProduction(req) {
  const ctx = process.env.CONTEXT;
  // Explicit production context wins, including on an alias host (prod-safe).
  if (ctx === "production") return true;
  const host = requestHost(req);
  // Missing Host: prod-safe.
  if (!host) return true;
  // Clearly a preview or local host, and CONTEXT is not production: preview.
  if (isClearlyNonProdHost(host)) return false;
  // quillbench.netlify.app, a custom domain, or any other non-preview host:
  // PRODUCTION, including unset or unknown CONTEXT, and including
  // deploy-preview / branch-deploy / dev CONTEXT (host is not clearly non-prod).
  return true;
}

export function storeName(req) {
  return isProduction(req) ? "quillbench-visits" : "quillbench-visits-preview";
}

/** Public 200 bodies may echo store (and, for qb-verify, the blob key) only
 *  when not in production. In production return {ok:true} only. */
export function publicOkBody(req, details = {}) {
  if (isProduction(req)) return { ok: true };
  return { ok: true, ...details };
}

export function qbVerifyBody(req, store, key) {
  return publicOkBody(req, { store, key });
}
