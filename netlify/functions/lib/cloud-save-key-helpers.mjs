/** Helpers for the library-key cloud save function. */

import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Single store-name setting.
 *
 * Preview default: qb-cloud-TEST-final, a fresh TEST store. This preview
 * never writes to quillbench-cloud-save or to any prior test store
 * (qb-cloud-TEST, qb-cloud-TEST-r6, qb-cloud-TEST-r4b, qb-cloud-TEST-r13).
 *
 * The function reads QB_CLOUD_SAVE_STORE at request time.
 *   - CONTEXT=production: always quillbench-cloud-save (TEST names refused).
 *   - Any other context: production store refused; default qb-cloud-TEST-final.
 *
 * At publish: set production env QB_CLOUD_SAVE_STORE=quillbench-cloud-save
 * (or rely on the CONTEXT=production default) and rebuild the client with
 * VITE_QB_CLOUD_SAVE_STORE=quillbench-cloud-save. Do not create the env
 * on prod until go-live. The GC signing secret is derived from
 * QB_OWNER_INBOX_KEY (already the source name; do not create it here).
 */
export const PROD_STORE = "quillbench-cloud-save";
export const PREVIEW_DEFAULT_STORE = "qb-cloud-TEST-final";
export const PRIOR_TEST_STORES = Object.freeze([
  "qb-cloud-TEST",
  "qb-cloud-TEST-r6",
  "qb-cloud-TEST-r4b",
  "qb-cloud-TEST-r13",
]);
export const MAX_PART_BYTES = 4 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
export const MAX_PARTS = 7;
export const MAX_LIBRARY_IDS = 50;
export const RATE_LIMIT_WRITES_PER_MIN = 30;
export const ID_RE = /^[0-9a-f]{64}$/;
export const TOKEN_RE = /^[0-9a-f]{64}$/i;
export const ALIAS_HOST = "final-merge--quillbench.netlify.app";
export const ALIAS_ORIGIN = "https://final-merge--quillbench.netlify.app";
export const PROD_HOST = "quillbench.netlify.app";

export function deployContext() {
  return (process.env.CONTEXT || "").trim();
}

export function isProductionContext() {
  return deployContext() === "production";
}

/**
 * Production function runtime: CONTEXT is "production", or CONTEXT is unset
 * and BRANCH/HEAD is main, master, or production (CONTEXT is often unset
 * at function runtime; same lesson as hit-verify).
 *
 * CONTEXT and BRANCH both unset is NOT treated as production here. That
 * case is handled in resolveStoreName / isAllowedPreviewContext by host:
 * the exact live host uses the prod store; a 24-hex permalink and anything
 * else fail closed; local and unit-test runs use the TEST store only
 * through isExplicitTestRuntime() or localhost.
 */
export function isProductionRuntime() {
  if (isProductionContext()) return true;
  if (deployContext()) return false;
  const envBranch = (process.env.BRANCH || process.env.HEAD || "").trim();
  return ["main", "master", "production"].includes(envBranch);
}

/**
 * Explicit unit-test (or forced-off) path for the TEST store when CONTEXT
 * and BRANCH are both unset. Never set QB_CLOUD_SAVE_UNIT_TEST on Netlify.
 * "1" (or node --test's NODE_TEST_CONTEXT) enables it; "0" forces it off
 * so unit tests can exercise the fail-closed path.
 */
export function isExplicitTestRuntime() {
  const flag = (process.env.QB_CLOUD_SAVE_UNIT_TEST || "").trim();
  if (flag === "0") return false;
  if (flag === "1") return true;
  return Boolean(process.env.NODE_TEST_CONTEXT);
}

export function isPermalinkHost(host) {
  return /^[0-9a-f]{24}--quillbench\.netlify\.app$/.test(normalizeHost(host));
}

/** Named preview alias (final-merge, final-merge-r7, …), not a 24-hex permalink. */
export function isNamedAliasHost(host) {
  const n = normalizeHost(host);
  return Boolean(n) && /^[a-z0-9-]+--quillbench\.netlify\.app$/.test(n) && !isPermalinkHost(n);
}

/**
 * Platform-set deploy host (DEPLOY_URL / URL), not a client header.
 * Used when CONTEXT and BRANCH are unset at function runtime.
 */
