/**
 * Private manuscript upload for paid Quillbench orders (fix #4).
 * A paid buyer sends a DOCX, PDF, TXT or MD file, or a Cover Design buyer a PNG, JPG or WEBP
 * picture (Sarah, 8:53 PM CT Nov 11, 2026). It is stored server-side in a private
 * Netlify Blobs store (same store as studio-intake) and shows up in Sarah's owner inbox
 * (studio-intake-owner) as submission kind "manuscript-upload". Nothing here is public.
 *
 * Why chunks: Netlify buffered functions accept about 6 MB per request, and binary bodies
 * arrive base64 encoded (about 4/3 larger). Files up to MAX_FILE_BYTES (50 MB) are sent in
 * CHUNK_BYTES (2 MiB) parts, each its own request well under the limit.
 *
 * POST ?action=init      JSON { sessionId, book:{id,title}, filename, size, sha256, type }
 *                        -> paid-order check, extension and size check -> { ref, uploadToken, chunkBytes, parts }
 * POST ?action=chunk&ref=QB-...&i=N   raw bytes (application/octet-stream)
 *                        headers x-upload-token, x-chunk-sha256 -> stored as files/<ref>/<N>
 * POST ?action=complete&ref=QB-...    header x-upload-token -> reads every part, checks the
 *                        whole-file sha256, size and content type (by bytes, not the name),
 *                        then writes submissions/<ref>.json. -> { ok, ref, receivedAt }
 * POST ?action=delete    JSON { sessionId, ref } -> buyer's own delete request; removes the
 *                        record and every file part at once (shared removeSubmission) and writes a
 *                        deleted/<ref>.json marker so status reads can't show a cached copy.
 * GET  ?ref=QB-...&session_id=cs_... -> { found, ref, kind, receivedAt, deleted }
 *
 * Stores, paid check and test bypass: shared with studio-intake (lib/studio-intake-shared.mjs,
 * lib/studio-order.mjs). "studio-intake" only when env QB_INTAKE_STORE="studio-intake" and the host is
 * quillbench.netlify.app; otherwise "studio-intake-preview". Bypass test orders always use the preview store.
 *
 * Retention (Sarah, 2:40 PM CT Nov 11, 2026): manuscript uploads are kept about 90 days after the
 * order is delivered, then deleted; sooner on the buyer's request. Same top-level fields as fix #1:
 * deliveredAt, deleteAfter, retentionDays (90). Until "mark-delivered", deleteAfter is a backstop
 * (BACKSTOP_DAYS after upload; Sarah, 3:30 PM CT Nov 11, 2026: 1 year after upload if never delivered). Purge: shared purgeExpired (every intake/owner call,
 * the daily studio-intake-purge, and the owner's "Run cleanup now").
 * Lambda-compatible handler. Never logs secrets, session ids or file contents. No email.
 */
import { connectLambda, getStore, setEnvironmentContext } from "@netlify/blobs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  PROD_STORE,
  PREVIEW_STORE,
  REF_RE,
  SID_RE,
  BYPASS_PREFIX,
  hostOf,
  header,
  storeNameFor,
  json,
  sidHash,
  retentionDaysFor,
  purgeExpired,
  removeSubmission,
  getAndMaybePurge,
  wasDeleted,
  maybeSendAlert,
  PENDING_UPLOAD_TTL_MS,
} from "./lib/studio-intake-shared.mjs";
import { HttpError, checkOrder } from "./lib/studio-order.mjs";
import { validateImage, sanitizeImage } from "./lib/image-sanitize.mjs";
import {
  UPLOAD_SLOT_LIMIT,
  reserveUploadSlot,
  releaseUploadSlot,
  commitUploadSlot,
  backfillStoredSlots,
} from "./lib/upload-slots.mjs";

const SHA_RE = /^[0-9a-f]{64}$/;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Per-picture cap for Cover Design, Studio Bundle and Full Edit buyers. 20 MB is enough for a high-res PNG, JPG or WEBP
 *  cover reference, and sits inside the existing 50 MB manuscript cap. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const CHUNK_BYTES = 2 * 1024 * 1024;
