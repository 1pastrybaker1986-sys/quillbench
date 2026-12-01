/**
 * POST /.netlify/functions/studio-intake
 * Private intake for paid Quillbench orders. A buyer's in-app "Cover brief" or
 * "Priority review" is sent here, checked against their paid Stripe Checkout
 * session, size-checked, and stored server-side in Netlify Blobs so Sarah can read it
 * in the owner inbox (studio-intake-owner). Built as a generic intake: new kinds
 * (for example a private manuscript upload) are added to KINDS below.
 *
 * Cover Design ($99) buyers can send a Cover brief. Priority review is Studio Bundle only.
 *
 * GET /.netlify/functions/studio-intake?ref=QB-...&session_id=cs_...
 *   Lets the buyer's app confirm a sent item arrived. Returns only { found, ref, kind, receivedAt }.
 *   Expired items are purged on read and then reported as not found.
 *
 * POST { action: "delete-my-brief", ref, sessionId }
 *   Buyer delete path: removes that item if the paid session owns it.
 *
 * Lambda-compatible handler (same style as checkout-status / cloud-save-library; the
 * Request/Response style returns 502 with this site's deploy method).
 *
 * Stores:
 * - "studio-intake" ONLY when env QB_INTAKE_STORE="studio-intake" (to be set for the
 *   production context only, in the gated release) AND the request host is quillbench.netlify.app.
 * - Otherwise "studio-intake-preview". Today QB_INTAKE_STORE is unset everywhere.
 * Test bypass (no Stripe lookup) only when ALL hold: env QB_INTAKE_TEST_BYPASS="on"
 * (set only for the branch-deploy context), QB_INTAKE_STORE is not "studio-intake", the
 * host is a <name>--quillbench.netlify.app preview host, and the session id starts with
 * "cs_test_qbpreviewbypass". A session id starting with "cs_test_qbpreviewbypassCD" is
 * treated as a paid Cover Design order. The bypass always writes to the preview store.
 *
 * Retention: each item is kept 1 year after the order is marked delivered (90 days for
 * a future manuscript-upload kind), then deleted automatically, or sooner on the
 * buyer's or owner's request.
 *
 * Email alert: off unless QB_INTAKE_ALERT_TO and a provider are set. The email contains
 * only the buyer's name, the order reference, and a link to the private owner view.
 * Preview hosts never send to sarah@brundigebusiness.com.
 * Never logs secrets, session ids or brief text.
 */
import Stripe from "stripe";
import { connectLambda, getStore } from "@netlify/blobs";
import { randomBytes } from "node:crypto";
import {
  PREVIEW_STORE,
  PROD_STORE,
  PREVIEW_HOST,
  REF_RE,
  SID_RE,
  BYPASS_PREFIX,
  BYPASS_COVER_PREFIX,
  BYPASS_EDIT_PREFIX,
  header,
  hostOf,
  storeNameFor,
  json,
  sidHash,
  retentionDaysFor,
  purgeExpired,
  getAndMaybePurge,
  removeSubmission,
  maybeSendAlert,
} from "./lib/studio-intake-shared.mjs";

const MAX_BODY_BYTES = 24 * 1024;
const MAX_FIELD_CHARS = 4000;
const MAX_PER_SESSION = 30;

const TRIMS = new Set(["", "5.5x8.5", "6x9", "other"]);

