/**
 * Hosts that count as the live Quillbench site.
 * Used by order lookup (requireKnownHost / CORS) and by ordersStoreName
 * so the live orders store is used on the custom domain, not only on
 * quillbench.netlify.app.
 *
 * Preview hosts (*--quillbench.netlify.app) are not live.
 * Subdomains other than www (for example foo.quillbench.app) are not live.
 */
export const NETLIFY_PROD_HOST = "quillbench.netlify.app";
export const LIVE_HOSTS = new Set([
  "quillbench.netlify.app",
  "quillbench.app",
  "www.quillbench.app",
]);

/** Hostname only: lowercase, first of a list, no port. */
export function normalizeHost(host) {
  return String(host || "").toLowerCase().split(",")[0].trim().split(":")[0];
}

export function isLiveHost(host) {
  return LIVE_HOSTS.has(normalizeHost(host));
}

/** Alias, branch, or deploy-preview: name--quillbench.netlify.app */
export function isPreviewHost(host) {
  return /^[a-z0-9-]+--quillbench\.netlify\.app$/.test(normalizeHost(host));
}

/** Request is allowed to run order lookup: live hosts or deploy previews. */
export function isKnownLookupHost(host) {
  const h = normalizeHost(host);
  return isLiveHost(h) || isPreviewHost(h);
}