const MAX_JSON_BYTES = 8 * 1024;
const MAX_PER_SESSION = 30;
const MAX_UPLOADS_PER_SESSION = UPLOAD_SLOT_LIMIT;
const DAY = 86400000;
/** Until the order is marked delivered: delete this many days after upload (Sarah to confirm). */
const BACKSTOP_DAYS = 365;

const KIND = "manuscript-upload";
const LABEL = "Manuscript file";
const PICTURE_LABEL = "Picture";
const PKGS = new Set(["studio-bundle", "full-edit", "cover-design"]);
/** Pictures are allowed for every paid package that can send a file
 *  (Cover Design, Studio Bundle, Full Edit). Sarah, 8:53 and 9:21 PM CT Nov 11, 2026. */
export const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp"]);
export const TYPE_ERR = "Send a .docx, .pdf, .txt or .md file. You can also send a .png, .jpg or .webp picture.";
export const IMAGE_SIZE_ERR = "That picture is too big. The limit is 20 MB. Try a smaller file, or email Quillbench for a larger file.";
const TYPES = {
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", name: "Word (DOCX)" },
  pdf: { mime: "application/pdf", name: "PDF" },
  txt: { mime: "text/plain; charset=utf-8", name: "Plain text (TXT)" },
  md: { mime: "text/markdown; charset=utf-8", name: "Markdown (MD)" },
  png: { mime: "image/png", name: "PNG picture" },
  jpg: { mime: "image/jpeg", name: "JPEG picture" },
  jpeg: { mime: "image/jpeg", name: "JPEG picture" },
  webp: { mime: "image/webp", name: "WEBP picture" },
};

const bad = (m) => new HttpError(400, m);
const sha256hex = (buf) => createHash("sha256").update(buf).digest("hex");
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function newRef() {
  let s = "";
  for (const b of randomBytes(10)) s += B32[b % 32];
  return `QB-${s}`;
}
function sameHash(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function readJson(event) {
  const ct = header(event, "content-type").toLowerCase();
  if (!ct.startsWith("application/json")) throw new HttpError(415, "Send JSON.");
  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : String(event.body || "");
  if (Buffer.byteLength(raw, "utf8") > MAX_JSON_BYTES) throw new HttpError(413, "Too large.");
  try {
    const b = JSON.parse(raw);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw 0;
    return b;
  } catch {
    throw bad("Invalid JSON.");
  }
}

function cleanText(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max);
}

/** Extension from the buyer's file name. */
function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return m ? m[1].toLowerCase() : "";
}

export function isPng(b) {
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A. Task requires 89 50 4E 47; we check all 8.
  return (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  );
}
export function isJpeg(b) {
  // JPEG: FF D8 FF
  return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}
export function isWebp(b) {
  // WEBP: RIFF....WEBP
  return (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  );
}

/** Quick check on the first bytes (part 0). Returns an error message or "". */
export function sniffStart(ext, b) {
  if (ext === "png") return isPng(b) ? "" : "That file isn't a real PNG picture. Save it again as PNG and retry.";
  if (ext === "jpg" || ext === "jpeg") return isJpeg(b) ? "" : "That file isn't a real JPEG picture. Save it again as JPEG and retry.";
  if (ext === "webp") return isWebp(b) ? "" : "That file isn't a real WEBP picture. Save it again as WEBP and retry.";
  const isPdf = b.subarray(0, 1024).includes(Buffer.from("%PDF-"));
  const isZip = b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
  if (ext === "pdf") return isPdf ? "" : "That file isn't a real PDF. Export it again as PDF and retry.";
  if (ext === "docx") return isZip ? "" : "That file isn't a real Word .docx file. Save it again as .docx and retry.";
  if (isPdf || isZip) return "That file looks like a PDF or Word file, not plain text. Rename it to match, or save it as .txt.";
  if (b.includes(0)) return "That file isn't plain text. Save it as UTF-8 text (.txt or .md) and retry.";
  return "";
}