export function platformDeployHost() {
  for (const key of ["DEPLOY_PRIME_URL", "DEPLOY_URL", "URL"]) {
    const v = (process.env[key] || "").trim();
    if (!v) continue;
    try {
      const host = normalizeHost(new URL(v).host);
      if (host) return host;
    } catch {
      // try the next candidate
    }
  }
  return "";
}

/** Platform deploy-context header or env. A client cannot set Netlify's x-nf-deploy-context. */
export function platformPreviewKind(event) {
  const { branch, context } = previewContext(event);
  if (context === "production") return "production";
  if (context && ["branch-deploy", "deploy-preview", "dev"].includes(context)) return "preview";
  const own = platformDeployHost();
  if (own === PROD_HOST) return "production";
  if (own && (isNamedAliasHost(own) || isPermalinkHost(own))) return "preview";
  return "";
}

function refuseNonProdStore(fromEnv) {
  if (fromEnv && fromEnv !== PROD_STORE) {
    throw new Error("Refusing to use a non-production Blobs store in production.");
  }
  return PROD_STORE;
}

function refuseProdOrPriorTest(fromEnv) {
  const name = fromEnv || PREVIEW_DEFAULT_STORE;
  if (name === PROD_STORE || PRIOR_TEST_STORES.includes(name)) {
    throw new Error("Refusing to use the production or a prior test Blobs store.");
  }
  return name;
}

/**
 * Request-time store name. Pass the request event so a both-unset runtime
 * can use the host. Never silently picks the TEST store for the live host
 * or a 24-hex permalink.
 */
export function resolveStoreName(event) {
  const fromEnv = (process.env.QB_CLOUD_SAVE_STORE || "").trim();
  if (isProductionRuntime()) {
    return refuseNonProdStore(fromEnv);
  }
  const envContext = deployContext();
  const envBranch = (process.env.BRANCH || process.env.HEAD || "").trim();
  if (!envContext && !envBranch) {
    const host = event ? normalizeHost(requestHost(event)) : "";
    const kind = event ? platformPreviewKind(event) : (platformDeployHost() ? platformPreviewKind({}) : "");
    // A preview function (platform deploy-context or DEPLOY_URL) uses TEST
    // and refuses the prod store. This is how branch-deploys work when
    // CONTEXT is unset at function runtime.
    if (kind === "preview") return refuseProdOrPriorTest(fromEnv);
    if (kind === "production") return refuseNonProdStore(fromEnv);
    // Exact live host: prod store, never TEST.
    if (host === PROD_HOST) return refuseNonProdStore(fromEnv);
    // A 24-hex permalink with no platform preview signal cannot be told
    // from a production permalink. Fail closed; do not pick TEST or prod.
    if (isPermalinkHost(host)) {
      throw new Error("Refusing to choose a store for a deploy permalink without CONTEXT or BRANCH.");
    }
    // Named preview aliases are never the live site. Using TEST here
    // cannot open the prod store. Required because CONTEXT and BRANCH
    // are unset at function runtime on branch-deploys too (r7 first deploy).
    if (isNamedAliasHost(host)) return refuseProdOrPriorTest(fromEnv);
    // Explicit local (localhost) or explicit unit-test path only.
    if ((host && isLocalHost(host)) || isExplicitTestRuntime()) {
      return refuseProdOrPriorTest(fromEnv);
    }
    throw new Error("Refusing to choose a store without CONTEXT or BRANCH.");
  }
  return refuseProdOrPriorTest(fromEnv);
}

/** Load-time default for tests. Prefer resolveStoreName(event) at request time. */
export const STORE_NAME = (() => {
  try {
    return resolveStoreName();
  } catch {
    return PREVIEW_DEFAULT_STORE;
  }
})();

export const INCOMPLETE_MESSAGE =
  "This save didn't finish. Save again from the device that has the book.";

export function requireStoreName(event) {
  return resolveStoreName(event);
}

export function libraryId(event) {
  const raw = (event.headers?.["x-qb-library-id"] || event.headers?.["X-QB-Library-Id"] || "").trim().toLowerCase();
  if (!ID_RE.test(raw)) return null;
  return raw;
}

export function manifestKey(id) {
  return `keylib/${id}/part-head`;
}

export function manifestKeyLegacy(id) {
  return `keylib/${id}/manifest.json`;
}

export function partKey(id, i) {
  return `keylib/${id}/part-${String(i).padStart(3, "0")}`;
}