/** Intake kinds. Each lists which paid packages may send it and how to clean its fields. */
const KINDS = {
  "cover-brief": {
    label: "Cover brief",
    pkgs: new Set(["studio-bundle", "cover-design"]),
    clean(f) {
      const out = {};
      const allowed = new Set(["trimPref", "moodNotes", "comps", "mustHave", "doNots", "deliverables"]);
      for (const k of Object.keys(f)) if (!allowed.has(k)) throw bad(`Unknown field: ${k.slice(0, 40)}`);
      const trim = f.trimPref ?? "";
      if (typeof trim !== "string" || !TRIMS.has(trim)) throw bad("Invalid trim preference.");
      out.trimPref = trim;
      for (const k of ["moodNotes", "comps", "mustHave", "doNots"]) out[k] = text(f[k], k);
      const d = f.deliverables ?? {};
      if (!d || typeof d !== "object" || Array.isArray(d)) throw bad("Invalid deliverables.");
      for (const k of Object.keys(d)) if (!["front", "back", "spine", "ebook", "audiobook"].includes(k)) throw bad("Invalid deliverables.");
      out.deliverables = {};
      for (const k of ["front", "back", "spine", "ebook", "audiobook"]) {
        if (d[k] !== undefined && typeof d[k] !== "boolean") throw bad("Invalid deliverables.");
        out.deliverables[k] = d[k] === true;
      }
      const any = out.trimPref || out.moodNotes || out.comps || out.mustHave || out.doNots || Object.values(out.deliverables).some(Boolean);
      if (!any) throw bad("Nothing to send yet. Fill in at least one part of the brief.");
      return out;
    },
  },
  "priority-review": {
    label: "Priority review",
    pkgs: new Set(["studio-bundle"]),
    clean(f) {
      const allowed = new Set(["focusFirst", "openQuestions", "nonNegotiables"]);
      for (const k of Object.keys(f)) if (!allowed.has(k)) throw bad(`Unknown field: ${k.slice(0, 40)}`);
      const out = {};
      for (const k of allowed) out[k] = text(f[k], k);
      if (!out.focusFirst && !out.openQuestions && !out.nonNegotiables) throw bad("Nothing to send yet. Fill in at least one prompt.");
      return out;
    },
  },
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function bad(msg) {
  return new HttpError(400, msg);
}

function text(v, name) {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw bad(`Invalid ${name}.`);
  const s = v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim();
  if (s.length > MAX_FIELD_CHARS) throw new HttpError(413, `${name} is too long (max ${MAX_FIELD_CHARS} characters).`);
  return s;
}

function bypassAllowed(event, sid) {
  if (process.env.QB_INTAKE_TEST_BYPASS !== "on") return false;
  if (process.env.QB_INTAKE_STORE === PROD_STORE) return false;
  if (!sid.startsWith(BYPASS_PREFIX)) return false;
  return PREVIEW_HOST.test(hostOf(event));
}

function bypassPkg(sid) {
  if (sid.startsWith(BYPASS_COVER_PREFIX)) return "cover-design";
  if (sid.startsWith(BYPASS_EDIT_PREFIX)) return "full-edit";
  if (sid.startsWith(BYPASS_PREFIX)) return "studio-bundle";
  return null;
}

const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function newRef() {
  const bytes = randomBytes(10);
  let s = "";
  for (const b of bytes) s += B32[b % 32];
  return `QB-${s}`;
}

/** Returns { paid, pkg, mode, buyerName }. Never throws for unknown or forged ids. */
async function checkOrder(event, sid) {
  if (bypassAllowed(event, sid)) {
    return { paid: true, pkg: bypassPkg(sid), mode: "preview-test", buyerName: "Preview test" };
  }
  if (sid.startsWith(BYPASS_PREFIX)) return { paid: false, pkg: null, mode: "stripe", buyerName: "" };
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) throw new HttpError(503, "Not configured.");
  try {
    const stripe = new Stripe(secretKey);
    const s = await stripe.checkout.sessions.retrieve(sid);
    const pkg = s.metadata && typeof s.metadata.packageId === "string" ? s.metadata.packageId : null;
    const paid = s.payment_status === "paid" || s.payment_status === "no_payment_required";
    const details = s.customer_details && typeof s.customer_details === "object" ? s.customer_details : {};
    const buyerName = typeof details.name === "string" ? details.name.replace(/[\r\n]+/g, " ").trim().slice(0, 200) : "";
    return { paid, pkg, mode: "stripe", buyerName };
  } catch {
    return { paid: false, pkg: null, mode: "stripe", buyerName: "" };
  }
}

function parseBody(event) {
  const ct = header(event, "content-type").toLowerCase();
  if (!ct.startsWith("application/json")) throw new HttpError(415, "Send JSON.");
  const declared = Number(header(event, "content-length") || "0");
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "Too large.");
  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : String(event.body || "");
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) throw new HttpError(413, "Too large.");
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw bad("Invalid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Invalid body.");
  return body;
}

async function handleDelete(event, body) {
  const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  const ref = typeof body.ref === "string" ? body.ref.trim() : "";
  if (!REF_RE.test(ref) || !SID_RE.test(sid)) throw bad("Invalid request.");
  const storeName = sid.startsWith(BYPASS_PREFIX) ? PREVIEW_STORE : storeNameFor(event);
  connectLambda(event);
  const store = getStore(storeName);
  await purgeExpired(store);
  const rec = await store.get(`submissions/${ref}.json`, { type: "json" });
  if (!rec || !rec.order || rec.order.sessionHash !== sidHash(sid)) {
    throw new HttpError(404, "Already deleted or not found.");
  }
  await removeSubmission(store, ref);
  return json(200, { ok: true, ref, deleted: true });
}