/** Full check on the whole file. Returns { error, detected, notes }. */
export function sniffWhole(ext, whole) {
  const startErr = sniffStart(ext, whole.subarray(0, 4096));
  if (startErr) return { error: startErr };
  const notes = [];
  if (IMAGE_EXTS.has(ext)) {
    const v = validateImage(ext, whole);
    if (v.error) return { error: v.error };
    return { error: "", detected: ext === "jpeg" ? "jpg" : ext, notes };
  }
  if (ext === "pdf") {
    const tail = whole.subarray(Math.max(0, whole.length - 2048)).toString("latin1");
    if (!tail.includes("%%EOF")) return { error: "That PDF looks cut off. Export it again and retry." };
    if (!whole.includes(Buffer.from("/Font"))) notes.push("No text layer found (looks like a scan). Sarah may need the Word file too.");
    return { error: "", detected: "pdf", notes };
  }
  if (ext === "docx") {
    // Zip central directory names are stored as plain bytes.
    if (!whole.includes(Buffer.from("[Content_Types].xml")) || !whole.includes(Buffer.from("word/document.xml"))) {
      return { error: "That file isn't a real Word .docx file. Save it again as .docx and retry." };
    }
    if (whole.includes(Buffer.from("vbaProject.bin"))) return { error: "Files with macros can't be sent. Save it as a plain .docx and retry." };
    const eocd = whole.subarray(Math.max(0, whole.length - 66000)).lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) return { error: "That Word file looks cut off. Save it again and retry." };
    return { error: "", detected: "docx", notes };
  }
  // txt / md: must be valid UTF-8 with no NUL bytes.
  if (whole.includes(0)) return { error: "That file isn't plain text. Save it as UTF-8 text (.txt or .md) and retry." };
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(whole);
  } catch {
    return { error: "That text file isn't UTF-8. Save it as UTF-8 text and retry." };
  }
  return { error: "", detected: ext, notes };
}

function connectBlobs(event) {
  connectLambda(event);
  try {
    const data = JSON.parse(Buffer.from(event.blobs || "", "base64").toString("utf8"));
    const uncached = typeof data.url_uncached === "string" ? data.url_uncached : "";
    if (!uncached || !data.url || !data.token) return;
    setEnvironmentContext({
      deployID: event.headers && event.headers["x-nf-deploy-id"],
      edgeURL: data.url,
      uncachedEdgeURL: uncached,
      siteID: event.headers && event.headers["x-nf-site-id"],
      token: data.token,
    });
  } catch {
    /* keep the context from connectLambda */
  }
}

function blobsStore(name) {
  return getStore(name, { consistency: "strong" });
}

async function addToSessionIndex(store, sessionHash, ref) {
  const idxKey = `sessions/${sessionHash}.json`;
  for (let attempt = 0; attempt < 8; attempt++) {
    const got = await store.getWithMetadata(idxKey, { type: "json", consistency: "strong" });
    const idx = got && got.data && typeof got.data === "object" ? { ...got.data } : { refs: [] };
    idx.refs = Array.isArray(idx.refs) ? idx.refs.slice() : [];
    idx.uploads = Array.isArray(idx.uploads) ? idx.uploads.slice() : [];
    if (!idx.refs.includes(ref)) idx.refs.push(ref);
    if (!idx.uploads.includes(ref)) idx.uploads.push(ref);
    const wr = got && got.etag
      ? await store.setJSON(idxKey, idx, { onlyIfMatch: got.etag })
      : await store.setJSON(idxKey, idx, { onlyIfNew: true });
    if (wr && wr.modified) return;
  }
  throw new HttpError(500, "Couldn't send right now. Try again in a minute.");
}

