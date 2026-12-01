/**
 * Testable core for the plan #11 order-status function.
 * No Netlify or Stripe imports; those stay in the thin handler wrapper.
 */
import { randomBytes } from "node:crypto";
import {
  INTAKE_RE,
  SID_RE,
  BYPASS_PREFIX,
  FILE_RETURN_ENABLED,
  CUSTOMER_EMAIL_ENABLED,
  RETENTION_ENABLED,
  STATUSES,
  header,
  hostOf,
  isPreviewHost,
  isProdHost,
  json,
  jsonWithCors,
  corsHeaders,
  clientIp,
  rateDebugParts,
  consumeRateLimit,
  RATE_LIMITS,
  GLOBAL_CEILING_KEY,
  cleanupExpiredRateLimits,
  maybeCleanupExpiredRateLimits,
  resolveStatusLimits,
  normalizeIntakeId,
  rateCodeHash,
  sidHash,
  sha256Hex,
  newIntakeId,
  previewSessionId,
  packageOfBypass,
  orderKey,
  fileKey,
  cleanTitle,
  cleanBookId,
  validatePackageId,
  nextStatusAllowed,
  publicStatusView,
  shouldPurgeExpired,
  shouldSendCustomerEmail,
} from "./order-status-shared.mjs";

export const MAX_BODY_BYTES = 200 * 1024;
export const MAX_FILE_BYTES = 120 * 1024;
const MAX_FILE_NAME = 80;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function bad(msg) {
  return new HttpError(400, msg);
}

export function parseBody(event) {
  const ct = header(event, "content-type").toLowerCase();
  if (event.httpMethod === "GET") return { action: String((event.queryStringParameters || {}).action || "status") };
  if (ct && !ct.startsWith("application/json")) throw new HttpError(415, "Send JSON.");
  const declared = Number(header(event, "content-length") || "0");
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "Too large.");
  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : String(event.body || "");
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) throw new HttpError(413, "Too large.");
  if (!raw) return {};
  try {
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Invalid JSON.");
    return body;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw bad("Invalid JSON.");
  }
}

export function requirePreview(event) {
  const host = hostOf(event);
  if (isProdHost(host) || !isPreviewHost(host)) {
    throw new HttpError(403, "This preview function does not run on the live site.");
  }
}

/** Lookups run on the live host and on deploy previews only. */
export function requireKnownHost(event) {
  const host = hostOf(event);
  if (!isProdHost(host) && !isPreviewHost(host)) throw new HttpError(403, "Not available here.");
}

const STATUS_ORDER = ["pending", "received", "in-progress", "delivered"];

export function requireIntake(value) {
  const id = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!INTAKE_RE.test(id)) throw bad("Enter a valid intake code.");
  return id;
}

export async function readOrder(store, intakeId) {
  const key = orderKey(intakeId);
  let rec;
  try {
    rec = await store.get(key, { type: "json", consistency: "strong" });
  } catch {
    rec = await store.get(key, { type: "json" });
  }
  return rec && typeof rec === "object" ? rec : null;
}

export function reply(event, statusCode, body) {
  return jsonWithCors(event, statusCode, body);
}

function attachRateDebug(event, result, label) {
  if (header(event, "x-qb-rate-debug") !== "1" || !result) return;
  // Never put a raw intake code in this header. key is a hash.
  const parts = rateDebugParts(event);
  const extra = [
    result.allowed ? "allow" : "deny",
    `bucket=${label}`,
    `count=${result.count}`,
    `limit=${result.limit}`,
    `taken=${result.taken == null ? "" : result.taken}`,
    `closed=${result.closed ? 1 : 0}`,
    `state=${result.lastState || ""}`,
    `key=${result.ipHash || ""}`,
    `win=${result.window == null ? "" : result.window}`,
    `src=${parts.src}`,
    `xff0=${parts.xffFirst || ""}`,
    `xffL=${parts.xffLast || ""}`,
    `nf=${parts.nf || ""}`,
    `chosen=${parts.chosen || ""}`,
  ].join("; ");
  event._qbRateDebug = { "X-QB-Rate-Debug": extra };
}

async function consumeBucket(event, store, deps, bucket, keyId, limit, label, extra = {}) {
  const result = await consumeRateLimit(store, {
    ip: keyId,
    bucket,
    limit,
    nowMs: deps && deps.nowMs,
    ...extra,
  });
  attachRateDebug(event, result, label);
  if (!result.allowed) {
    throw new HttpError(429, "Too many requests. Try again in a moment.");
  }
  return result;
}