async function handlePost(event) {
  const body = parseBody(event);
  if (body.action === "delete-my-brief") return handleDelete(event, body);

  const kindId = typeof body.kind === "string" ? body.kind : "";
  const kind = Object.prototype.hasOwnProperty.call(KINDS, kindId) ? KINDS[kindId] : null;
  if (!kind) throw bad("Unknown kind.");

  const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  if (!SID_RE.test(sid)) throw new HttpError(402, "We couldn't find a paid order on this device.");

  const book = body.book && typeof body.book === "object" ? body.book : {};
  const bookId = typeof book.id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(book.id) ? book.id : "";
  const bookTitle = text(book.title, "title").slice(0, 200);
  if (!bookId) throw bad("Invalid book.");

  const fieldsIn = body.fields;
  if (!fieldsIn || typeof fieldsIn !== "object" || Array.isArray(fieldsIn)) throw bad("Invalid fields.");
  const fields = kind.clean(fieldsIn);

  const order = await checkOrder(event, sid);
  if (!order.paid) throw new HttpError(402, "We couldn't confirm a paid order for this device.");
  if (!kind.pkgs.has(order.pkg)) throw new HttpError(403, `${kind.label} isn't part of this order.`);

  const storeName = order.mode === "preview-test" ? PREVIEW_STORE : storeNameFor(event);
  if (order.mode === "preview-test" && storeName === PROD_STORE) throw new HttpError(503, "Not configured.");
  connectLambda(event);
  const store = getStore(storeName);
  await purgeExpired(store);

  const sh = sidHash(sid);
  const idxKey = `sessions/${sh}.json`;
  const idx = (await store.get(idxKey, { type: "json" })) || { refs: [] };
  if (!Array.isArray(idx.refs)) idx.refs = [];
  if (idx.refs.length >= MAX_PER_SESSION) throw new HttpError(429, "Too many sends for this order. Please email Quillbench.");

  const ref = newRef();
  const receivedAt = new Date().toISOString();
  const buyerName = order.buyerName || "";
  const record = {
    v: 2,
    ref,
    kind: kindId,
    label: kind.label,
    receivedAt,
    mode: order.mode,
    order: { pkg: order.pkg, sessionId: sid, sessionHash: sh },
    book: { id: bookId, title: bookTitle },
    buyer: { name: buyerName },
    deliveredAt: null,
    deleteAfter: null,
    retentionDays: retentionDaysFor(kindId),
    fields,
    host: hostOf(event),
  };
  await store.setJSON(`submissions/${ref}.json`, record, { metadata: { receivedAt, kind: kindId, sessionHash: sh } });
  idx.refs.push(ref);
  await store.setJSON(idxKey, idx);

  await maybeSendAlert(event, { buyerName: buyerName || "A buyer", ref });

  return json(200, { ok: true, ref, kind: kindId, receivedAt, mode: order.mode });
}

async function handleGet(event) {
  const q = event.queryStringParameters || {};
  const ref = String(q.ref || "").trim();
  const sid = String(q.session_id || "").trim();
  if (!REF_RE.test(ref) || !SID_RE.test(sid)) throw bad("Invalid request.");
  const names = sid.startsWith(BYPASS_PREFIX) ? [PREVIEW_STORE] : [storeNameFor(event)];
  connectLambda(event);
  for (const name of names) {
    const store = getStore(name);
    await purgeExpired(store);
    const rec = await getAndMaybePurge(store, ref);
    if (rec && rec.order && rec.order.sessionHash === sidHash(sid)) {
      return json(200, { found: true, ref, kind: rec.kind, receivedAt: rec.receivedAt });
    }
  }
  return json(404, { found: false });
}

export async function handler(event) {
  try {
    if (event.httpMethod === "POST") return await handlePost(event);
    if (event.httpMethod === "GET") return await handleGet(event);
    return json(405, { error: "POST or GET only." });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { ok: false, error: err.message });
    return json(500, { ok: false, error: "Something went wrong. Your notes are still saved on your device." });
  }
}
