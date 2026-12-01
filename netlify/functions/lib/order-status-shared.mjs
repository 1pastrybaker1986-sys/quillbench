/**
 * Shared helpers for the plan #11 order-status preview function.
 * Store names come from orders-store-name.mjs (the only pack-specific file). This module never writes a production
 * store, never deletes records, never sends email, and never logs secrets,
 * session ids, or manuscript text.
 *
 * Sarah decisions, built with the recommended default but off where required:
 * - Status page needs the intake code (recommended): on.
 * - File-return channel through the private store (recommended): off.
 * - Customer email: off.
 * - Retention / automatic delete (recommended R1, 90 days after delivery): off.
 */
import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";
import { ORDERS_STORE_LIVE, ORDERS_STORE_NONLIVE } from "./orders-store-name.mjs";
import { NETLIFY_PROD_HOST, isLiveHost, isPreviewHost as hostIsPreview } from "./live-hosts.mjs";

export const STORE_NAME = ORDERS_STORE_NONLIVE;
export const STORE_NAMES = new Set([ORDERS_STORE_LIVE, ORDERS_STORE_NONLIVE]);
export const PROD_HOST = NETLIFY_PROD_HOST;
export const PREVIEW_HOST = /^[a-z0-9-]+--quillbench\.netlify\.app$/;

export const INTAKE_RE = /^QB-[0-9A-HJKMNP-TV-Z]{10}$/;
export const SID_RE = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;
export const BYPASS_PREFIX = "cs_test_qbpreviewbypass";
export const BYPASS_COVER_PREFIX = "cs_test_qbpreviewbypassCD";
export const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ALLOWED_PACKAGES = new Set(["cover-design", "studio-bundle"]);
export const STATUSES = ["pending", "received", "in-progress", "delivered"];

/** Recommended file-return channel: private store, retrieved with the intake code. Off until Sarah says yes. */
export const FILE_RETURN_ENABLED = false;
/** Customer status email. Off until Sarah says yes. */
export const CUSTOMER_EMAIL_ENABLED = false;
/** Automatic retention delete (recommended: 90 days after delivery, plus on request). Off until Sarah says yes. Never deletes in this preview. */
export const RETENTION_ENABLED = true; // Sarah Nov 16: delivered +90 days, never delivered +1 year (order-status-purge, daily)
export const RECOMMENDED_RETENTION_DAYS = 90;

export const RATE_WINDOW_MS = 60 * 1000;
export const RATE_LIMITS = {
  register: 10,
  "preview-set-status": 10,
  // Per known (and well-formed) intake code per minute. 5 is enough for a
  // buyer refreshing or typo-retrying, and is clearly smaller than the
  // reserved headroom of 40, so at least 7 other real codes still fit
  // after one code uses its maximum.
  status: 5,
  "status-client": 60,
  "status-unknown": 40,
  "status-global": 120,
  "status-known-reserve": 40,
  // Hard cap on reserved global slots any one code may occupy in a window.
  // Kept equal to the per-code cap so the reserve cannot be exhausted by
  // a single known code even if the per-code cap is raised later.
  "status-known-reserve-per-code": 5,
  // Per-client cap on reserved slots. 10 lets a buyer check two codes at
  // the per-code maximum (5+5) and is clearly smaller than the reserve of
  // 40, so at least 3 other clients still fit after one client maxes out.
  "status-known-client": 10,
  restore: 20,
};

/** Store-wide backstop key. Never the literal "preview-shared". */
export const GLOBAL_CEILING_KEY = "all-clients";
export const RATE_LIMIT_PREFIX = "ratelimit/";
export const RATE_LIMIT_KEY_RE = /^ratelimit\/[A-Za-z0-9_-]+\/[0-9a-f]{16}\/(\d+)\/(\d+)$/;


export const NOSTORE = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};

export const PACKAGE_LABEL = {
  "cover-design": "Cover Design $99",
  "studio-bundle": "Studio Bundle $499",
};

export const STATUS_LABEL = {
  pending: "Not confirmed yet",
  received: "Received",
  "in-progress": "In progress",
  delivered: "Delivered",
};