async function actionInit(event) {
  const body = readJson(event);
  const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  if (!SID_RE.test(sid)) throw new HttpError(402, "We couldn't find a paid order on this device.");
  const book = body.book && typeof body.book === "object" ? body.book : {};
  const bookId = typeof book.id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(book.id) ? book.id : "";
  if (!bookId) throw bad("Invalid book.");
  const bookTitle = cleanText(book.title, 200);
  const filename = cleanText(body.filename, 180).replace(/[\\/]/g, "_");
  const ext = extOf(filename);
  if (!filename || !TYPES[ext]) throw new HttpError(415, TYPE_ERR);
  const size = Number(body.size);
  if (!Number.isInteger(size) || size <= 0) throw bad("That file is empty.");
  if (IMAGE_EXTS.has(ext)) {
    if (size > MAX_IMAGE_BYTES) throw new HttpError(413, IMAGE_SIZE_ERR);
  } else if (size > MAX_FILE_BYTES) {
    throw new HttpError(413, `That file is too big. The limit is ${MAX_FILE_BYTES / 1024 / 1024} MB. Try saving without images, or email Quillbench for a larger file.`);
  }
  const sha = String(body.sha256 || "").toLowerCase();
  if (!SHA_RE.test(sha)) throw bad("Invalid file check.");

  const order = await checkOrder(event, sid);
  if (!order.paid) throw new HttpError(402, "We couldn't confirm a paid order for this device.");
  if (!PKGS.has(order.pkg)) throw new HttpError(403, "Sending a manuscript file isn't part of this order.");

  const storeName = order.mode === "preview-test" ? PREVIEW_STORE : storeNameFor(event);
  if (order.mode === "preview-test" && storeName === PROD_STORE) throw new HttpError(503, "Not configured.");
  connectBlobs(event);
  const store = blobsStore(storeName);
  await purgeExpired(store);
  const sh = sidHash(sid);
  const idx = (await store.get(`sessions/${sh}.json`, { type: "json", consistency: "strong" })) || { refs: [] };
  if (Array.isArray(idx.refs) && idx.refs.length >= MAX_PER_SESSION) throw new HttpError(429, "Too many sends for this order. Please email Quillbench.");

  const ref = newRef();
  await backfillStoredSlots(store, sh, idx.uploads, { limit: MAX_UPLOADS_PER_SESSION });
  // Claim a slot now, before the pending upload is written, so two inits
  // that start together cannot both pass the cap of 10.
  const slot = await reserveUploadSlot(store, sh, ref, { limit: MAX_UPLOADS_PER_SESSION });
  if (!slot) throw new HttpError(429, "Too many files for this order. Please email Quillbench.");
  const token = randomBytes(24).toString("base64url");
  const parts = Math.ceil(size / CHUNK_BYTES);
  await store.setJSON(`uploads/${ref}.json`, {
    v: 1,
    ref,
    createdAt: new Date().toISOString(),
    tokenHash: sha256hex(token),
    storeName,
    mode: order.mode,
    order: { pkg: order.pkg, sessionId: sid, sessionHash: sh },
    buyer: { name: order.buyerName || "" },
    book: { id: bookId, title: bookTitle },
    filename,
    ext,
    size,
    sha256: sha,
    parts,
    host: hostOf(event),
    slot,
  });
  return json(200, { ok: true, ref, uploadToken: token, chunkBytes: CHUNK_BYTES, parts });
}

async function loadPending(event, ref) {
  if (!REF_RE.test(ref)) throw bad("Invalid request.");
  const token = header(event, "x-upload-token");
  connectBlobs(event);
  for (const name of [PREVIEW_STORE, storeNameFor(event)].filter((v, i, a) => a.indexOf(v) === i)) {
    const store = blobsStore(name);
    const up = await store.get(`uploads/${ref}.json`, { type: "json", consistency: "strong" });
    if (up && up.storeName === name) {
      if (!token || !sameHash(sha256hex(token), up.tokenHash)) throw new HttpError(401, "Upload expired. Please choose the file again.");
      if (Date.now() - Date.parse(up.createdAt) > PENDING_UPLOAD_TTL_MS) throw new HttpError(410, "Upload expired. Please choose the file again.");
      return { store, up };
    }
  }
  throw new HttpError(404, "Upload expired. Please choose the file again.");
}