/**
 * Versioned manuscript parts. Version 1 uses the original unversioned
 * keys (part-000..) so existing finished copies stay readable.
 * Later versions use keylib/<id>/v<n>/part-000.. and are never written
 * over a confirmed version.
 */
export function partKeyForVersion(id, version, i) {
  const v = Number(version);
  if (!Number.isInteger(v) || v <= 1) return partKey(id, i);
  return `keylib/${id}/v${v}/part-${String(i).padStart(3, "0")}`;
}

export function currentPartVersion(doc) {
  const v = Number(doc?.partVersion);
  if (Number.isInteger(v) && v >= 1) return v;
  return 1;
}

export function nextPartVersion(state) {
  if (!state || !state.found) return 1;
  return currentPartVersion(state) + 1;
}

/** Journal of retired versions. part-NNN keys persist on this store. Do not delete. */
export function cleanupKey(id) {
  return `keylib/${id}/part-994`;
}

/** Journal of write ids seen for this library, used to GC unnamed leftover parts. */
export function pendingWritesKey(id) {
  return `keylib/${id}/part-992`;
}

/** Flag that leftover GC still needs to run. part-NNN keys persist on this store. Do not delete. */
export function pendingGcKey(id) {
  return `keylib/${id}/part-991`;
}

// GC trigger signing key is derived with HKDF from QB_OWNER_INBOX_KEY.
// That env secret already exists in the branch-deploy function context.
// Never log, print, or commit the secret or the derived key.
// MUST NOT SHIP a source constant in place of this derivation.
export const GC_SIGNING_SECRET_ENV = "QB_OWNER_INBOX_KEY";
export const GC_HKDF_SALT = "qb-cloud-save-gc-hkdf-v1";
export const GC_HKDF_INFO = "cloud-save-key-gc-trigger";
export const GC_TRIGGER_PATH = "/.netlify/functions/cloud-save-key-gc";
export const GC_BACKGROUND_PATH = "/.netlify/functions/cloud-save-key-gc-background";
export const GC_TRIGGER_TTL_MS = 120000;
export const GC_NONCE_TTL_SEC = 180;

export function gcNonceKey(nonce) {
  return `gc-nonce/${String(nonce || "").toLowerCase()}`;
}

export function gcJobKey(jobId) {
  return `gc-job/${String(jobId || "").toLowerCase()}`;
}

export function newGcJobId() {
  return randomBytes(16).toString("hex");
}

/** Derived 32-byte HMAC key, or null if the env secret is missing. Never log this. */
export function gcSigningKey() {
  const secret = (process.env[GC_SIGNING_SECRET_ENV] || "").trim();
  if (!secret) return null;
  try {
    return hkdfSync("sha256", secret, GC_HKDF_SALT, GC_HKDF_INFO, 32);
  } catch {
    return null;
  }
}

/** Prefixes this preview sweeper must not touch (reviewers, leftovers, earlier tests). */
export const GC_SWEEP_SKIP_PREFIXES = new Set([
  "3bdafdf0", "00e1df94", "7d54f448", "55d389e0", "f92c0ea2",
  "0724359e", "81786e07", "1e3f5ad3", "83b22169", "9a88f80f",
  "3a171984", "516859c6", "736d973f", "9ea6bb72", "5f52a246",
  "40255c7f", "62141409", "fd8219ff", "288cd287", "378d2f21",
  "65b0146f", "055a1db8", "b21e8ea5", "62283405", "34283f50",
]);

export function gcTriggerPayload(data) {
  const exp = Date.now() + GC_TRIGGER_TTL_MS;
  const nonce = randomBytes(16).toString("hex");
  return { ...data, exp, nonce };
}

export function signGcTrigger(payload) {
  const key = gcSigningKey();
  if (!key) {
    const err = new Error("gc-signing-key-unavailable");
    err.code = "GC_SIGNING_KEY_MISSING";
    throw err;
  }
  const msg = JSON.stringify(payload);
  return createHmac("sha256", key).update(msg, "utf8").digest("hex");
}