export function header(event, name) {
  const h = event.headers || {};
  return String(h[name] ?? h[name.toLowerCase()] ?? "");
}

export function hostOf(event) {
  return (header(event, "x-forwarded-host") || header(event, "host")).toLowerCase().split(",")[0].trim();
}

export function isPreviewHost(host) {
  return hostIsPreview(host);
}

export function isProdHost(host) {
  return isLiveHost(host);
}

export function requireStoreName(name = STORE_NAME) {
  if (!STORE_NAMES.has(name)) {
    throw new Error("Unknown orders store.");
  }
  return name;
}

export function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", ...NOSTORE },
    body: JSON.stringify(body),
  };
}

export function sidHash(sid) {
  return createHash("sha256").update(String(sid)).digest("hex").slice(0, 32);
}

export function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function newIntakeId(bytesFn = nodeRandomBytes) {
  const bytes = bytesFn(10);
  let s = "";
  for (const b of bytes) s += B32[b % 32];
  return `QB-${s}`;
}

export function previewSessionId(pkg, intakeId) {
  const suffix = String(intakeId).replace(/[^A-Za-z0-9]/g, "").slice(-10);
  const prefix = pkg === "cover-design" ? BYPASS_COVER_PREFIX : BYPASS_PREFIX;
  return `${prefix}${suffix}`;
}

export function packageOfBypass(sid) {
  if (String(sid).startsWith(BYPASS_COVER_PREFIX)) return "cover-design";
  if (String(sid).startsWith(BYPASS_PREFIX)) return "studio-bundle";
  return null;
}

export function orderKey(intakeId) {
  return `orders/${intakeId}.json`;
}

export function fileKey(intakeId, fileId) {
  return `files/${intakeId}/${fileId}`;
}

export function cleanTitle(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function cleanBookId(value) {
  if (typeof value !== "string") return "";
  const s = value.trim();
  if (!/^book_[A-Za-z0-9_-]{1,80}$/.test(s)) return "";
  return s;
}

export function validatePackageId(value) {
  return typeof value === "string" && ALLOWED_PACKAGES.has(value) ? value : null;
}

export function nextStatusAllowed(from, to) {
  const i = STATUSES.indexOf(from);
  const j = STATUSES.indexOf(to);
  if (i < 0 || j < 0) return false;
  return j === i || j === i + 1;
}

export function recommendedDeleteAfter(deliveredAt, nowDays = RECOMMENDED_RETENTION_DAYS) {
  const d = new Date(deliveredAt);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + nowDays);
  return d.toISOString();
}

export function shouldPurgeExpired(flag = RETENTION_ENABLED) {
  return flag === true;
}

export function shouldSendCustomerEmail(flag = CUSTOMER_EMAIL_ENABLED) {
  return flag === true;
}

export function filesForBuyer(rec, fileReturnEnabled = FILE_RETURN_ENABLED) {
  if (!fileReturnEnabled) return [];
  if (!rec || rec.status !== "delivered" || !Array.isArray(rec.files)) return [];
  return rec.files.map((f) => ({
    id: f.id,
    name: f.name,
    size: f.size,
    sha256: f.sha256,
  }));
}

/**
 * Public status payload. Never includes a raw session id, file bytes, or email.
 * File names and hashes appear only when the file-return channel is on.
 */
export function publicStatusView(rec, fileReturnEnabled = FILE_RETURN_ENABLED) {
  if (!rec) return { found: false };
  return {
    found: true,
    intakeId: rec.intakeId,
    bookTitle: rec.bookTitle || "",
    bookId: rec.bookId || "",
    packageId: rec.packageId,
    packageLabel: PACKAGE_LABEL[rec.packageId] || rec.packageId,
    status: rec.status,
    statusLabel: STATUS_LABEL[rec.status] || rec.status,
    paid: rec.paid === true,
    previewTest: rec.previewTest === true,
    fileReturn: fileReturnEnabled === true,
    files: filesForBuyer(rec, fileReturnEnabled),
    createdAt: rec.createdAt,
  };
}

