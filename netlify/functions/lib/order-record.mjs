/**
 * Plan #11 order records shared by create-checkout-session, checkout-status, order-status
 * and order-status-purge. No Stripe import. Never logs secrets, session ids or titles.
 *
 * Keys in the orders store:
 *   orders/<intakeId>.json    the order record
 *   sessions/<sidHash>.json   { intakeId } so checkout-status can find the order from a paid session
 *   files/<intakeId>/<fileId> returned files (file return is off)
 *
 * Retention (Sarah, Nov 16, 2026): delivered orders are deleted 90 days after delivery;
 * orders that are never delivered are deleted 1 year after the order.
 */
import { createHash } from "node:crypto";
import { connectLambda, getStore, setEnvironmentContext } from "@netlify/blobs";
import { ORDERS_STORE_LIVE, ORDERS_STORE_NONLIVE } from "./orders-store-name.mjs";
import { NETLIFY_PROD_HOST, isLiveHost } from "./live-hosts.mjs";

export const PROD_HOST = NETLIFY_PROD_HOST;
export const INTAKE_RE = /^QB-[0-9A-HJKMNP-TV-Z]{10}$/;
export const ORDER_PACKAGES = new Set(["cover-design", "studio-bundle"]);
export const DELIVERED_KEEP_DAYS = 90;
export const UNDELIVERED_KEEP_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
// L&E test codes: never purged, never changed (they live in the old qb-orders-TEST store; guarded here too).
export const PROTECTED_CODES = new Set(["QB-VSH1CFN7EK", "QB-28CK553ZNB", "QB-4J9EKMNVA0", "QB-RV9TR99X3S"]);

export function hostOfEvent(event) {
  const h = (event && event.headers) || {};
  const v = h["x-forwarded-host"] || h["X-Forwarded-Host"] || h.host || h.Host || "";
  return String(v).toLowerCase().split(",")[0].trim();
}

/** Live store only for requests on a live host (quillbench.app, www, or quillbench.netlify.app); everything else uses the non-live store. */
export function ordersStoreName(host) {
  return isLiveHost(host) ? ORDERS_STORE_LIVE : ORDERS_STORE_NONLIVE;
}

export function sidHash(sid) {
  return createHash("sha256").update(String(sid)).digest("hex").slice(0, 32);
}

export function orderKey(intakeId) {
  return `orders/${intakeId}.json`;
}

export function sessionKey(sessionId) {
  return `sessions/${sidHash(sessionId)}.json`;
}