export async function enforceRateLimit(event, store, bucket, deps) {
  const cfg = resolveStatusLimits(deps && deps.rateLimits);
  const limit = bucket === "register" ? cfg.register
    : bucket === "restore" ? cfg.restore
    : bucket === "preview-set-status" ? cfg.previewSet
    : Number((cfg.limits[bucket]) ?? RATE_LIMITS[bucket] ?? 40);
  // Per-client cap, keyed only on clientIp() (x-nf-client-connection-ip).
  // X-Forwarded-For is ignored. The literal "preview-shared" is not used.
  return consumeBucket(event, store, deps, bucket, clientIp(event), limit, bucket);
}

async function enforceUnknownLookupLimits(event, store, deps, { includeClientTotal = false } = {}) {
  const cfg = resolveStatusLimits(deps && deps.rateLimits);
  const client = clientIp(event);
  await consumeBucket(event, store, deps, "status-unknown", client, cfg.unknownClient, "status-unknown");
  if (includeClientTotal) {
    await consumeBucket(event, store, deps, "status-client", client, cfg.perClient, "status-client");
  }
  // Unknown lookups stay inside the global cap: they may only claim slots
  // 1..(global-reserved). Reserved slots are never written by this path.
  return consumeBucket(
    event, store, deps,
    "status-global", GLOBAL_CEILING_KEY, cfg.unknownGlobal, "status-global-unknown",
    { slotMin: 1, slotMax: Math.max(1, cfg.unknownGlobal), preferMin: 1 },
  );
}

async function enforcePerCodeAndClient(event, store, deps, intake) {
  const cfg = resolveStatusLimits(deps && deps.rateLimits);
  if (intake) {
    await consumeBucket(event, store, deps, "status-code", rateCodeHash(intake), cfg.perCode, "status-code");
  }
  return consumeBucket(event, store, deps, "status-client", clientIp(event), cfg.perClient, "status-client");
}

async function enforceKnownGlobal(event, store, deps, intake) {
  const cfg = resolveStatusLimits(deps && deps.rateLimits);
  const reservedStart = cfg.unknownGlobal + 1;
  if (cfg.reserved < 1 || reservedStart > cfg.global) {
    throw new HttpError(429, "Too many requests. Try again in a moment.");
  }
  // Per-client cap on the reserved pool, so one client cannot spend every
  // reserved slot by cycling known codes.
  await consumeBucket(
    event, store, deps,
    "status-known-client", clientIp(event), cfg.reservedPerClient, "status-known-client",
  );
  // Per-code cap on reserved slots. This 429s when the code has used its
  // budget; known lookups never fall back into the unknown range 1..(global-reserved).
  if (intake) {
    await consumeBucket(
      event, store, deps,
      "status-code-reserved", rateCodeHash(intake), cfg.reservedPerCode, "status-code-reserved",
    );
  }
  // Known lookups claim ONLY the reserved pool.
  return consumeBucket(
    event, store, deps,
    "status-global", GLOBAL_CEILING_KEY, cfg.reserved, "status-global-known",
    {
      slotMin: reservedStart,
      slotMax: cfg.global,
      preferMin: reservedStart,
    },
  );
}

export async function enforceStatusRateLimit(event, store, body, deps) {
  // Kept for tests that call this helper. The status action uses the
  // classified path in handleAction so known codes get reserved headroom.
  const raw = (body && body.intakeId) || (event && event.queryStringParameters && event.queryStringParameters.intakeId) || "";
  const intake = normalizeIntakeId(raw);
  if (!intake) {
    return enforceUnknownLookupLimits(event, store, deps, { includeClientTotal: true });
  }
  return enforcePerCodeAndClient(event, store, deps, intake);
}

/**
 * Paid-session check, same pattern as #1 studio-intake checkOrder.
 * Preview bypass only on a preview host with a cs_test_qbpreviewbypass… id.
 * Unknown or forged ids look unpaid.
 */
export async function checkOrder(event, sid, retrieveSession, options) {
  if (!SID_RE.test(String(sid || ""))) return { paid: false, pkg: null, mode: "none" };
  if (isPreviewHost(hostOf(event)) && String(sid).startsWith(BYPASS_PREFIX)) {
    return { paid: true, pkg: packageOfBypass(sid), mode: "preview-test" };
  }
  if (String(sid).startsWith(BYPASS_PREFIX)) return { paid: false, pkg: null, mode: "stripe" };
  // Payment confirmation through checkout-status / Stripe is off on this preview.
  const confirmOn = options && options.paymentConfirmEnabled === true;
  if (!confirmOn || !retrieveSession) return { paid: false, pkg: null, mode: "preview-off" };
  try {
    const s = await retrieveSession(sid);
    const pkg = s && s.metadata && typeof s.metadata.packageId === "string" ? s.metadata.packageId : null;
    const paid = s && (s.payment_status === "paid" || s.payment_status === "no_payment_required");
    return { paid: !!paid, pkg, mode: "stripe" };
  } catch {
    return { paid: false, pkg: null, mode: "stripe" };
  }
}