export function buildCheckoutPayload({ packageId, origin, bookTitle, intakeId, bookId, priceId }) {
  const body = {
    packageId,
    successUrl: `${origin}/thank-you/?pkg=${packageId}`,
    cancelUrl: `${origin}/?checkout=cancel&pkg=${packageId}`,
    bookTitle: cleanTitle(bookTitle),
    intakeId,
  };
  if (bookId) body.bookId = bookId;
  if (priceId) body.priceId = priceId;
  return body;
}

export function checkoutRequestWouldCarry(payload) {
  return {
    hasBookTitle: typeof payload.bookTitle === "string" && payload.bookTitle.length > 0,
    hasIntakeId: INTAKE_RE.test(String(payload.intakeId || "")),
    packageId: payload.packageId,
  };
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  try {
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

export function makeMemoryStore() {
  const map = new Map();
  let etagN = 0;
  function writeAllowed(key, options) {
    if (!options) return true;
    if (options.onlyIfNew && map.has(key)) return false;
    if (options.onlyIfMatch) {
      const rec = map.get(key);
      if (!rec || String(rec.etag) !== String(options.onlyIfMatch)) return false;
    }
    return true;
  }
  return {
    async get(key, opts) {
      const rec = map.get(key);
      if (!rec) return null;
      if (opts && opts.type === "json") {
        if (rec.json !== undefined) return JSON.parse(JSON.stringify(rec.json));
        if (rec.bytes) return JSON.parse(Buffer.from(rec.bytes).toString("utf8"));
        return null;
      }
      if (opts && opts.type === "arrayBuffer") {
        if (rec.bytes) return rec.bytes;
        if (rec.json !== undefined) return Buffer.from(JSON.stringify(rec.json), "utf8");
        return null;
      }
      return rec.json ?? rec.bytes ?? rec;
    },
    async getWithMetadata(key, opts) {
      const rec = map.get(key);
      if (!rec) return null;
      const etag = rec.etag || null;
      if (opts && opts.type === "arrayBuffer") {
        const data = rec.bytes || (rec.json !== undefined ? Buffer.from(JSON.stringify(rec.json), "utf8") : null);
        if (data == null) return null;
        return { data, etag, metadata: {} };
      }
      if (opts && opts.type === "json") {
        const data = rec.json !== undefined
          ? JSON.parse(JSON.stringify(rec.json))
          : rec.bytes
            ? JSON.parse(Buffer.from(rec.bytes).toString("utf8"))
            : null;
        return { data, etag, metadata: {} };
      }
      return { data: rec.json ?? rec.bytes ?? rec, etag, metadata: {} };
    },
    async setJSON(key, value, options) {
      if (!writeAllowed(key, options)) return { modified: false };
      etagN += 1;
      map.set(key, { json: JSON.parse(JSON.stringify(value)), etag: String(etagN) });
      return { modified: true, etag: String(etagN) };
    },
    async set(key, bytes, options) {
      if (!writeAllowed(key, options)) return { modified: false };
      etagN += 1;
      map.set(key, { bytes: Buffer.from(bytes), etag: String(etagN) });
      return { modified: true, etag: String(etagN) };
    },
    async list(options = {}) {
      const prefix = typeof options.prefix === "string" ? options.prefix : "";
      const blobs = [];
      for (const key of map.keys()) {
        if (prefix && !String(key).startsWith(prefix)) continue;
        const rec = map.get(key);
        blobs.push({ key: String(key), etag: rec && rec.etag ? rec.etag : undefined });
      }
      return { blobs };
    },
    async delete(key) {
      // Caller must already have checked the key is an expired rate-limit
      // window. This helper does not itself filter; cleanupExpiredRateLimits does.
      map.delete(key);
    },
    _dump: map,
  };
}

function headerValue(headers, names) {
  const h = headers || {};
  for (const name of names) {
    const raw = h[name];
    if (Array.isArray(raw)) {
      const first = String(raw[0] || "").trim();
      if (first) return first;
      continue;
    }
    if (raw != null) {
      const text = String(raw).trim();
      if (text) return text;
    }
  }
  return "";
}

export function clientIp(event) {
  const h = event && event.headers ? event.headers : {};
  // Key only on Netlify's observed client IP. X-Forwarded-For is ignored
  // entirely: a caller can set or rotate it, which bypassed the per-client
  // cap in r6 (L&E: 15/15 unknown lookups were 200 with rotating XFF).
  const nf = headerValue(h, ["x-nf-client-connection-ip", "X-NF-Client-Connection-IP"]);
  if (nf) return nf;
  return "unknown";
}

export function rateDebugParts(event) {
  const h = event && event.headers ? event.headers : {};
  const fwdRaw = headerValue(h, ["x-forwarded-for", "X-Forwarded-For"]);
  const hops = fwdRaw.split(",").map((s) => s.trim()).filter(Boolean);
  const nf = headerValue(h, ["x-nf-client-connection-ip", "X-NF-Client-Connection-IP"]);
  const hash8 = (value) => (value ? createHash("sha256").update(value).digest("hex").slice(0, 8) : "");
  const chosen = clientIp(event);
  let src = "unknown";
  if (nf && chosen === nf) src = "nf";
  return {
    src,
    xffN: hops.length,
    xffFirst: hash8(hops[0] || ""),
    xffLast: hash8(hops[hops.length - 1] || ""),
    nf: hash8(nf),
    chosen: hash8(chosen),
  };
}

export function rateKey(bucket, ip, slot) {
  const id = createHash("sha256").update(String(ip || "unknown")).digest("hex").slice(0, 16);
  return `ratelimit/${bucket}/${id}/${slot}`;
}

export function normalizeIntakeId(value) {
  const id = typeof value === "string" ? value.trim().toUpperCase() : "";
  return INTAKE_RE.test(id) ? id : "";
}

/** Hash of the normalized intake code only. Never put the raw code in a key. */
export function rateCodeHash(intakeId) {
  const normalized = normalizeIntakeId(intakeId);
  if (!normalized) return "";
  return createHash("sha256").update("intake:" + normalized).digest("hex").slice(0, 16);
}

export const RATE_LIMIT_RETRIES = 6;
const STRONG = { consistency: "strong" };

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value) && !Buffer.isBuffer(value) && !(value instanceof ArrayBuffer);
}

