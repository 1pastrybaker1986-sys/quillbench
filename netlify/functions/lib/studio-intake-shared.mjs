/**
 * Shared helpers for studio-intake, studio-intake-owner, and studio-intake-purge.
 * Retention is per kind so a later manuscript-upload kind can reuse it (90 days).
 * Alert sending is off unless env is set; preview hosts never email Sarah's address.
 * Never logs secrets, session ids, brief text or manuscript pages.
 */
import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";
import { uploadedFileHeaders as uploadedFileHeadersBase } from "./uploaded-file-headers.mjs";

export const PROD_STORE = "studio-intake";
export const PREVIEW_STORE = "studio-intake-preview";
export const PROD_HOST = "quillbench.netlify.app";
export const PREVIEW_HOST = /^[a-z0-9-]+--quillbench\.netlify\.app$/;
export const REF_RE = /^QB-[0-9A-HJKMNP-TV-Z]{10}$/;
export const SID_RE = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;
export const BYPASS_PREFIX = "cs_test_qbpreviewbypass";
export const BYPASS_COVER_PREFIX = "cs_test_qbpreviewbypassCD";
export const BYPASS_EDIT_PREFIX = "cs_test_qbpreviewbypassFE";
export const SARAH_ALERT_ADDRESS = "sarah@brundigebusiness.com";

/** Days to keep an item after the order is delivered. */
export const RETENTION_DAYS = {
  "cover-brief": 365,
  "priority-review": 365,
  "manuscript-upload": 90,
};

export const NOSTORE = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};

/** Headers for every response that returns uploaded-file bytes (owner download included). */
export function uploadedFileHeaders(filename) {
  return uploadedFileHeadersBase(filename, NOSTORE);
}

export function header(event, name) {
  const h = event.headers || {};
  return String(h[name] ?? h[name.toLowerCase()] ?? "");
}

export function hostOf(event) {
  return (header(event, "x-forwarded-host") || header(event, "host")).toLowerCase().split(",")[0].trim();
}

export function storeNameFor(event) {
  return process.env.QB_INTAKE_STORE === PROD_STORE && hostOf(event) === PROD_HOST ? PROD_STORE : PREVIEW_STORE;
}

export function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", ...NOSTORE },
    body: JSON.stringify(body),
  };
}

export function sidHash(sid) {
  return createHash("sha256").update(sid).digest("hex").slice(0, 32);
}

export function retentionDaysFor(kindId) {
  return Object.prototype.hasOwnProperty.call(RETENTION_DAYS, kindId) ? RETENTION_DAYS[kindId] : 365;
}