export async function handleAction(event, body, deps) {
  const action = typeof body.action === "string" ? body.action.trim() : "status";
  const store = deps.store;
  const now = deps.now || (() => new Date().toISOString());
  const bytesFn = deps.randomBytes || randomBytes;
  const fileReturn = deps.fileReturnEnabled ?? FILE_RETURN_ENABLED;

  if (action === "register") {
    requirePreview(event);
    await enforceRateLimit(event, store, "register", deps);
    const packageId = validatePackageId(body.packageId);
    if (!packageId) throw bad("Choose Cover Design or Studio Bundle.");
    const bookTitle = cleanTitle(body.bookTitle);
    const bookId = cleanBookId(body.bookId);
    const intakeId = typeof body.intakeId === "string" && INTAKE_RE.test(body.intakeId.trim().toUpperCase())
      ? body.intakeId.trim().toUpperCase()
      : newIntakeId(bytesFn);
    const rec = {
      intakeId,
      bookTitle,
      bookId,
      packageId,
      status: "pending",
      paid: false,
      previewTest: true,
      createdAt: now(),
      label: "TEST (preview)",
      sessionHash: sidHash(previewSessionId(packageId, intakeId)),
      files: [],
    };
    const write = await store.setJSON(orderKey(intakeId), rec, { onlyIfNew: true });
    if (!write || write.modified === false) {
      const existing = await readOrder(store, intakeId);
      if (existing) return reply(event, 200, publicStatusView(existing, fileReturn));
      return reply(event, 409, { error: "That intake code is already in use.", found: false });
    }
    void shouldSendCustomerEmail(deps.emailEnabled ?? CUSTOMER_EMAIL_ENABLED);
    void shouldPurgeExpired(deps.retentionEnabled ?? RETENTION_ENABLED);
    return reply(event, 200, publicStatusView(rec, fileReturn));
  }

  if (action === "status") {
    requireKnownHost(event);
    const raw = body.intakeId || (event.queryStringParameters || {}).intakeId || "";
    const intake = normalizeIntakeId(raw);
    if (!intake) {
      // Invalid format: unknown + per-client + reduced global, then 400.
      // No record is read. Rate limit runs first.
      await enforceUnknownLookupLimits(event, store, deps, { includeClientTotal: true });
      throw bad("Enter a valid intake code.");
    }
    // Per-code and per-client caps run before the record read.
    await enforcePerCodeAndClient(event, store, deps, intake);
    const rec = await readOrder(store, intake);
    if (!rec) {
      // Unknown well-formed code: tighter unknown cap, inside the global
      // cap, never claims reserved headroom. Miss body stays {found:false}.
      await enforceUnknownLookupLimits(event, store, deps, { includeClientTotal: false });
      return reply(event, 200, { found: false });
    }
    // Codes that exist claim only reserved global slots, so a junk flood
    // cannot 429 a real lookup, and known lookups cannot spend 1..(global-reserved).
    await enforceKnownGlobal(event, store, deps, intake);
    // Restore stays a preview-only test path: no other-device promise on the live site (Q5).
    return reply(event, 200, { ...publicStatusView(rec, fileReturn), restore: isPreviewHost(hostOf(event)) });
  }

  if (action === "restore") {
    requirePreview(event);
    await enforceRateLimit(event, store, "restore", deps);
    const intakeId = requireIntake(body.intakeId);
    const rec = await readOrder(store, intakeId);
    if (!rec || rec.paid !== true) {
      return reply(event, 200, { found: rec ? true : false, paid: false, pkg: null });
    }
    const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
    if (sid) {
      const order = await checkOrder(event, sid, deps.retrieveSession, {
        paymentConfirmEnabled: deps.paymentConfirmEnabled === true,
      });
      if (!order.paid) return reply(event, 200, { found: true, paid: false, pkg: null });
    }
    return reply(event, 200, {
      found: true,
      paid: true,
      pkg: rec.packageId,
      previewSessionId: rec.previewTest ? previewSessionId(rec.packageId, rec.intakeId) : undefined,
      bookTitle: rec.bookTitle || "",
    });
  }

  if (action === "preview-set-status") {
    requirePreview(event);
    if (deps.allowPreviewSetStatus !== true) {
      throw new HttpError(403, "That action is not available.");
    }
    await enforceRateLimit(event, store, "preview-set-status", deps);
    const intakeId = requireIntake(body.intakeId);
    const rec = await readOrder(store, intakeId);
    if (!rec || rec.previewTest !== true) throw new HttpError(404, "No preview test order for that code.");
    const to = typeof body.status === "string" ? body.status.trim() : "";
    if (!STATUSES.includes(to) || !nextStatusAllowed(rec.status, to)) {
      throw bad("That status step is not allowed.");
    }
    rec.status = to;
    rec.updatedAt = now();
    if (to === "delivered" && body.file && typeof body.file === "object") {
      const name = typeof body.file.name === "string" ? body.file.name.replace(/[^A-Za-z0-9._-]/g, "").slice(0, MAX_FILE_NAME) : "";
      const b64 = typeof body.file.base64 === "string" ? body.file.base64 : "";
      if (!name || !b64) throw bad("A delivered file needs a name and data.");
      let buf;
      try {
        buf = Buffer.from(b64, "base64");
      } catch {
        throw bad("The file data was not valid.");
      }
      if (!buf.length || buf.length > MAX_FILE_BYTES) throw new HttpError(413, "That file is too large for this preview.");
      const fileId = `f${sha256Hex(buf).slice(0, 12)}`;
      await store.set(fileKey(intakeId, fileId), buf);
      rec.files = [{ id: fileId, name, size: buf.length, sha256: sha256Hex(buf) }];
    }
    await store.setJSON(orderKey(intakeId), rec);
    return reply(event, 200, publicStatusView(rec, fileReturn));
  }

  if (action === "owner-set-status") {
    requireKnownHost(event);
    const keyOk = typeof deps.ownerKeyOk === "function" && deps.ownerKeyOk(header(event, "x-owner-key"));
    if (!keyOk) {
      await new Promise((r) => setTimeout(r, deps.ownerDelayMs ?? 400));
      throw new HttpError(401, "Unauthorized.");
    }
    const intakeId = requireIntake(body.intakeId);
    const rec = await readOrder(store, intakeId);
    if (!rec) throw new HttpError(404, "No order for that code.");
    const to = typeof body.status === "string" ? body.status.trim() : "";
    const i = STATUS_ORDER.indexOf(rec.status);
    const j = STATUS_ORDER.indexOf(to);
    if (j < 1 || j < i) throw bad("That status step is not allowed.");
    rec.status = to;
    rec.updatedAt = now();
    if (to === "delivered" && !rec.deliveredAt) rec.deliveredAt = now();
    await store.setJSON(orderKey(intakeId), rec);
    return reply(event, 200, { ...publicStatusView(rec, fileReturn), deliveredAt: rec.deliveredAt || null });
  }

  if (action === "download") {
    requirePreview(event);
    if (!fileReturn) {
      throw new HttpError(403, "File return is not on.");
    }
    const intakeId = requireIntake(body.intakeId);
    const rec = await readOrder(store, intakeId);
    if (!rec || rec.status !== "delivered" || !Array.isArray(rec.files) || !rec.files.length) {
      throw new HttpError(404, "No delivered file for that code.");
    }
    const fileId = typeof body.fileId === "string" ? body.fileId.trim() : rec.files[0].id;
    const meta = rec.files.find((f) => f.id === fileId);
    if (!meta) throw new HttpError(404, "No delivered file for that code.");
    const bytes = await store.get(fileKey(intakeId, fileId), { type: "arrayBuffer" });
    if (!bytes) throw new HttpError(404, "No delivered file for that code.");
    const buf = Buffer.from(bytes);
    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${meta.name}"`,
        "X-Content-SHA256": meta.sha256,
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
      body: buf.toString("base64"),
      isBase64Encoded: true,
    };
  }

  throw bad("Unknown action.");
}

export async function runHandler(event, deps) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(event), body: "" };
  }
  if (event.httpMethod !== "POST" && event.httpMethod !== "GET") {
    return reply(event, 405, { error: "Use POST." });
  }
  try {
    const body = event.__body || parseBody(event);
    if (!deps || !deps.store) throw new HttpError(503, "Store unavailable.");
    let res;
    try {
      res = await handleAction(event, body, deps);
    } finally {
      // Best-effort: drop only expired ratelimit/ windows. Never fails the
      // request. Never deletes order records or fixtures.
      try {
        await maybeCleanupExpiredRateLimits(deps.store, { nowMs: deps && deps.nowMs, maxDeletes: 80, maxPages: 4 });
      } catch {
        /* ignore */
      }
    }
    return {
      ...res,
      headers: { ...(res.headers || {}), ...corsHeaders(event) },
    };
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    const message = status === 500 ? "Something went wrong." : err.message;
    return reply(event, status, { error: message });
  }
}