function isStrongConsistencyError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return /strong consistency|uncachedEdgeURL|uncached edge/i.test(msg);
}

function asUtf8(raw) {
  if (raw == null) return "";
  if (typeof raw === "string") return raw;
  try {
    return Buffer.from(raw).toString("utf8");
  } catch {
    return "";
  }
}

function decodeJSON(raw) {
  if (isPlainObject(raw)) return raw;
  const text = asUtf8(raw);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readWithEtag(store, key, consistency) {
  const opts = consistency ? { type: "arrayBuffer", consistency } : { type: "arrayBuffer" };
  if (typeof store.getWithMetadata === "function") {
    const row = await store.getWithMetadata(key, opts);
    if (!row || row.data == null) return { data: null, etag: null };
    return { data: decodeJSON(row.data), etag: row.etag || null };
  }
  const raw = await store.get(key, opts);
  if (raw == null) return { data: null, etag: null };
  return { data: decodeJSON(raw), etag: null };
}

export async function getJSONWithEtag(store, key) {
  try {
    return await readWithEtag(store, key, "strong");
  } catch (err) {
    // If this runtime cannot serve strong reads, still use a metadata/etag
    // read so onlyIfNew / onlyIfMatch can proceed. Other errors stay closed.
    if (!isStrongConsistencyError(err)) throw err;
    return await readWithEtag(store, key);
  }
}

export async function putJSONConditional(store, key, data, conditions = {}) {
  let result;
  if (typeof store.setJSON === "function") {
    result = await store.setJSON(key, data, conditions);
  } else {
    const buf = Buffer.from(JSON.stringify(data), "utf8");
    result = await store.set(key, buf, conditions);
  }
  if (result && result.modified === false) return { ok: false, conflict: true };
  const conditional = Boolean(conditions.onlyIfNew || conditions.onlyIfMatch);
  if (conditional && (!result || result.modified !== true)) {
    return { ok: false, conflict: true };
  }
  return { ok: true, etag: result && result.etag };
}

function rateCountInWindow(data, slot) {
  if (!data) return 0;
  if (data.slot != null && String(data.slot) !== String(slot)) return 0;
  const n = Number(data.count);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Claim one numbered slot in a durable per-window bucket.
 * Keys: ratelimit/{bucket}/{hash16}/{window}/{n}, where {window} is
 * Math.floor(nowMs / windowMs). The raw intake code and the raw client
 * address are never stored in a key.
 *
 * Uses onlyIfNew on each candidate slot. Does not pre-read every slot in
 * the window. r5 pre-read all 40 per-code slots and all 120 global slots on
 * every lookup (about 160 Blobs reads per request). Under a 130-code flood
 * that load made the global path fail-closed at 78 allowed, below the
 * nominal 120 cap, and then real codes in the same minute were 429. After a
 * successful write, only that same slot is confirmed; a stale confirm does
 * not fill other slots. If a claim cannot be confirmed, or a write fails,
 * the request is refused.
 *
 * slotMin/slotMax bound the claimable range. Unknown lookups may only claim
 * 1..(global-reserved). Known lookups may only claim the reserved range
 * (global-reserved+1)..global. They never spend the unknown range.
 */
export async function consumeRateLimit(store, {
  ip,
  bucket,
  limit,
  nowMs,
  windowMs = RATE_WINDOW_MS,
  retries = RATE_LIMIT_RETRIES,
  slotMin,
  slotMax,
  preferMin,
} = {}) {
  const now = nowMs || Date.now();
  const window = Math.floor(now / windowMs);
  const prefix = rateKey(bucket, ip, window);
  const ticket = nodeRandomBytes(16).toString("hex");
  const min = Number.isInteger(slotMin) && slotMin > 0 ? slotMin : 1;
  const asked = Math.max(1, Number(limit) || 1);
  const max = Number.isInteger(slotMax) && slotMax >= min ? slotMax : min + asked - 1;
  const effectiveMax = min + Math.min(max - min + 1, asked) - 1;
  const prefer = Number.isInteger(preferMin) && preferMin >= min && preferMin <= effectiveMax ? preferMin : min;
  const ipHash = prefix.split("/")[2] || "";
  const expiresAt = new Date((window + 1) * windowMs).toISOString();
  const cap = effectiveMax - min + 1;

  function outcome(allowed, extra = {}) {
    return {
      allowed,
      count: extra.count != null ? extra.count : cap,
      limit: cap,
      closed: Boolean(extra.closed),
      ipHash,
      window,
      taken: extra.taken,
      lastState: extra.lastState || "",
    };
  }

  function orderOfSlots() {
    const slots = [];
    for (let n = prefer; n <= effectiveMax; n++) slots.push(n);
    for (let n = min; n < prefer; n++) slots.push(n);
    if (prefer === min && slots.length > 1) {
      const startAt = (nodeRandomBytes(1)[0] % slots.length);
      return slots.slice(startAt).concat(slots.slice(0, startAt));
    }
    return slots;
  }

  async function confirmOwn(key) {
    for (let c = 0; c < 4; c++) {
      try {
        const check = await getJSONWithEtag(store, key);
        if (check.data && check.data.ticket === ticket) return "won";
        if (check.data && check.data.ticket) return "taken";
      } catch {
        return "closed";
      }
      await wait(Math.min(80, 10 * 2 ** c));
    }
    return "closed";
  }

  async function claim(n) {
    const key = `${prefix}/${n}`;
    let result;
    try {
      result = await putJSONConditional(
        store,
        key,
        { ticket, slot: window, n, at: new Date(now).toISOString(), expiresAt },
        { onlyIfNew: true },
      );
    } catch {
      return "error";
    }
    if (!result.ok) return "taken";
    return await confirmOwn(key);
  }

  const ordered = orderOfSlots();
  let lastState = "free";
  for (let attempt = 0; attempt < retries; attempt++) {
    let sawTaken = 0;
    for (const n of ordered) {
      const state = await claim(n);
      lastState = state;
      if (state === "won") return outcome(true, { count: n, taken: sawTaken + 1, lastState: "won" });
      // After a successful write, a stale confirm must not fill other slots.
      if (state === "closed") return outcome(false, { closed: true, taken: sawTaken, lastState: "confirm-miss" });
      // A down store fails closed immediately; do not walk every slot.
      if (state === "error") return outcome(false, { closed: true, taken: sawTaken, lastState: "unreadable" });
      if (state === "taken") sawTaken += 1;
    }
    if (sawTaken >= ordered.length) {
      return outcome(false, { closed: false, taken: sawTaken, lastState: "full", count: sawTaken });
    }
    if (attempt === retries - 1) {
      return outcome(false, { closed: true, taken: sawTaken, lastState });
    }
    await wait(Math.min(80, 10 * 2 ** attempt));
  }
  return outcome(false, { closed: true, lastState: "retries" });
}

/**
 * A key is expired only if it is under ratelimit/, matches the exact
 * windowed slot shape, and its window number is strictly less than the
 * current window. Order records (orders/...) and file blobs (files/...)
 * never match and are never deleted.
 */
export function isExpiredRateLimitKey(key, currentWindow) {
  if (typeof key !== "string") return false;
  if (!key.startsWith(RATE_LIMIT_PREFIX)) return false;
  if (key.startsWith("orders/") || key.startsWith("files/")) return false;
  if (key.includes("..") || key.includes("\\")) return false;
  const m = key.match(RATE_LIMIT_KEY_RE);
  if (!m) return false;
  const win = Number(m[1]);
  const n = Number(m[2]);
  if (!Number.isInteger(win) || win < 0) return false;
  if (!Number.isInteger(n) || n < 1) return false;
  return win < currentWindow;
}

function keysFromListPage(page) {
  if (!page) return [];
  const rows = Array.isArray(page.blobs)
    ? page.blobs
    : Array.isArray(page.keys)
      ? page.keys
      : Array.isArray(page)
        ? page
        : [];
  const out = [];
  for (const row of rows) {
    if (typeof row === "string") out.push(row);
    else if (row && typeof row.key === "string") out.push(row.key);
  }
  return out;
}

/**
 * Delete only expired rate-limit windows, under the ratelimit/ prefix.
 * Never deletes order records, file blobs, or current-window slots.
 * Bounded by maxDeletes so a request stays short. Storage stays bounded
 * because each window's slots are dropped once that window ends.
 */
export async function cleanupExpiredRateLimits(store, { nowMs, windowMs = RATE_WINDOW_MS, maxDeletes = 200, maxPages = 8 } = {}) {
  const currentWindow = Math.floor((nowMs || Date.now()) / windowMs);
  const result = { deleted: 0, scanned: 0, skipped: 0, currentWindow, capped: false, pages: 0 };
  if (!store || typeof store.list !== "function" || typeof store.delete !== "function") {
    return result;
  }
  let cursor;
  do {
    result.pages += 1;
    if (result.pages > maxPages) {
      result.capped = true;
      return result;
    }
    let page;
    try {
      page = await store.list({ prefix: RATE_LIMIT_PREFIX, cursor });
    } catch {
      return result;
    }
    const keys = keysFromListPage(page);
    cursor = (page && (page.next_cursor || page.cursor || page.nextCursor)) || null;
    if (cursor === "") cursor = null;
    for (const key of keys) {
      result.scanned += 1;
      if (!isExpiredRateLimitKey(key, currentWindow) || !key.startsWith(RATE_LIMIT_PREFIX)) {
        result.skipped += 1;
        continue;
      }
      try {
        await store.delete(key);
        result.deleted += 1;
      } catch {
        result.skipped += 1;
        continue;
      }
      if (result.deleted >= maxDeletes) {
        result.capped = true;
        return result;
      }
    }
  } while (cursor);
  return result;
}

/**
 * Run the expired-window sweep at most once per window, claimed with
 * onlyIfNew on a ratelimit/_sweep marker. Other requests in the same
 * window skip the list, so a leftover pile from earlier rounds cannot
 * add seconds to every lookup. The marker itself is a windowed
 * rate-limit key and is removed once that window expires.
 */
export async function maybeCleanupExpiredRateLimits(store, opts = {}) {
  const windowMs = opts.windowMs || RATE_WINDOW_MS;
  const nowMs = opts.nowMs || Date.now();
  const currentWindow = Math.floor(nowMs / windowMs);
  const markerKey = `ratelimit/_sweep/0000000000000001/${currentWindow}/1`;
  try {
    const claim = await putJSONConditional(
      store,
      markerKey,
      { slot: currentWindow, n: 1, at: new Date(nowMs).toISOString(), expiresAt: new Date((currentWindow + 1) * windowMs).toISOString(), sweep: true },
      { onlyIfNew: true },
    );
    if (!claim.ok) return { deleted: 0, skippedSweep: true, currentWindow };
  } catch {
    return { deleted: 0, skippedSweep: true, currentWindow, error: true };
  }
  return cleanupExpiredRateLimits(store, opts);
}

export function resolveStatusLimits(overrides) {
  const limits = { ...RATE_LIMITS, ...(overrides || {}) };
  const global = Math.max(1, Number(limits["status-global"] ?? RATE_LIMITS["status-global"] ?? 120));
  let reserved = Number(limits["status-known-reserve"] ?? RATE_LIMITS["status-known-reserve"] ?? 40);
  if (overrides && overrides["status-global"] != null && (overrides["status-known-reserve"] == null)) {
    reserved = Math.round((RATE_LIMITS["status-known-reserve"] * global) / RATE_LIMITS["status-global"]);
  }
  reserved = Math.max(0, Math.min(reserved, Math.max(0, global - 1)));
  const unknownGlobal = Math.max(0, global - reserved);
  return {
    limits,
    perCode: Math.max(1, Number(limits.status ?? RATE_LIMITS.status ?? 5)),
    perClient: Math.max(1, Number(limits["status-client"] ?? RATE_LIMITS["status-client"] ?? 60)),
    unknownClient: Math.max(1, Number(limits["status-unknown"] ?? RATE_LIMITS["status-unknown"] ?? 40)),
    global,
    reserved,
    reservedPerCode: (() => {
      const asked = Math.max(1, Number(limits["status-known-reserve-per-code"] ?? RATE_LIMITS["status-known-reserve-per-code"] ?? 5));
      if (reserved > 0) return Math.min(asked, reserved);
      return asked;
    })(),
    reservedPerClient: (() => {
      const asked = Math.max(1, Number(limits["status-known-client"] ?? RATE_LIMITS["status-known-client"] ?? 10));
      if (reserved > 0) return Math.min(asked, reserved);
      return asked;
    })(),
    unknownGlobal,
    register: Math.max(1, Number(limits.register ?? RATE_LIMITS.register ?? 10)),
    restore: Math.max(1, Number(limits.restore ?? RATE_LIMITS.restore ?? 20)),
    previewSet: Math.max(1, Number(limits["preview-set-status"] ?? RATE_LIMITS["preview-set-status"] ?? 10)),
  };
}

export function corsHeaders(event) {
  const origin = header(event, "origin");
  let allow = "";
  try {
    const u = new URL(origin);
    if (u.protocol === "https:" && (isPreviewHost(u.host) || isProdHost(u.host))) {
      allow = `${u.protocol}//${u.host}`;
    }
  } catch {
    allow = "";
  }
  const base = { ...NOSTORE };
  if (!allow) return base;
  return {
    ...base,
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin",
  };
}

export function jsonWithCors(event, statusCode, body) {
  const headers = { "Content-Type": "application/json", ...corsHeaders(event) };
  if (event && event._qbRateDebug && typeof event._qbRateDebug === "object") {
    Object.assign(headers, event._qbRateDebug);
  }
  return {
    statusCode,
    headers,
    body: JSON.stringify(body),
  };
}