export function verifyGcTrigger(payload, sig) {
  if (!payload || typeof payload !== "object") return false;
  if (typeof sig !== "string" || !/^[0-9a-f]{64}$/i.test(sig)) return false;
  const exp = Number(payload.exp);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  if (typeof payload.nonce !== "string" || !/^[0-9a-f]{32}$/i.test(payload.nonce)) return false;
  const key = gcSigningKey();
  if (!key) return false;
  let expected;
  try {
    expected = createHmac("sha256", key).update(JSON.stringify(payload), "utf8").digest("hex");
  } catch {
    return false;
  }
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(sig, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function maySweepLibraryId(id) {
  const s = String(id || "").toLowerCase();
  if (!ID_RE.test(s)) return false;
  return !GC_SWEEP_SKIP_PREFIXES.has(s.slice(0, 8));
}

export function writeSecretKey(id) {
  return `keylib/${id}/part-995`;
}

/** Earlier r2 key; still checked on read so an existing hash is not skipped. */
export function writeSecretKeyLegacy(id) {
  return `keylib/${id}/part-wsec`;
}

/** Persisted like parts (part-NNN keys round-trip on this store). */
export function revKey(id) {
  return `keylib/${id}/part-997`;
}

export function idIndexKey() {
  return "meta/id-index";
}

/**
 * Per-library durable rate window. part-NNN keys plus strong reads are the
 * reliable path. Manuscript parts only use part-000..part-006 (MAX_PARTS is 7).
 * r3 used a single part-996 counter. r4 claims one of 30 slots, part-900
 * through part-929, so a stale read cannot rewrite the same count and allow
 * a 31st write. part-996 is left in place and is not deleted.
 */
export function rateLimitKey(id) {
  return `keylib/${id}/part-996`;
}

/** slot is 1..30, stored at part-900..part-929. */
export function rateSlotKey(id, slot) {
  const n = 899 + Number(slot);
  return `keylib/${id}/part-${String(n).padStart(3, "0")}`;
}

export function isRateSlotKey(key) {
  return /\/part-9(0[0-9]|1[0-9]|2[0-9])$/.test(String(key || ""));
}

export function normalizeHost(raw) {
  let n = (raw || "").split(",")[0].trim().toLowerCase();
  if (n && !(n.startsWith("[") && n.includes("]"))) {
    n = n.replace(/:\d+$/, "");
  }
  return n;
}

export function isLocalHost(host) {
  const h = normalizeHost(host).split(":")[0];
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
}

export function isAllowedHost(host) {
  const n = normalizeHost(host);
  if (!n) return false;
  if (isLocalHost(n)) return true;
  // The live host is always allowed. Store selection is separate and
  // still refuses a TEST store on a production runtime. The previous
  // "only when CONTEXT=production" check 403'd live traffic because
  // CONTEXT is often unset at function runtime (same lesson as hit-verify).
  if (n === PROD_HOST) return true;
  // Deploy permalinks (24-char hex id): allowed on preview and when
  // CONTEXT=production (or BRANCH=main). When CONTEXT and BRANCH are
  // both unset, isAllowedPreviewContext fails closed on a permalink.
  if (isPermalinkHost(n)) return true;
  // Named preview aliases (final-merge, final-merge-r6, …). Allowed only
  // on a non-production runtime. Using isProductionRuntime (not just
  // CONTEXT===production) so a production function with CONTEXT unset
  // cannot serve the prod store on an alias host.
  if (/^[a-z0-9-]+--quillbench\.netlify\.app$/.test(n)) return !isProductionRuntime();
  return false;
}

/**
 * Host of the request as the platform received it.
 * Use X-Forwarded-Host (Netlify overwrites client spoofs of this header).
 * Never trust the Host header: a client Host is ignored here.
 * rawUrl is a fallback for local tests only and is not used if a
 * forwarded host is present.
 *
 * Live note: Netlify virtual-host routing may deliver a request that
 * used the prod URL (or a permalink) plus Host: <alias> to this preview
 * function, with X-Forwarded-Host already rewritten to the alias.
 * That is platform routing, not a Host-header bypass of this gate, and
 * it still writes only to the preview test store. Browsers cannot set Host.
 */
export function requestHost(event) {
  const h = event.headers || {};
  const forwarded = normalizeHost(h["x-forwarded-host"] || h["X-Forwarded-Host"] || "");
  if (forwarded) return forwarded;
  const candidates = [event?.rawUrl, event?.url, event?.request?.url];
  for (const c of candidates) {
    if (typeof c === "string" && c) {
      try {
        const host = normalizeHost(new URL(c).host);
        if (host) return host;
      } catch {
        // try the next candidate
      }
    }
  }
  return "";
}

export function requestOrigin(event) {
  const h = event.headers || {};
  return (h.origin || h.Origin || "").trim();
}

export function isAllowedOrigin(origin) {
  if (!origin) return false;
  try {
    return isAllowedHost(new URL(origin).host);
  } catch {
    return false;
  }
}

export function corsHeaders(origin) {
  const allowOrigin = isAllowedOrigin(origin) ? origin : ALIAS_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-QB-Library-Id, X-QB-Write-Token",
    "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
    Vary: "Origin",
  };
}

export function writeToken(event) {
  const raw = (event.headers?.["x-qb-write-token"] || event.headers?.["X-QB-Write-Token"] || "").trim();
  if (!TOKEN_RE.test(raw)) return null;
  return raw.toLowerCase();
}

export function hashToken(token) {
  return createHash("sha256").update(String(token), "utf8").digest("hex");
}

export function hashesEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function clientIp(event) {
  const h = event.headers || {};
  const forwarded = (h["x-forwarded-for"] || h["X-Forwarded-For"] || "").split(",")[0].trim();
  const raw =
    (h["x-nf-client-connection-ip"] ||
      h["X-Nf-Client-Connection-Ip"] ||
      forwarded ||
      h["client-ip"] ||
      h["x-real-ip"] ||
      h["X-Real-Ip"] ||
      "")
      .toString()
      .trim();
  return raw || "unknown";
}

export function ipHash(ip) {
  return createHash("sha256").update(`qb-rl-v1:${ip}`, "utf8").digest("hex").slice(0, 32);
}

export function minuteBucket(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const hh = String(now.getUTCHours()).padStart(2, "0");
  const mm = String(now.getUTCMinutes()).padStart(2, "0");
  return `${y}${m}${d}${hh}${mm}`;
}

export function idsFromList(blobs) {
  const ids = new Set();
  for (const b of blobs || []) {
    const key = typeof b === "string" ? b : b.key || b.id || "";
    const s = String(key);
    // Rate-limit objects are written before the secret and must not make a
    // new id look like a legacy library. Skip the r3 counter and r4 slots.
    if (/\/part-996$/.test(s) || /\/part-9(0[0-9]|1[0-9]|2[0-9])$/.test(s)) continue;
    const match = s.match(/^keylib\/([0-9a-f]{64})\//);
    if (match) ids.add(match[1]);
  }
  return ids;
}

/** Platform-set context (not a client Host header). */
export function previewContext(event) {
  const h = event?.headers || {};
  return {
    branch: (h["x-nf-branch"] || h["X-Nf-Branch"] || "").trim(),
    context: (h["x-nf-deploy-context"] || h["X-Nf-Deploy-Context"] || "").trim(),
  };
}

/**
 * Gate on the deploy's own environment (CONTEXT / BRANCH), which a client
 * cannot set, not on a client Host header. Host is only used for CORS and
 * for local tests.
 *
 * Production CONTEXT is allowed only when the resolved store is the prod
 * store. Any other context refuses the prod store and refuses a production
 * CONTEXT. Local tests and `netlify dev` have no CONTEXT/BRANCH and stay
 * allowed when the request host is the alias, a deploy permalink, or localhost.
 */
export function isAllowedPreviewContext(event) {
  const envContext = (process.env.CONTEXT || "").trim();
  const envBranch = (process.env.BRANCH || process.env.HEAD || "").trim();
  const { branch, context } = previewContext(event);

  if (isProductionRuntime()) {
    // A production runtime on a named preview alias must still be refused.
    const host = normalizeHost(requestHost(event));
    if (
      host &&
      host !== PROD_HOST &&
      /^[a-z0-9-]+--quillbench\.netlify\.app$/.test(host) &&
      !isPermalinkHost(host)
    ) {
      return false;
    }
    try {
      return resolveStoreName(event) === PROD_STORE;
    } catch {
      return false;
    }
  }

  // CONTEXT and BRANCH both unset: never silently use TEST on the live
  // host. A 24-hex permalink with no platform preview signal fails closed.
  // Named aliases, platform branch-deploy context, and DEPLOY_URL of a
  // preview deploy use the TEST store (branch-deploys also have CONTEXT
  // unset at function runtime).
  if (!envContext && !envBranch) {
    const host = normalizeHost(requestHost(event));
    const kind = platformPreviewKind(event);
    // Existing behavior: a production-branch signal on the preview alias
    // is refused (x-nf-branch: main with a branch-deploy context).
    if (kind === "preview") {
      if (branch && ["main", "master", "production"].includes(branch)) return false;
      return true;
    }
    if (kind === "production") {
      if (isNamedAliasHost(host)) return false;
      try {
        return resolveStoreName(event) === PROD_STORE;
      } catch {
        return false;
      }
    }
    if (host === PROD_HOST) {
      try {
        return resolveStoreName(event) === PROD_STORE;
      } catch {
        return false;
      }
    }
    if (isPermalinkHost(host)) return false;
    if (isNamedAliasHost(host)) {
      if (branch && ["main", "master", "production"].includes(branch)) return false;
      if (context && context === "production") return false;
      return true;
    }
    if ((host && isLocalHost(host)) || isExplicitTestRuntime()) {
      if (context && context === "production") return false;
      if (context && !["branch-deploy", "deploy-preview", "dev"].includes(context)) return false;
      if (branch && ["main", "master", "production"].includes(branch)) return false;
      return true;
    }
    return false;
  }

  if (envContext && !["branch-deploy", "deploy-preview", "dev"].includes(envContext)) return false;
  if (envBranch && ["main", "master", "production"].includes(envBranch)) return false;
  if (context && context === "production") return false;
  if (context && !["branch-deploy", "deploy-preview", "dev"].includes(context)) return false;
  if (branch && ["main", "master", "production"].includes(branch)) return false;
  return true;
}

/** 16 random bytes, lowercase hex. Unique per write so two devices never share part keys. */
export const WRITE_ID_RE = /^[0-9a-f]{32}$/;

export function normalizeWriteId(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return WRITE_ID_RE.test(s) ? s : null;
}

/**
 * Part key unique to one write. Never the live unversioned or vN keys
 * of an earlier confirmed copy.
 */
export function partKeyForWrite(id, writeId, i) {
  const w = normalizeWriteId(writeId);
  const n = Number(i);
  if (!w || !ID_RE.test(id) || !Number.isInteger(n) || n < 0 || n >= MAX_PARTS) return null;
  return `keylib/${id}/w${w}/part-${String(n).padStart(3, "0")}`;
}

export function hashPartBytes(buf) {
  return createHash("sha256").update(Buffer.from(buf)).digest("hex");
}

/**
 * Manuscript part keys only, for this library. Unversioned part-000..006,
 * r7 vN keys, and r8 write-id keys. Never rate slots, write secrets,
 * rev, journal, head, or another library.
 */
export function normalizeListedKey(id, key) {
  const s = String(key || "");
  if (!s) return "";
  const prefix = `keylib/${id}/`;
  if (s.startsWith(prefix)) return s;
  if (/^w[0-9a-f]{32}\/part-/.test(s) || /^v[1-9][0-9]*\/part-/.test(s) || /^part-/.test(s)) {
    return prefix + s;
  }
  return s;
}

export function isManuscriptPartKey(id, key) {
  const s = String(key || "");
  if (!ID_RE.test(id)) return false;
  const prefix = `keylib/${id}/`;
  if (!s.startsWith(prefix)) return false;
  const rest = s.slice(prefix.length);
  if (/^part-00[0-6]$/.test(rest)) return true;
  if (/^v[1-9][0-9]*\/part-00[0-6]$/.test(rest)) return true;
  if (/^w[0-9a-f]{32}\/part-00[0-6]$/.test(rest)) return true;
  return false;
}

/** Entries the manifest names: exact key, length, and hash for each part. */
export function namedPartEntries(id, doc) {
  if (doc && Array.isArray(doc.partList) && doc.partList.length > 0) {
    const out = [];
    for (const row of doc.partList) {
      if (!row || typeof row.key !== "string") continue;
      const i = Number(row.i);
      if (!Number.isInteger(i) || i < 0 || i >= MAX_PARTS) continue;
      if (!isManuscriptPartKey(id, row.key)) continue;
      const bytes = Number(row.bytes);
      const hash = typeof row.hash === "string" ? row.hash.trim().toLowerCase() : "";
      out.push({
        i,
        key: row.key,
        bytes: Number.isInteger(bytes) && bytes >= 0 ? bytes : null,
        hash: /^[0-9a-f]{64}$/.test(hash) ? hash : null,
      });
    }
    return out;
  }
  if (!doc) return [];
  const n = Number(doc.parts);
  if (!Number.isInteger(n) || n < 1) return [];
  const ver = currentPartVersion(doc);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ i, key: partKeyForVersion(id, ver, i), bytes: null, hash: null });
  }
  return out;
}