async function actionChunk(event, q) {
  const ref = String(q.ref || "");
  const i = Number(q.i);
  const { store, up } = await loadPending(event, ref);
  if (!Number.isInteger(i) || i < 0 || i >= up.parts) throw bad("Invalid part.");
  const buf = event.isBase64Encoded ? Buffer.from(event.body || "", "base64") : Buffer.from(String(event.body || ""), "binary");
  const want = i < up.parts - 1 ? CHUNK_BYTES : up.size - CHUNK_BYTES * (up.parts - 1);
  if (buf.length !== want) throw bad("Part size doesn't match. Please try again.");
  const claimed = header(event, "x-chunk-sha256").toLowerCase();
  if (!SHA_RE.test(claimed) || claimed !== sha256hex(buf)) throw bad("Part was damaged in transit. Please try again.");
  if (i === 0) {
    const err = sniffStart(up.ext, buf);
    if (err) {
      await releaseUploadSlot(store, up.order.sessionHash, ref, { limit: MAX_UPLOADS_PER_SESSION });
      await store.delete(`uploads/${ref}.json`);
      throw new HttpError(415, err);
    }
  }
  await store.set(`files/${ref}/${String(i).padStart(4, "0")}`, buf, { metadata: { sha256: claimed, bytes: buf.length } });
  return json(200, { ok: true, i });
}

async function actionComplete(event, q) {
  const ref = String(q.ref || "");
  const { store, up } = await loadPending(event, ref);
  const hash = createHash("sha256");
  const bufs = [];
  let total = 0;
  for (let i = 0; i < up.parts; i++) {
    const ab = await store.get(`files/${ref}/${String(i).padStart(4, "0")}`, { type: "arrayBuffer" });
    if (!ab) throw new HttpError(409, "Some of the file didn't arrive. Please try again.");
    const b = Buffer.from(ab);
    hash.update(b);
    bufs.push(b);
    total += b.length;
  }
  const digest = hash.digest("hex");
  const fail = async (status, msg) => {
    const { blobs } = await store.list({ prefix: `files/${ref}/` });
    for (const x of blobs) await store.delete(x.key);
    await releaseUploadSlot(store, up.order.sessionHash, ref, { limit: MAX_UPLOADS_PER_SESSION });
    await store.delete(`uploads/${ref}.json`);
    throw new HttpError(status, msg);
  };
  if (total !== up.size || digest !== up.sha256) await fail(422, "The file changed in transit. Please try again.");
  const whole = Buffer.concat(bufs, total);
  const sn = sniffWhole(up.ext, whole);
  if (sn.error) await fail(415, sn.error);

  let stored = whole;
  let storedDigest = digest;
  let storedSize = total;
  let storedParts = up.parts;
  if (IMAGE_EXTS.has(up.ext)) {
    const cleaned = await sanitizeImage(up.ext, whole);
    if (cleaned.error) await fail(415, cleaned.error);
    stored = cleaned.buffer;
    if (cleaned.changed) {
      storedDigest = sha256hex(stored);
      storedSize = stored.length;
      storedParts = Math.max(1, Math.ceil(storedSize / CHUNK_BYTES));
      const { blobs } = await store.list({ prefix: `files/${ref}/` });
      for (const x of blobs) await store.delete(x.key);
      for (let i = 0; i < storedParts; i++) {
        const part = stored.subarray(i * CHUNK_BYTES, Math.min(storedSize, (i + 1) * CHUNK_BYTES));
        await store.set(`files/${ref}/${String(i).padStart(4, "0")}`, part, { metadata: { sha256: sha256hex(part), bytes: part.length } });
      }
    }
  }

  const receivedAt = new Date().toISOString();
  const record = {
    v: 2,
    ref,
    kind: KIND,
    label: IMAGE_EXTS.has(up.ext) ? PICTURE_LABEL : LABEL,
    receivedAt,
    mode: up.mode,
    order: up.order,
    book: up.book,
    buyer: up.buyer || { name: "" },
    // Same retention fields as fix #1 (top level). deleteAfter is 1 year after upload until Sarah
    // marks the order delivered (Sarah, 3:30 PM CT Nov 11, 2026); mark-delivered then sets deliveredAt + 90 days.
    deliveredAt: null,
    deleteAfter: new Date(Date.parse(receivedAt) + BACKSTOP_DAYS * DAY).toISOString(),
    retentionDays: retentionDaysFor(KIND),
    retentionBasis: `backstop: ${BACKSTOP_DAYS} days after upload until marked delivered`,
    fields: {
      filename: up.filename,
      type: TYPES[up.ext].name,
      sizeBytes: storedSize,
      sha256: storedDigest,
      notes: (sn.notes || []).join(" "),
    },
    file: { ext: up.ext, mime: TYPES[up.ext].mime, parts: storedParts, chunkBytes: CHUNK_BYTES, size: storedSize, sha256: storedDigest },
    host: up.host,
  };
  const committed = await commitUploadSlot(store, up.order.sessionHash, ref, { limit: MAX_UPLOADS_PER_SESSION });
  if (!committed) await fail(429, "Too many files for this order. Please email Quillbench.");
  await store.setJSON(`submissions/${ref}.json`, record, { metadata: { receivedAt, kind: KIND, sessionHash: up.order.sessionHash } });
  await addToSessionIndex(store, up.order.sessionHash, ref);
  await store.delete(`uploads/${ref}.json`);
  await maybeSendAlert(event, { buyerName: (up.buyer && up.buyer.name) || "A buyer", ref });
  return json(200, { ok: true, ref, kind: KIND, receivedAt, mode: up.mode, sha256: storedDigest, notes: record.fields.notes });
}