export function deleteAfterFrom(deliveredAt, kindId) {
  const days = retentionDaysFor(kindId);
  const d = new Date(deliveredAt);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

export function applyDelivered(rec, deliveredAt) {
  const when = deliveredAt && !Number.isNaN(new Date(deliveredAt).getTime()) ? new Date(deliveredAt).toISOString() : new Date().toISOString();
  rec.deliveredAt = when;
  rec.retentionDays = retentionDaysFor(rec.kind);
  rec.deleteAfter = deleteAfterFrom(when, rec.kind);
  return rec;
}

export function isExpired(rec, now = Date.now()) {
  if (!rec || !rec.deleteAfter) return false;
  const t = Date.parse(rec.deleteAfter);
  return Number.isFinite(t) && t <= now;
}

export async function removeSubmission(store, ref, by = "owner") {
  if (!REF_RE.test(ref)) return null;
  const key = `submissions/${ref}.json`;
  const rec = await store.get(key, { type: "json" });
  if (!rec) return null;
  // Fix #4: a manuscript upload keeps its bytes under files/<ref>/; remove them with the record.
  await deleteFileParts(store, ref);
  await store.delete(`uploads/${ref}.json`);
  await store.delete(key);
  // Marker on a fresh key, so a status read right after the delete can't see a cached copy of the record.
  await store.setJSON(`deleted/${ref}.json`, { ref, kind: rec.kind, deletedAt: new Date().toISOString(), by });
  const sh = rec.order && rec.order.sessionHash;
  if (sh) {
    const idxKey = `sessions/${sh}.json`;
    const idx = (await store.get(idxKey, { type: "json" })) || { refs: [] };
    idx.refs = Array.isArray(idx.refs) ? idx.refs.filter((r) => r !== ref) : [];
    if (Array.isArray(idx.uploads)) idx.uploads = idx.uploads.filter((r) => r !== ref);
    await store.setJSON(idxKey, idx);
  }
  return rec;
}

/** Fix #4: delete every stored part of a manuscript file. Returns how many were removed. */
export async function deleteFileParts(store, ref) {
  if (!REF_RE.test(ref)) return 0;
  const { blobs } = await store.list({ prefix: `files/${ref}/` });
  for (const b of blobs) await store.delete(b.key);
  return blobs.length;
}

/** True when the item was deleted (marker written by removeSubmission). */
export async function wasDeleted(store, ref) {
  if (!REF_RE.test(ref)) return false;
  return !!(await store.get(`deleted/${ref}.json`, { type: "json" }));
}

export const PENDING_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

/** Fix #4: remove uploads that were started but never finished (older than 24 hours), with their parts. */
export async function purgeStaleUploads(store, now = Date.now()) {
  const { blobs } = await store.list({ prefix: "uploads/" });
  const removed = [];
  for (const b of blobs) {
    const up = await store.get(b.key, { type: "json" });
    if (up && now - Date.parse(up.createdAt) <= PENDING_UPLOAD_TTL_MS) continue;
    const ref = (up && up.ref) || b.key.slice("uploads/".length, -".json".length);
    await deleteFileParts(store, ref);
    await store.delete(b.key);
    removed.push(ref);
  }
  return removed;
}

export async function getAndMaybePurge(store, ref, now = Date.now()) {
  if (!REF_RE.test(ref)) return null;
  const rec = await store.get(`submissions/${ref}.json`, { type: "json" });
  if (!rec) return null;
  if (isExpired(rec, now)) {
    await removeSubmission(store, ref, "retention");
    return null;
  }
  return rec;
}

export async function purgeExpired(store, now = Date.now()) {
  const { blobs } = await store.list({ prefix: "submissions/" });
  const purged = [];
  for (const b of blobs) {
    const rec = await store.get(b.key, { type: "json" });
    if (!isExpired(rec, now)) continue;
    const ref = rec && rec.ref;
    if (!ref) continue;
    await removeSubmission(store, ref, "retention");
    purged.push(ref);
  }
  await purgeStaleUploads(store, now);
  return purged;
}

export function ownerKeyOk(given) {
  const want = process.env.QB_OWNER_INBOX_KEY || "";
  if (want.length < 24 || !given) return false;
  const a = createHash("sha256").update(String(given)).digest();
  const b = createHash("sha256").update(want).digest();
  return timingSafeEqual(a, b);
}

/**
 * Alert is ON only when QB_INTAKE_ALERT_TO and a provider are set.
 * Preview hosts: never send to sarah@brundigebusiness.com; also require
 * QB_INTAKE_ALERT_PREVIEW="on" and a test address.
 */
export function alertDestination(event) {
  const to = (process.env.QB_INTAKE_ALERT_TO || "").trim().toLowerCase();
  if (!to || !to.includes("@") || to.includes("\n") || to.includes(",")) return null;
  const preview = PREVIEW_HOST.test(hostOf(event));
  if (preview) {
    if (to === SARAH_ALERT_ADDRESS) return null;
    if (process.env.QB_INTAKE_ALERT_PREVIEW !== "on") return null;
  }
  return to;
}

export function buildAlertMessage({ buyerName, ref, inboxUrl }) {
  const name = String(buyerName || "A buyer").replace(/[\r\n]+/g, " ").slice(0, 200);
  const safeRef = REF_RE.test(ref) ? ref : "";
  const url = String(inboxUrl || "").replace(/[\r\n]+/g, "").slice(0, 300);
  const subject = safeRef ? `New Studio brief ${safeRef}` : "New Studio brief";
  const text = `Buyer: ${name}\nOrder reference: ${safeRef}\nOpen the private inbox: ${url}\n`;
  return { subject, text, buyerName: name, ref: safeRef, inboxUrl: url };
}

function inboxUrlFor(event, ref) {
  const host = hostOf(event);
  const safeHost = host && /^[a-z0-9.-]+$/.test(host) ? host : PROD_HOST;
  const q = REF_RE.test(ref) ? `?ref=${ref}` : "";
  return `https://${safeHost}/.netlify/functions/studio-intake-owner${q}`;
}

async function sendWithProvider({ to, from, subject, text }) {
  const provider = (process.env.QB_INTAKE_ALERT_PROVIDER || "").trim().toLowerCase();
  const apiKey = (process.env.QB_INTAKE_ALERT_API_KEY || "").trim();
  if (!provider || !apiKey || !from) return { sent: false, reason: "provider-unset" };

  if (provider === "resend") {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(5000),
    });
    return { sent: r.ok, reason: r.ok ? "sent" : `http-${r.status}` };
  }
  if (provider === "postmark") {
    const r = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: { "X-Postmark-Server-Token": apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ From: from, To: to, Subject: subject, TextBody: text }),
      signal: AbortSignal.timeout(5000),
    });
    return { sent: r.ok, reason: r.ok ? "sent" : `http-${r.status}` };
  }
  if (provider === "sendgrid") {
    const r = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ personalizations: [{ to: [{ email: to }] }], from: { email: from }, subject, content: [{ type: "text/plain", value: text }] }),
      signal: AbortSignal.timeout(5000),
    });
    return { sent: r.ok, reason: r.ok ? "sent" : `http-${r.status}` };
  }
  if (provider === "mailgun") {
    const domain = (process.env.QB_INTAKE_ALERT_MAILGUN_DOMAIN || "").trim();
    if (!domain) return { sent: false, reason: "mailgun-domain-unset" };
    const body = new URLSearchParams({ from, to, subject, text });
    const r = await fetch(`https://api.mailgun.net/v3/${domain}/messages`, {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(`api:${apiKey}`).toString("base64") },
      body,
      signal: AbortSignal.timeout(5000),
    });
    return { sent: r.ok, reason: r.ok ? "sent" : `http-${r.status}` };
  }
  return { sent: false, reason: "unknown-provider" };
}

/** Best-effort alert. Never includes brief fields, manuscript pages, or session ids. Never throws. */
export async function maybeSendAlert(event, { buyerName, ref }) {
  try {
    const to = alertDestination(event);
    if (!to) return { sent: false, reason: "off" };
    const from = (process.env.QB_INTAKE_ALERT_FROM || "").trim();
    const msg = buildAlertMessage({ buyerName, ref, inboxUrl: inboxUrlFor(event, ref) });
    // Guard: the body must never contain anything beyond name, ref, and the inbox link.
    if (Object.keys(msg).some((k) => typeof msg[k] === "string" && /moodNotes|focusFirst|manuscript|mustHave|doNots/.test(msg[k]))) {
      return { sent: false, reason: "guard" };
    }
    return await sendWithProvider({ to, from, subject: msg.subject, text: msg.text });
  } catch {
    return { sent: false, reason: "error" };
  }
}

export function getIntakeStore(event, name) {
  return getStore(name || storeNameFor(event));
}