export function cleanTitle(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function cleanBookId(value) {
  if (typeof value !== "string") return "";
  const s = value.trim();
  return /^book_[A-Za-z0-9_-]{1,80}$/.test(s) ? s : "";
}

/** Open a store by name for a Lambda-compatible handler (same pattern as order-status). */
export function openStoreForEvent(event, name) {
  const raw = event && event.blobs;
  if (typeof raw === "string" && raw.length) {
    const data = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    const h = (event && event.headers) || {};
    setEnvironmentContext({
      deployID: h["x-nf-deploy-id"] || h["X-Nf-Deploy-Id"],
      edgeURL: data.url,
      uncachedEdgeURL: data.url_uncached || data.uncachedURL || data.uncached_url,
      siteID: h["x-nf-site-id"] || h["X-Nf-Site-Id"],
      token: data.token,
    });
  } else if (event) {
    connectLambda(event);
  }
  return getStore(name);
}

export function openOrdersStore(event) {
  return openStoreForEvent(event, ordersStoreName(hostOfEvent(event)));
}

/**
 * Called by create-checkout-session after Stripe returned a session.
 * Writes a pending record only for Cover Design / Studio Bundle with a well-formed intake code.
 * Never overwrites an existing code. Returns a short result; never throws.
 */
export async function recordCheckoutOrder(store, { packageId, intakeId, bookTitle, bookId, sessionId, nowIso }) {
  try {
    if (!ORDER_PACKAGES.has(packageId)) return { recorded: false, reason: "package" };
    const code = typeof intakeId === "string" ? intakeId.trim().toUpperCase() : "";
    if (!INTAKE_RE.test(code) || PROTECTED_CODES.has(code)) return { recorded: false, reason: "code" };
    if (!/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(String(sessionId || ""))) return { recorded: false, reason: "session" };
    const rec = {
      intakeId: code,
      bookTitle: cleanTitle(bookTitle),
      bookId: cleanBookId(bookId),
      packageId,
      status: "pending",
      paid: false,
      createdAt: nowIso || new Date().toISOString(),
      sessionHash: sidHash(sessionId),
      files: [],
    };
    const w = await store.setJSON(orderKey(code), rec, { onlyIfNew: true });
    if (w && w.modified === false) return { recorded: false, reason: "exists" };
    await store.setJSON(sessionKey(sessionId), { intakeId: code }, { onlyIfNew: true });
    return { recorded: true };
  } catch {
    return { recorded: false, reason: "error" };
  }
}

/**
 * Called by checkout-status after Stripe says the session is paid.
 * Marks the matching order paid and moves pending -> received. Never throws.
 */
export async function markSessionPaid(store, sessionId, nowIso) {
  try {
    const link = await store.get(sessionKey(sessionId), { type: "json", consistency: "strong" });
    const code = link && typeof link.intakeId === "string" ? link.intakeId : "";
    if (!INTAKE_RE.test(code) || PROTECTED_CODES.has(code)) return { marked: false, reason: "no-order" };
    const rec = await store.get(orderKey(code), { type: "json", consistency: "strong" });
    if (!rec || rec.sessionHash !== sidHash(sessionId)) return { marked: false, reason: "mismatch" };
    if (rec.paid === true) return { marked: false, reason: "already" };
    rec.paid = true;
    rec.paidAt = nowIso || new Date().toISOString();
    if (rec.status === "pending") rec.status = "received";
    await store.setJSON(orderKey(code), rec);
    return { marked: true };
  } catch {
    return { marked: false, reason: "error" };
  }
}

/** When this record may be deleted (ms), or null if it has no usable date. */
export function deleteAfterMs(rec) {
  if (!rec || typeof rec !== "object") return null;
  if (rec.status === "delivered") {
    const d = Date.parse(rec.deliveredAt || "");
    return Number.isNaN(d) ? null : d + DELIVERED_KEEP_DAYS * DAY_MS;
  }
  const c = Date.parse(rec.createdAt || "");
  return Number.isNaN(c) ? null : c + UNDELIVERED_KEEP_DAYS * DAY_MS;
}

/**
 * Delete expired orders (record, session link, returned files). Protected L&E codes are skipped.
 * Records without a usable date are kept. Returns what it did, codes only.
 */
export async function purgeExpiredOrders(store, { nowMs = Date.now(), maxDeletes = 500 } = {}) {
  const out = { checked: 0, deleted: [], kept: 0, skipped: [] };
  const { blobs } = await store.list({ prefix: "orders/" });
  for (const b of blobs || []) {
    if (out.deleted.length >= maxDeletes) break;
    const m = /^orders\/(QB-[0-9A-HJKMNP-TV-Z]{10})\.json$/.exec(b.key);
    if (!m) continue;
    const code = m[1];
    out.checked += 1;
    if (PROTECTED_CODES.has(code)) { out.skipped.push(code); continue; }
    let rec = null;
    try { rec = await store.get(b.key, { type: "json", consistency: "strong" }); } catch { rec = null; }
    const after = deleteAfterMs(rec);
    if (after === null || after > nowMs) { out.kept += 1; continue; }
    try {
      const files = await store.list({ prefix: `files/${code}/` });
      for (const f of files.blobs || []) await store.delete(f.key);
    } catch { /* keep going */ }
    if (rec && typeof rec.sessionHash === "string" && /^[0-9a-f]{32}$/.test(rec.sessionHash)) {
      try { await store.delete(`sessions/${rec.sessionHash}.json`); } catch { /* ignore */ }
    }
    await store.delete(b.key);
    out.deleted.push({ code, status: rec.status, reason: rec.status === "delivered" ? "delivered+90d" : "undelivered+1y" });
  }
  return out;
}