async function actionDelete(event) {
  const body = readJson(event);
  const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  const ref = typeof body.ref === "string" ? body.ref.trim() : "";
  if (!SID_RE.test(sid) || !REF_RE.test(ref)) throw bad("Invalid request.");
  const name = sid.startsWith(BYPASS_PREFIX) ? PREVIEW_STORE : storeNameFor(event);
  connectBlobs(event);
  const store = blobsStore(name);
  if (await wasDeleted(store, ref)) return json(200, { ok: true, ref, deleted: true, already: true });
  const rec = await store.get(`submissions/${ref}.json`, { type: "json", consistency: "strong" });
  if (!rec || rec.kind !== KIND || !rec.order || !sameHash(rec.order.sessionHash, sidHash(sid))) {
    return json(404, { ok: false, error: "We couldn't find that file for this order." });
  }
  await removeSubmission(store, ref, "buyer");
  await releaseUploadSlot(store, rec.order.sessionHash, ref, { limit: MAX_UPLOADS_PER_SESSION });
  return json(200, { ok: true, ref, deleted: true });
}

async function handleGet(event) {
  const q = event.queryStringParameters || {};
  const ref = String(q.ref || "").trim();
  const sid = String(q.session_id || "").trim();
  if (!REF_RE.test(ref) || !SID_RE.test(sid)) throw bad("Invalid request.");
  const name = sid.startsWith(BYPASS_PREFIX) ? PREVIEW_STORE : storeNameFor(event);
  connectBlobs(event);
  const store = blobsStore(name);
  if (await wasDeleted(store, ref)) return json(404, { found: false, deleted: true });
  const rec = await getAndMaybePurge(store, ref);
  if (rec && rec.order && sameHash(rec.order.sessionHash, sidHash(sid))) {
    return json(200, { found: true, ref, kind: rec.kind, receivedAt: rec.receivedAt });
  }
  return json(404, { found: false });
}

export async function handler(event) {
  try {
    if (event.httpMethod === "GET") return await handleGet(event);
    if (event.httpMethod !== "POST") return json(405, { error: "POST or GET only." });
    const q = event.queryStringParameters || {};
    if (q.action === "init") return await actionInit(event);
    if (q.action === "chunk") return await actionChunk(event, q);
    if (q.action === "complete") return await actionComplete(event, q);
    if (q.action === "delete") return await actionDelete(event);
    return json(400, { ok: false, error: "Unknown action." });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { ok: false, error: err.message });
    return json(500, { ok: false, error: "Couldn't send right now. Try again in a minute." });
  }
}
