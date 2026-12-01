/**
 * Option A cloud save: encrypted library parts, library-key id,
 * store name from QB_CLOUD_SAVE_STORE (preview default qb-cloud-TEST-final;
 * production CONTEXT uses quillbench-cloud-save). Does not use Identity. Does not
 * touch the existing cloud-save-library function. This preview never writes to
 * the prod store quillbench-cloud-save.
 * No DELETE. Never prints or logs a library key, write token, or manuscript text.
 * Host-gated to the final-merge alias, deploy permalinks, localhost (tests), and the live host when CONTEXT is production.
 */

import { getStore, setEnvironmentContext } from "@netlify/blobs";

import {
  STORE_NAME,
  resolveStoreName,
  MAX_PART_BYTES,
  MAX_TOTAL_BYTES,
  MAX_PARTS,
  MAX_LIBRARY_IDS,
  RATE_LIMIT_WRITES_PER_MIN,
  requireStoreName,
  libraryId,
  manifestKey,
  manifestKeyLegacy,
  partKey,
  partKeyForVersion,
  partKeyForWrite,
  currentPartVersion,
  nextPartVersion,
  cleanupKey,
  pendingWritesKey,
  pendingGcKey,
  normalizeWriteId,
  ALIAS_ORIGIN,
  ID_RE,
  signGcTrigger,
  verifyGcTrigger,
  gcTriggerPayload,
  gcNonceKey,
  gcJobKey,
  newGcJobId,
  GC_TRIGGER_PATH,
  GC_BACKGROUND_PATH,
  GC_NONCE_TTL_SEC,
  maySweepLibraryId,
  hashPartBytes,
  isManuscriptPartKey,
  normalizeListedKey,
  namedPartEntries,
  writeSecretKey,
  writeSecretKeyLegacy,
  revKey,
  idIndexKey,
  rateLimitKey,
  rateSlotKey,
  requestHost,
  requestOrigin,
  isAllowedHost,
  isAllowedPreviewContext,
  corsHeaders,
  writeToken,
  hashToken,
  hashesEqual,
  minuteBucket,
  idsFromList,
  INCOMPLETE_MESSAGE,
} from "./lib/cloud-save-key-helpers.mjs";

function json(statusCode, body, origin, { includeStore = false, event } = {}) {
  // Only resolve the store when the body will name it. A fail-closed
  // resolveStoreName throw must not turn a 403 into a 500.
  const payload = includeStore ? { store: resolveStoreName(event), ...body } : { ...body };
  return {
    statusCode,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(payload),
  };
}

function isBlobStore(value) {
  return Boolean(value && (typeof value.get === "function" || typeof value.set === "function"));
}

function openStore(event) {
  requireStoreName(event);
  // connectLambda does not set uncachedEdgeURL, which strong reads need.
  // event.blobs includes url_uncached; never log this payload (it has a token).
  const data = JSON.parse(Buffer.from(event.blobs, "base64").toString("utf8"));
  const headers = event.headers || {};
  setEnvironmentContext({
    deployID: headers["x-nf-deploy-id"] || headers["X-Nf-Deploy-Id"],
    edgeURL: data.url,
    uncachedEdgeURL: data.url_uncached || data.uncachedURL || data.uncached_url,
    siteID: headers["x-nf-site-id"] || headers["X-Nf-Site-Id"],
    token: data.token,
  });
  return getStore(resolveStoreName(event));
}

function asUtf8(raw) {
  if (raw == null) return null;
  if (typeof raw === "string") return raw;
  if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) return Buffer.from(raw).toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  return null;
}

const STRONG = { consistency: "strong" };

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value) && !Buffer.isBuffer(value) && !(value instanceof ArrayBuffer);
}

function isStrongConsistencyError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return /strong consistency|uncachedEdgeURL|uncached edge/i.test(msg);
}

function decodeJSON(raw) {
  // Some bindings already parse JSON. Treat a plain object as the document
  // instead of dropping it (that used to look like "no counter", which reset
  // the window and could fail open).
  if (isPlainObject(raw)) return raw;
  const text = asUtf8(raw);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function getRawStrong(store, key, type = "arrayBuffer") {
  return store.get(key, { type, ...STRONG });
}

async function getJSONWithEtag(store, key) {
  if (typeof store.getWithMetadata === "function") {
    try {
      const row = await store.getWithMetadata(key, { type: "arrayBuffer", ...STRONG });
      if (!row || row.data == null) return { data: null, etag: null };
      let data = decodeJSON(row.data);
      if (data == null && row.data != null) {
        data = decodeJSON(asUtf8(row.data));
      }
      return { data, etag: row.etag || null };
    } catch (err) {
      // A failed strong read must not fall through to a weak/empty read.
      if (isStrongConsistencyError(err)) throw err;
    }
  }
  try {
    const data = decodeJSON(await getRawStrong(store, key));
    return { data, etag: null };
  } catch (err) {
    if (isStrongConsistencyError(err)) throw err;
    return { data: null, etag: null };
  }
}

async function getJSON(store, key) {
  const { data } = await getJSONWithEtag(store, key);
  if (data) return data;
  try {
    const raw = await store.get(key, { type: "json", ...STRONG });
    if (raw && typeof raw === "object" && !ArrayBuffer.isView(raw) && !Buffer.isBuffer(raw)) return raw;
    if (typeof raw === "string") return JSON.parse(raw);
  } catch {
    // fall through
  }
  return null;
}

async function putJSON(store, key, data, conditions = {}) {
  const buf = Buffer.from(JSON.stringify(data), "utf8");
  const result = await store.set(key, buf, conditions);
  if (result && result.modified === false) return { ok: false, conflict: true };
  const conditional = Boolean(conditions.onlyIfNew || conditions.onlyIfMatch);
  // A conditional write that does not confirm modification is a conflict,
  // not a success. Unconditional writes may still return undefined.
  if (conditional && (!result || result.modified !== true)) {
    return { ok: false, conflict: true };
  }
  return { ok: true, etag: result?.etag };
}

export const CONFLICT_MESSAGE =
  "The cloud copy has changed. Keep this device's copy, or load the cloud copy.";

function normalizeRev(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function expectedRevFrom(body) {
  if (!body || body.rev === undefined || body.rev === null || body.rev === "") return null;
  const n = Number(body.rev);
  if (!Number.isInteger(n) || n < 0) return null;
  return n;
}

async function anyPartMissing(store, id, parts, version = 1) {
  const n = Number(parts);
  if (!Number.isInteger(n) || n < 1) return true;
  for (let i = 0; i < n; i++) {
    const data = await store.get(partKeyForVersion(id, version, i), { type: "arrayBuffer", ...STRONG });
    if (!data) return true;
  }
  return false;
}

async function anyNamedPartMissing(store, entries) {
  if (!Array.isArray(entries) || entries.length < 1) return true;
  for (const row of entries) {
    if (!row || typeof row.key !== "string") return true;
    const data = await store.get(row.key, { type: "arrayBuffer", ...STRONG });
    if (!data) return true;
  }
  return false;
}

/**
 * Re-read each named part and confirm length and SHA-256. Used at swap
 * time so a winning manifest cannot point at another write's bytes.
 * Returns the verified list, or { error, status }.
 */
async function verifyNamedParts(store, id, writeId, parts, totalBytes, partList) {
  const w = normalizeWriteId(writeId);
  if (!w) return { error: "A write id is required.", status: 400 };
  if (!Array.isArray(partList) || partList.length !== parts) {
    return { error: "Every part of the new copy must be named.", status: 400 };
  }
  const verified = [];
  let sum = 0;
  for (let i = 0; i < parts; i++) {
    const claimed = partList[i];
    const expectedKey = partKeyForWrite(id, w, i);
    if (!expectedKey) return { error: "Part keys for this update are not valid.", status: 400 };
    if (
      !claimed ||
      typeof claimed.key !== "string" ||
      claimed.key !== expectedKey ||
      Number(claimed.i) !== i
    ) {
      return { error: "Part keys for this update are not valid.", status: 400 };
    }
    if (!isManuscriptPartKey(id, expectedKey)) {
      return { error: "Part keys for this update are not valid.", status: 400 };
    }
    const data = await store.get(expectedKey, { type: "arrayBuffer", ...STRONG });
    if (!data) {
      return {
        error: "Every part of the new copy must be stored before the manifest can be saved.",
        status: 400,
      };
    }
    const buf = Buffer.from(data);
    const hash = hashPartBytes(buf);
    const claimedHash = typeof claimed.hash === "string" ? claimed.hash.trim().toLowerCase() : "";
    const claimedBytes = Number(claimed.bytes);
    if (buf.byteLength !== claimedBytes || hash !== claimedHash || !/^[0-9a-f]{64}$/.test(claimedHash)) {
      return { error: "The stored parts do not match this update.", status: 400 };
    }
    sum += buf.byteLength;
    verified.push({ i, key: expectedKey, bytes: buf.byteLength, hash });
  }
  if (sum !== Number(totalBytes)) {
    return { error: "The stored parts do not match this update.", status: 400 };
  }
  return { verified };
}

function liveAndPreviousKeys(id, state) {
  const keep = new Set();
  for (const row of namedPartEntries(id, state)) keep.add(row.key);
  if (state && Array.isArray(state.previousPartList)) {
    for (const row of namedPartEntries(id, { partList: state.previousPartList })) keep.add(row.key);
  }
  return keep;
}

/**
 * After a confirmed swap, keep the current complete copy and the previous
 * complete copy. Remove other manuscript parts of this same library that
 * no current or previous manifest names. Never touches another library,
 * and never deletes write secrets, rate slots, rev, journal, or head.
 */
async function recordWriteId(store, id, writeId) {
  const w = normalizeWriteId(writeId);
  if (!w) return;
  try {
    const doc = (await getJSON(store, pendingWritesKey(id))) || { writeIds: [] };
    const writeIds = Array.isArray(doc.writeIds) ? doc.writeIds.slice() : [];
    if (writeIds.includes(w)) return;
    writeIds.push(w);
    // Bound the journal so a noisy client cannot grow it without limit.
    const trimmed = writeIds.length > 40 ? writeIds.slice(-40) : writeIds;
    await putJSON(store, pendingWritesKey(id), { writeIds: trimmed, updatedAt: new Date().toISOString() });
  } catch {
    // Journal is a helper for cleanup. A missed record must not fail the write.
  }
}

async function listAllLibraryKeys(store, id) {
  const keys = new Set();
  if (typeof store.list !== "function") return keys;
  const prefixes = [`keylib/${id}/`, `keylib/${id}`];
  for (const prefix of prefixes) {
    try {
      const listed = await store.list({ prefix });
      if (listed && typeof listed[Symbol.asyncIterator] === "function") {
        for await (const page of listed) {
          const blobs = page?.blobs || page?.keys || page || [];
          for (const b of blobs) {
            const raw = typeof b === "string" ? b : b?.key;
            const key = normalizeListedKey(id, raw);
            if (key) keys.add(key);
          }
        }
        continue;
      }
      const blobs = listed?.blobs || listed?.keys || listed || [];
      for (const b of blobs) {
        const raw = typeof b === "string" ? b : b?.key;
        const key = normalizeListedKey(id, raw);
        if (key) keys.add(key);
      }
      // Follow a cursor if the client surfaced one and did not already collect pages.
      let cursor = listed?.next_cursor || listed?.nextCursor;
      let steps = 0;
      while (cursor && steps < 16 && typeof store.list === "function") {
        steps += 1;
        const page = await store.list({ prefix, cursor });
        const more = page?.blobs || page?.keys || page || [];
        for (const b of more) {
          const raw = typeof b === "string" ? b : b?.key;
          const key = normalizeListedKey(id, raw);
          if (key) keys.add(key);
        }
        const next = page?.next_cursor || page?.nextCursor;
        if (!next || next === cursor) break;
        cursor = next;
      }
    } catch {
      // Fall through to the next prefix or to journal-based cleanup.
    }
  }
  // Prefer official pagination when the SDK supports it.
  try {
    if (typeof store.list === "function") {
      const iter = store.list({ prefix: `keylib/${id}/`, paginate: true });
      if (iter && typeof iter[Symbol.asyncIterator] === "function") {
        for await (const page of iter) {
          const blobs = page?.blobs || page?.keys || [];
          for (const b of blobs) {
            const raw = typeof b === "string" ? b : b?.key;
            const key = normalizeListedKey(id, raw);
            if (key) keys.add(key);
          }
        }
      }
    }
  } catch {
    // already collected whatever we could
  }
  return keys;
}

/** Test-only: run after GC takes its snapshot and before any delete. */
let gcAfterSnapshotHook = null;

export function setGcAfterSnapshotHook(fn) {
  gcAfterSnapshotHook = typeof fn === "function" ? fn : null;
}

const DEFAULT_GC_RESPONSE_BUDGET_MS = 2500;
const DEFAULT_GC_BACKGROUND_BUDGET_MS = 8000;
let gcBudgetMs = null;
let gcDelayHook = null;
const pendingGcJobs = [];
const pendingGcTriggers = [];
const pendingGcWorkerTickets = [];
let inRequestGcFallback = false;

export function setInRequestGcFallback(on) {
  inRequestGcFallback = Boolean(on);
}

export function setGcBudgetMs(ms) {
  gcBudgetMs = ms == null || Number.isNaN(Number(ms)) ? null : Number(ms);
}

export function setGcDelayHook(fn) {
  gcDelayHook = typeof fn === "function" ? fn : null;
}

export function dropScheduledWork() {
  pendingGcJobs.splice(0, pendingGcJobs.length);
  pendingGcTriggers.splice(0, pendingGcTriggers.length);
  pendingGcWorkerTickets.splice(0, pendingGcWorkerTickets.length);
}

export async function flushScheduledWork() {
  pendingGcTriggers.splice(0, pendingGcTriggers.length);
  pendingGcWorkerTickets.splice(0, pendingGcWorkerTickets.length);
  while (pendingGcJobs.length) {
    const job = pendingGcJobs.shift();
    try {
      await job();
    } catch {
      // GC is best-effort. A later save can resume.
    }
  }
}

function scheduleGcAfterResponse(store, id, keepEntries, extraRetired) {
  pendingGcJobs.push(async () => {
    await runGcNow(store, id, keepEntries, extraRetired, effectiveBudget(DEFAULT_GC_BACKGROUND_BUDGET_MS));
  });
}

function queuePostConfirmWork(store, id, { keep, knownRetired, current, partVersion, nextRev }) {
  pendingGcJobs.push(async () => {
    if (current && current.found) {
      try {
        await markVersionForCleanup(store, id, current.partVersion || 1, partVersion, nextRev);
      } catch {
        // journal is best-effort
      }
    }
    try {
      await markPendingGc(store, id, true);
    } catch {
      // still run GC
    }
    await runGcNow(store, id, keep, knownRetired, effectiveBudget(DEFAULT_GC_BACKGROUND_BUDGET_MS));
  });
  pendingGcTriggers.push({ id });
}

function fireBackgroundGc(payload, { directWorker = false } = {}) {
  try {
    const body = gcTriggerPayload(payload);
    const sig = signGcTrigger(body);
    const url = ALIAS_ORIGIN + (directWorker ? GC_BACKGROUND_PATH : GC_TRIGGER_PATH);
    const run = fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-QB-Gc-Signature": sig,
        Origin: ALIAS_ORIGIN,
      },
      body: JSON.stringify(body),
    }).then(async (res) => {
      try {
        await res.arrayBuffer();
      } catch {
        // ignore
      }
    }).catch(() => {});
    return run;
  } catch {
    return Promise.resolve();
  }
}

function logGcRejected(reason) {
  // Never log the signature, signing key, nonce, write token, or library id.
  console.warn(`gc-trigger-rejected reason=${String(reason || "unknown")}`);
}

async function consumeGcNonce(store, nonce, exp) {
  const key = gcNonceKey(nonce);
  const windowEnd = Number(exp);
  const expireAt = (Number.isFinite(windowEnd) ? windowEnd : Date.now() + 120000) + 60000;
  const ttlSec = Math.max(GC_NONCE_TTL_SEC, Math.ceil((expireAt - Date.now()) / 1000));
  const data = { used: true, exp: expireAt };
  const tryWrite = async (conditions) => {
    const result = await putJSON(store, key, data, conditions);
    return Boolean(result && result.ok);
  };
  try {
    return await tryWrite({ onlyIfNew: true, expirationTtl: ttlSec });
  } catch {
    // Older Blobs runtimes may reject expirationTtl. Retry without it so
    // the nonce is still single-use for at least the signature window.
    try {
      return await tryWrite({ onlyIfNew: true });
    } catch {
      return false;
    }
  }
}

async function writeGcJobTicket(store, id) {
  const jobId = newGcJobId();
  const expireAt = Date.now() + GC_NONCE_TTL_SEC * 1000;
  const data = { id, exp: expireAt };
  const tryWrite = async (conditions) => {
    const result = await putJSON(store, gcJobKey(jobId), data, conditions);
    return Boolean(result && result.ok);
  };
  try {
    if (await tryWrite({ onlyIfNew: true, expirationTtl: GC_NONCE_TTL_SEC })) return jobId;
  } catch {
    try {
      if (await tryWrite({ onlyIfNew: true })) return jobId;
    } catch {
      return null;
    }
  }
  return null;
}

function fireGcWorker(jobId) {
  return kickGcWorker(jobId).catch(() => {});
}

/** Wait only for the platform 202 that accepts the background worker. Never wait for GC. */
async function kickGcWorker(jobId) {
  const body = { job: jobId };
  const url = ALIAS_ORIGIN + GC_BACKGROUND_PATH;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ALIAS_ORIGIN,
    },
    body: JSON.stringify(body),
  });
  try {
    await res.arrayBuffer();
  } catch {
    // ignore body
  }
  return res.status;
}

function effectiveBudget(fallback) {
  if (gcBudgetMs != null && Number.isFinite(gcBudgetMs) && gcBudgetMs >= 0) return gcBudgetMs;
  return fallback;
}

function budgetExceeded(started, budgetMs) {
  return Date.now() - started >= budgetMs;
}

async function markPendingGc(store, id, pending) {
  try {
    await putJSON(store, pendingGcKey(id), {
      pending: Boolean(pending),
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // Journal is best-effort. The next save still re-runs GC from the live manifest.
  }
}

async function hasPendingGc(store, id) {
  try {
    const doc = await getJSON(store, pendingGcKey(id));
    return Boolean(doc && doc.pending);
  } catch {
    return false;
  }
}

async function runGcNow(store, id, keepEntries, extraRetired, budgetMs) {
  const live = await loadManifestState(store, id);
  const keep = [...(keepEntries || [])];
  const extra = [...(extraRetired || [])];
  if (live && live.found) {
    for (const row of namedPartEntries(id, live)) keep.push(row);
    if (Array.isArray(live.previousPartList)) {
      for (const row of live.previousPartList) if (row) keep.push(row);
    }
  }
  const result = await gcRetiredParts(store, id, keep, extra, budgetMs);
  const done = result && !result.deferred && !result.failed;
  await markPendingGc(store, id, !done);
  return result;
}

async function runJobs(jobs) {
  for (const job of jobs) {
    try {
      await job();
    } catch {
      // best-effort
    }
  }
}


function writeIdFromPartKey(key) {
  const m = String(key || "").match(/\/w([0-9a-f]{32})\/part-00[0-6]$/);
  return m ? m[1] : null;
}

function addKeepWrites(keep) {
  const keepWrites = new Set();
  for (const key of keep) {
    const w = writeIdFromPartKey(key);
    if (w) keepWrites.add(w);
  }
  return keepWrites;
}

function isKnownAtSnapshot(id, key, snapshot) {
  const k = normalizeListedKey(id, key);
  if (snapshot.listed.has(k)) return true;
  if (snapshot.retired.has(k)) return true;
  const w = writeIdFromPartKey(k);
  if (w && snapshot.writeIds.has(w)) return true;
  return false;
}

async function refreshKeepFromLiveManifest(store, id, keep) {
  try {
    const live = await loadManifestState(store, id);
    if (!live || !live.found) return false;
    for (const key of liveAndPreviousKeys(id, live)) keep.add(key);
    return true;
  } catch {
    return false;
  }
}

async function deleteIfRetired(store, id, key, keep, stats, snapshot) {
  const k = normalizeListedKey(id, key);
  if (!isManuscriptPartKey(id, k)) return false;
  if (keep.has(k)) return false;
  // Re-read the live manifest before deleting. Never delete a part
  // the current or previous manifest references.
  const liveOk = await refreshKeepFromLiveManifest(store, id, keep);
  if (!liveOk) return false;
  if (keep.has(k)) return false;
  // Skip parts that appeared after this GC snapshot.
  if (snapshot && !isKnownAtSnapshot(id, k, snapshot)) return false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await store.delete(k);
      return true;
    } catch {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
  if (stats) stats.failed += 1;
  return false;
}

async function gcRetiredParts(store, id, keepEntries, extraRetired = [], budgetMs = DEFAULT_GC_BACKGROUND_BUDGET_MS) {
  const started = Date.now();
  const budget = Number.isFinite(budgetMs) && budgetMs >= 0 ? budgetMs : DEFAULT_GC_BACKGROUND_BUDGET_MS;
  if (gcDelayHook) {
    const hook = gcDelayHook;
    try {
      await hook();
    } catch {
      // A test delay hook failure must not fail GC.
    }
  }
  const keep = new Set();
  for (const row of keepEntries || []) {
    if (row && typeof row.key === "string" && isManuscriptPartKey(id, row.key)) keep.add(row.key);
  }
  if (keep.size === 0) return { removed: 0, skipped: "empty-keep", listed: 0, kept: 0, failed: 0 };
  if (typeof store.delete !== "function") {
    return { removed: 0, skipped: "no-delete", listed: 0, kept: keep.size, failed: 0 };
  }
  if (budgetExceeded(started, budget)) {
    return { removed: 0, deferred: true, listed: 0, kept: keep.size, failed: 0 };
  }

  const retired = new Set();
  for (const key of extraRetired || []) {
    const k = normalizeListedKey(id, key);
    if (isManuscriptPartKey(id, k)) retired.add(k);
  }

  const snapshotWriteIds = new Set();
  try {
    const doc = (await getJSON(store, pendingWritesKey(id))) || { writeIds: [] };
    for (const w of Array.isArray(doc.writeIds) ? doc.writeIds : []) {
      const nw = normalizeWriteId(w);
      if (nw) snapshotWriteIds.add(nw);
    }
  } catch {
    // Journal snapshot is best-effort. List and extraRetired still apply.
  }

  const listedAtSnapshot = await listAllLibraryKeys(store, id);
  const snapshot = {
    listed: listedAtSnapshot,
    retired,
    writeIds: snapshotWriteIds,
  };

  if (gcAfterSnapshotHook) {
    const hook = gcAfterSnapshotHook;
    try {
      await hook({ id, snapshot });
    } catch {
      // A test hook failure must not fail the swap. Cleanup can retry later.
    }
  }

  let removed = 0;
  const stats = { failed: 0 };
  let deferred = false;
  // 1. Explicit keys we already know are retired (previous previous, journaled writes).
  for (const key of extraRetired || []) {
    if (budgetExceeded(started, budget)) {
      deferred = true;
      break;
    }
    if (await deleteIfRetired(store, id, key, keep, stats, snapshot)) removed += 1;
  }
  // 2. Journaled write ids known at snapshot: delete every part of a write
  // that is not current or previous. Writes that appeared after the snapshot
  // are left in the journal.
  try {
    const doc = (await getJSON(store, pendingWritesKey(id))) || { writeIds: [] };
    const liveIds = Array.isArray(doc.writeIds) ? doc.writeIds : [];
    const remaining = [];
    const seen = new Set();
    await refreshKeepFromLiveManifest(store, id, keep);
    const keepWrites = addKeepWrites(keep);
    for (const w of snapshotWriteIds) {
      if (budgetExceeded(started, budget)) {
        deferred = true;
        remaining.push(w);
        seen.add(w);
        continue;
      }
      if (keepWrites.has(w)) {
        remaining.push(w);
        seen.add(w);
        continue;
      }
      let deletedThis = false;
      for (let i = 0; i < MAX_PARTS; i++) {
        if (budgetExceeded(started, budget)) {
          deferred = true;
          break;
        }
        const key = partKeyForWrite(id, w, i);
        if (key && (await deleteIfRetired(store, id, key, keep, stats, snapshot))) {
          removed += 1;
          deletedThis = true;
        }
      }
      if (!deletedThis) {
        remaining.push(w);
        seen.add(w);
      }
    }
    for (const w of liveIds) {
      const nw = normalizeWriteId(w);
      if (!nw || seen.has(nw)) continue;
      remaining.push(nw);
      seen.add(nw);
    }
    await putJSON(store, pendingWritesKey(id), { writeIds: remaining, updatedAt: new Date().toISOString() });
  } catch {
    // Journal cleanup is best-effort.
  }
  // 3. List whatever the store will show and delete unnamed manuscript parts
  // that were already present at snapshot time.
  const listed = await listAllLibraryKeys(store, id);
  let listedMs = 0;
  for (const key of listed) {
    if (isManuscriptPartKey(id, key)) listedMs += 1;
    if (deferred || budgetExceeded(started, budget)) {
      deferred = true;
      continue;
    }
    if (await deleteIfRetired(store, id, key, keep, stats, snapshot)) removed += 1;
  }
  return { removed, listed: listedMs, kept: keep.size, failed: stats.failed, deferred };
}

async function loadManifestState(store, id) {
  const revDoc = await getJSON(store, revKey(id));
  const manifest =
    (await getJSON(store, manifestKey(id))) || (await getJSON(store, manifestKeyLegacy(id)));
  const doc = revDoc || manifest;
  if (doc) {
    const rev = normalizeRev(revDoc?.rev) || normalizeRev(manifest?.rev) || 1;
    const parts = revDoc?.parts ?? manifest?.parts;
    const totalBytes = revDoc?.totalBytes ?? manifest?.totalBytes;
    const updatedAt = revDoc?.updatedAt ?? manifest?.updatedAt;
    const partVersion = currentPartVersion(doc);
    const writeId = normalizeWriteId(revDoc?.writeId || manifest?.writeId);
    const partList = namedPartEntries(id, doc);
    const previousPartList = Array.isArray(doc.previousPartList)
      ? namedPartEntries(id, { partList: doc.previousPartList })
      : [];
    const missing = partList.length
      ? await anyNamedPartMissing(store, partList)
      : await anyPartMissing(store, id, parts, partVersion);
    if (missing) {
      // A complete marker without every part it names is hollow.
      // In-progress parts of a later write are ignored here so a reader
      // cannot mix writes or treat a finished copy as missing.
      return {
        found: false,
        incomplete: true,
        inferredFromParts: false,
        parts,
        totalBytes,
        updatedAt,
        rev,
        partVersion,
        writeId,
        partList,
        previousPartList,
      };
    }
    return {
      found: true,
      incomplete: false,
      inferredFromParts: false,
      parts,
      totalBytes,
      updatedAt,
      rev,
      partVersion,
      writeId,
      partList,
      previousPartList,
    };
  }
  const first = await store.get(partKey(id, 0), { type: "arrayBuffer", ...STRONG });
  if (!first) return { found: false, incomplete: false, rev: 0, partVersion: 1, partList: [], previousPartList: [] };
  // Parts exist but the complete marker (rev / manifest) has not been written
  // yet, so this is an in-progress first save, not a finished library.
  return { found: false, incomplete: true, inferredFromParts: true, rev: 0, partVersion: 1, partList: [], previousPartList: [] };
}

async function markVersionForCleanup(store, id, retiredVersion, supersededBy, afterRev) {
  if (!Number.isInteger(retiredVersion) || retiredVersion < 1) return;
  if (retiredVersion >= supersededBy) return;
  let journal = (await getJSON(store, cleanupKey(id))) || { versions: [] };
  const versions = Array.isArray(journal.versions) ? journal.versions.slice() : [];
  if (versions.some((row) => Number(row?.partVersion) === retiredVersion)) return;
  versions.push({
    partVersion: retiredVersion,
    supersededBy,
    afterRev,
    retiredAt: new Date().toISOString(),
  });
  try {
    await putJSON(store, cleanupKey(id), { versions });
  } catch {
    // Cleanup is deferred. Never delete parts if the journal cannot be written.
  }
}

async function staleConflict(store, id, body, origin) {
  const current = await loadManifestState(store, id);
  if (!current.found) return { current, response: null };
  const expected = expectedRevFrom(body);
  if (expected === current.rev) return { current, response: null };
  return {
    current,
    response: json(409, { error: CONFLICT_MESSAGE, rev: current.rev }, origin),
  };
}

async function writeRevDoc(store, id, data) {
  await putJSON(store, revKey(id), data);
  try {
    await putJSON(store, manifestKey(id), data);
  } catch {
    // Head keys may not persist on this store; part-997 is the source of truth.
  }
}

/**
 * Swap the complete marker only if the rev document is still the one we
 * just read (onlyIfMatch / onlyIfNew). The loser gets a 409 conflict and
 * the winner's named parts stay the live copy.
 */
async function writeRevDocConditional(store, id, data, etag, exists) {
  let conditions;
  if (exists) {
    if (!etag) return { ok: false, conflict: true, reason: "missing-etag" };
    conditions = { onlyIfMatch: etag };
  } else {
    conditions = { onlyIfNew: true };
  }
  const result = await putJSON(store, revKey(id), data, conditions);
  if (!result.ok) return { ok: false, conflict: true, reason: "cas" };
  try {
    await putJSON(store, manifestKey(id), data);
  } catch {
    // Head keys may not persist; the won rev document is the source of truth.
  }
  return { ok: true, etag: result.etag };
}

/**
 * Strong-read the rev document and its etag together. A stale miss is
 * confirmed by a second strong read. Never returns exists=false after
 * seeing the document, and never drops a present etag.
 */
async function readRevForCas(store, id) {
  if (typeof store.getWithMetadata !== "function") {
    return { ok: false, reason: "no-metadata" };
  }
  const key = revKey(id);
  const readOnce = async () => {
    const row = await store.getWithMetadata(key, { type: "arrayBuffer", ...STRONG });
    if (!row || row.data == null) return { exists: false, data: null, etag: null };
    let data = decodeJSON(row.data);
    if (data == null) data = decodeJSON(asUtf8(row.data));
    return { exists: true, data, etag: row.etag || null };
  };
  const first = await readOnce();
  if (!first.exists) {
    const second = await readOnce();
    if (!second.exists) return { ok: true, exists: false, data: null, etag: null };
    if (!second.data || !second.etag) return { ok: false, reason: "unreadable" };
    return { ok: true, exists: true, data: second.data, etag: second.etag };
  }
  if (!first.data || !first.etag) return { ok: false, reason: "unreadable" };
  return { ok: true, exists: true, data: first.data, etag: first.etag };
}

function sameRevWrite(live, doc) {
  if (!live || !doc) return false;
  if (normalizeRev(live.rev) !== normalizeRev(doc.rev)) return false;
  const want = normalizeWriteId(doc.writeId);
  const got = normalizeWriteId(live.writeId);
  if (want || got) return want === got;
  return JSON.stringify(live.partList || []) === JSON.stringify(doc.partList || []);
}

/**
 * After a CAS reports success, strong-read the live rev document and
 * accept the write only if it is still this writer's document. A lying
 * or lost CAS must not return 200. A stale read of the previous rev
 * means the new document is not yet visible, not that the write is lost.
 * Only a confirmed different writeId at this rev (or later) is a conflict.
 *
 * Backoff is bounded (about 1.8 s of waits) so a delayed confirm stays
 * well under the function timeout and does not bring save p95 back
 * to the old leftover-GC times.
 */
const CONFIRM_BACKOFF_MS = [40, 80, 160, 320, 500, 700];
let confirmReadHook = null;

export function setConfirmReadHook(fn) {
  confirmReadHook = typeof fn === "function" ? fn : null;
}

async function confirmOwnRevDoc(store, id, doc) {
  for (let attempt = 0; attempt <= CONFIRM_BACKOFF_MS.length; attempt++) {
    try {
      const read = confirmReadHook
        ? await confirmReadHook(store, id, doc, attempt)
        : await readRevForCas(store, id);
      if (read && read.ok && read.exists && sameRevWrite(read.data, doc)) return { ok: true };
      const liveRev = normalizeRev(read && read.exists ? read.data?.rev : 0);
      const wantRev = normalizeRev(doc.rev);
      const liveWid = normalizeWriteId(read && read.exists ? read.data?.writeId : null);
      const wantWid = normalizeWriteId(doc.writeId);
      if (liveWid && wantWid && liveWid !== wantWid && liveRev >= wantRev) {
        return { ok: false, reason: "other-writer" };
      }
    } catch {
      // Retry a transient strong-read error. A miss or previous-rev
      // read is not a conflict until another writeId is live.
    }
    if (attempt < CONFIRM_BACKOFF_MS.length) {
      await new Promise((r) => setTimeout(r, CONFIRM_BACKOFF_MS[attempt]));
    }
  }
  return { ok: false, reason: "unconfirmed" };
}

function manifestSavedBody(doc, previousPartList, rateWindow) {
  return {
    parts: doc.parts,
    totalBytes: doc.totalBytes,
    rev: doc.rev,
    partVersion: doc.partVersion,
    writeId: doc.writeId || undefined,
    partList: doc.partList,
    previousParts: previousPartList.length,
    gcPending: true,
    message: "Manifest saved.",
    rateWindow,
  };
}


function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  return JSON.parse(raw);
}

/**
 * Per-id, per-UTC-minute cap, fail closed.
 *
 * Why the r3 single counter could fail open: a stale strong read of count
 * 29 (or a missing etag) could CAS the same window back to count 30 and
 * allow a 31st write. A missed strong read was also treated as count 0,
 * and onlyIfNew could succeed against a cached miss. The r3 40x200 burst
 * at 7:15:51 PM CT Nov 11, 2026 also sat on a UTC minute boundary
 * (01:15:51 UTC), so two windows could each allow 30.
 *
 * r4 claims one of 30 durable slots (part-900..part-929) with onlyIfNew or
 * onlyIfMatch. If a slot cannot be read strongly, is unreadable, or no
 * slot can be claimed after a short bounded retry, the write is refused.
 */
async function readRateSlot(store, key) {
  try {
    return await getJSONWithEtag(store, key);
  } catch {
    return { error: true, data: null, etag: null };
  }
}

async function enforceRateLimit(store, id) {
  const minute = minuteBucket();
  const deny = { allowed: false, minute };
  const allow = { allowed: true, minute };
  let slots;
  try {
    slots = await Promise.all(
      Array.from({ length: RATE_LIMIT_WRITES_PER_MIN }, (_, i) => {
        const n = i + 1;
        const key = rateSlotKey(id, n);
        return readRateSlot(store, key).then((row) => ({ n, key, ...row }));
      }),
    );
  } catch {
    return deny;
  }
  if (slots.some((s) => s.error)) return deny;
  if (slots.some((s) => s.etag && !s.data)) return deny;
  const used = slots.filter((s) => s.data && String(s.data.minute) === String(minute));
  if (used.length >= RATE_LIMIT_WRITES_PER_MIN) return deny;

  const candidates = slots.filter((s) => !(s.data && String(s.data.minute) === String(minute)));
  const retries = 4;
  for (let attempt = 0; attempt < retries; attempt++) {
    for (const s of candidates) {
      // Re-read this slot before a later retry so we do not use a stale etag.
      let row = s;
      if (attempt > 0) {
        row = { n: s.n, key: s.key, ...(await readRateSlot(store, s.key)) };
        if (row.error || (row.etag && !row.data)) return deny;
        if (row.data && String(row.data.minute) === String(minute)) continue;
      }
      const conditions = row.etag ? { onlyIfMatch: row.etag } : { onlyIfNew: true };
      const next = { minute, n: row.n, updatedAt: new Date().toISOString() };
      let result;
      try {
        result = await putJSON(store, row.key, next, conditions);
      } catch {
        return deny;
      }
      if (!result.ok) continue;
      const check = await readRateSlot(store, row.key);
      if (check.error) return deny;
      if (check.data && String(check.data.minute) === String(minute) && Number(check.data.n) === row.n) {
        return allow;
      }
      return deny;
    }
    // Lost every CAS on this pass; re-count before retrying.
    const again = await Promise.all(slots.map((s) => readRateSlot(store, s.key).then((row) => ({ n: s.n, key: s.key, ...row }))));
    if (again.some((s) => s.error) || again.some((s) => s.etag && !s.data)) return deny;
    if (again.filter((s) => s.data && String(s.data.minute) === String(minute)).length >= RATE_LIMIT_WRITES_PER_MIN) {
      return deny;
    }
  }
  return deny;
}

async function existingIds(store) {
  const ids = new Set();
  try {
    const index = await getJSON(store, idIndexKey());
    for (const id of index?.ids || []) {
      if (typeof id === "string") ids.add(id);
    }
  } catch {
    // ignore
  }
  if (typeof store.list === "function") {
    try {
      const listed = await store.list({ prefix: "keylib/" });
      const blobs = listed?.blobs || listed?.keys || listed || [];
      for (const id of idsFromList(blobs)) ids.add(id);
    } catch {
      // ignore; index is the fallback
    }
  }
  return ids;
}

async function rememberId(store, id) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, etag } = await getJSONWithEtag(store, idIndexKey());
    const ids = Array.isArray(data?.ids) ? data.ids.filter((x) => typeof x === "string") : [];
    if (ids.includes(id)) return;
    const next = { ids: [...ids, id], updatedAt: new Date().toISOString() };
    const conditions = etag ? { onlyIfMatch: etag } : { onlyIfNew: true };
    try {
      const result = await putJSON(store, idIndexKey(), next, conditions);
      if (result.ok) return;
    } catch {
      return;
    }
  }
}

/**
 * New libraries: first write must send a write token; its hash is stored.
 * Later writes need that token.
 * Legacy libraries (a manifest already exists, no write secret) are read-only.
 * First-write-wins on a legacy id is not allowed.
 */
async function readWriteSecret(store, id) {
  return (
    (await getJSON(store, writeSecretKey(id))) || (await getJSON(store, writeSecretKeyLegacy(id)))
  );
}

export const TOKEN_RACE_MESSAGE = "This cloud copy was already saved from another device.";

async function requireWriteAccess(store, id, event) {
  let secret = null;
  let manifest = null;
  try {
    secret = await readWriteSecret(store, id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 502, error: `Cloud save GET failed: ${message}` };
  }
  try {
    manifest = (await getJSON(store, manifestKey(id))) || (await getJSON(store, manifestKeyLegacy(id)));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 502, error: `Cloud save GET failed: ${message}` };
  }
  const token = writeToken(event);

  if (secret && secret.hash) {
    if (!token || !hashesEqual(hashToken(token), secret.hash)) {
      return { ok: false, status: 403, error: "A write token is required to update this cloud copy." };
    }
    return { ok: true, firstWrite: false };
  }

  const hasParts = Boolean(await store.get(partKey(id, 0), { type: "arrayBuffer", ...STRONG }));
  // Legacy = readable content and no write secret. Do not treat a rate-limit
  // or secret key visible only via list() as a legacy library: if a secret
  // already exists, onlyIfNew returns 409 instead of locking the owner out.
  if (manifest || hasParts) {
    return {
      ok: false,
      status: 403,
      error: "This cloud copy was saved before write protection. It can be opened with the library key, but it cannot be overwritten.",
    };
  }

  if (!token) {
    return { ok: false, status: 403, error: "A write token is required to save a cloud copy." };
  }

  const ids = await existingIds(store);
  if (!ids.has(id) && ids.size >= MAX_LIBRARY_IDS) {
    return {
      ok: false,
      status: 429,
      error: "Too many cloud libraries. Please email Quillbench.",
    };
  }

  // First create only. A second token must not overwrite the stored hash.
  const created = await putJSON(
    store,
    writeSecretKey(id),
    { version: 1, hash: hashToken(token), createdAt: new Date().toISOString() },
    { onlyIfNew: true },
  );
  if (!created.ok) {
    const again = await readWriteSecret(store, id);
    if (again?.hash && token && hashesEqual(hashToken(token), again.hash)) {
      return { ok: true, firstWrite: false };
    }
    return { ok: false, status: 409, error: TOKEN_RACE_MESSAGE };
  }
  await rememberId(store, id);
  return { ok: true, firstWrite: true };
}

export async function handleRequest(event, store) {
  const origin = requestOrigin(event);
  const host = requestHost(event);

  if (!isAllowedHost(host) || !isAllowedPreviewContext(event)) {
    return json(403, { error: "This function is not available here." }, origin);
  }

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }

  const id = libraryId(event);
  if (!id) {
    return json(400, { error: "A library id is required." }, origin);
  }

  if (!store) {
    try {
      store = openStore(event);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(503, { error: `Cloud save is unavailable. ${message}` }, origin);
    }
  }

  const params = event.queryStringParameters || {};
  const op = (params.op || "").trim();

  if (event.httpMethod === "PUT") {
    const rate = await enforceRateLimit(store, id);
    if (!rate.allowed) {
      return json(
        429,
        { error: "Too many writes for this cloud copy. Try again in a minute.", rateWindow: rate.minute },
        origin,
      );
    }
    event = { ...event, __rateWindow: rate.minute };
    const access = await requireWriteAccess(store, id, event);
    if (!access.ok) {
      const body = { error: access.error };
      if (event.__rateWindow) body.rateWindow = event.__rateWindow;
      return json(access.status, body, origin);
    }
  }

  if (event.httpMethod === "GET" && op === "manifest") {
    try {
      const state = await loadManifestState(store, id);
      if (state.incomplete) {
        return json(
          200,
          { found: false, incomplete: true, message: INCOMPLETE_MESSAGE },
          origin,
          { includeStore: true, event },
        );
      }
      if (!state.found) {
        return json(200, { found: false, message: "No cloud copy yet for this library key." }, origin, {
          includeStore: true,
          event,
        });
      }
      const previousPartList = Array.isArray(state.previousPartList) ? state.previousPartList : [];
      const hasPrevious = previousPartList.length > 0;
      const body = {
        found: true,
        parts: state.parts,
        totalBytes: state.totalBytes,
        updatedAt: state.updatedAt,
        rev: state.rev,
        partVersion: state.partVersion || 1,
        hasPrevious,
      };
      if (hasPrevious) {
        body.previousParts = previousPartList.length;
        const prevBytes = previousPartList.reduce((sum, row) => sum + (Number(row && row.bytes) || 0), 0);
        if (prevBytes) body.previousTotalBytes = prevBytes;
      }
      if (state.writeId) body.writeId = state.writeId;
      if (Array.isArray(state.partList) && state.partList.length) body.partList = state.partList;
      if (state.inferredFromParts) body.inferredFromParts = true;
      return json(200, body, origin, { includeStore: true, event });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(502, { error: `Cloud save GET failed: ${message}` }, origin);
    }
  }

  if (event.httpMethod === "GET" && op === "part") {
    const i = Number(params.i);
    if (!Number.isInteger(i) || i < 0 || i >= MAX_PARTS) {
      return json(400, { error: "Part index is not valid." }, origin);
    }
    const which = String(params.copy || params.which || "current").toLowerCase();
    if (which !== "current" && which !== "previous") {
      return json(400, { error: "Copy is not valid." }, origin);
    }
    try {
      const state = await loadManifestState(store, id);
      if (!state.found) return json(404, { error: INCOMPLETE_MESSAGE }, origin);
      const currentEntries = Array.isArray(state.partList) && state.partList.length
        ? state.partList
        : namedPartEntries(id, state);
      const previousEntries = Array.isArray(state.previousPartList) ? state.previousPartList : [];
      if (which === "previous" && previousEntries.length === 0) {
        return json(404, { error: "No previous copy is available." }, origin);
      }
      const entries = which === "previous" ? previousEntries : currentEntries;
      const named = entries.find((row) => Number(row.i) === i);
      const key = named?.key || (which === "previous" ? null : partKeyForVersion(id, state.partVersion || 1, i));
      if (!key) return json(404, { error: "No previous copy is available." }, origin);
      const data = await store.get(key, {
        type: "arrayBuffer",
        ...STRONG,
      });
      if (!data) return json(404, { error: which === "previous" ? "No previous copy is available." : INCOMPLETE_MESSAGE }, origin);
      const buf = Buffer.from(data);
      if (named && named.bytes != null && buf.byteLength !== named.bytes) {
        return json(404, { error: which === "previous" ? "No previous copy is available." : INCOMPLETE_MESSAGE }, origin);
      }
      if (named && named.hash) {
        const hash = hashPartBytes(buf);
        if (hash !== named.hash) return json(404, { error: which === "previous" ? "No previous copy is available." : INCOMPLETE_MESSAGE }, origin);
      }
      const b64 = buf.toString("base64");
      const payload = { data: b64, part: i, partVersion: state.partVersion || 1, copy: which };
      if (named?.hash) payload.hash = named.hash;
      if (named?.bytes != null) payload.bytes = named.bytes;
      return json(200, payload, origin, { includeStore: true, event });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(502, { error: `Cloud save GET failed: ${message}` }, origin);
    }
  }

  if (event.httpMethod === "PUT" && op === "manifest") {
    let body;
    try {
      body = parseBody(event);
    } catch {
      return json(400, { error: "Invalid JSON body." }, origin);
    }
    const parts = Number(body.parts);
    const totalBytes = Number(body.totalBytes);
    if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) {
      return json(400, { error: "Part count is not valid." }, origin);
    }
    if (!Number.isFinite(totalBytes) || totalBytes < 0) {
      return json(400, { error: "Total size is not valid." }, origin);
    }
    if (totalBytes > MAX_TOTAL_BYTES) {
      return json(413, { error: "This cloud copy is larger than the 25 MB limit." }, origin);
    }
    try {
      const { current, response } = await staleConflict(store, id, body, origin);
      if (response) return response;
      const partVersion = nextPartVersion(current);
      const writeId = normalizeWriteId(body.writeId);
      const isLegacyFirstFinish =
        !writeId &&
        !current.found &&
        !(await anyPartMissing(store, id, parts, 1));
      let verified = null;
      if (isLegacyFirstFinish) {
        verified = [];
        for (let i = 0; i < parts; i++) {
          verified.push({ i, key: partKey(id, i), bytes: null, hash: null });
        }
      } else {
        const checked = await verifyNamedParts(store, id, body.writeId, parts, totalBytes, body.partList);
        if (checked.error) {
          return json(checked.status, { error: checked.error }, origin);
        }
        verified = checked.verified;
      }
      // Optional fallback only: leftover resume before the CAS read/write,
      // never between confirm and 200. Off by default so save time stays
      // near the no-leftover path. Tests can turn this on.
      if (inRequestGcFallback) {
        try {
          if (await hasPendingGc(store, id)) {
            await runGcNow(
              store,
              id,
              namedPartEntries(id, current),
              Array.isArray(current.previousPartList)
                ? current.previousPartList.map((row) => row && row.key).filter(Boolean)
                : [],
              effectiveBudget(DEFAULT_GC_RESPONSE_BUDGET_MS),
            );
          }
        } catch {
          // Fallback is best-effort. CAS still runs.
        }
      }
      // Atomic compare-and-swap of the rev document. The r9 path
      // re-read the rev, then decided onlyIfMatch vs onlyIfNew from
      // whether that read returned data. A stale miss of an existing
      // rev set exists=false and used onlyIfNew, so a later writer
      // could overwrite and still return 200. nextRev was also taken
      // from the earlier staleConflict read, so two "winners" wrote
      // the same rev number. CAS now uses onlyIfMatch with the etag
      // from a strong getWithMetadata when the rev exists, and
      // onlyIfNew only on a confirmed first save (two strong misses
      // and no complete copy yet). A writer whose CAS fails, or
      // whose write is not the live document on a post-write strong
      // read, gets 409, never 200.
      let casRead;
      try {
        casRead = await readRevForCas(store, id);
      } catch (err) {
        if (isStrongConsistencyError(err)) throw err;
        const again = await loadManifestState(store, id);
        return json(409, { error: CONFLICT_MESSAGE, rev: again.rev || current.rev }, origin);
      }
      if (!casRead.ok) {
        const again = await loadManifestState(store, id);
        return json(409, { error: CONFLICT_MESSAGE, rev: again.rev || current.rev }, origin);
      }
      const expected = expectedRevFrom(body);
      if (casRead.exists) {
        const latestRev = normalizeRev(casRead.data?.rev) || 0;
        if (expected !== latestRev) {
          return json(409, { error: CONFLICT_MESSAGE, rev: latestRev }, origin);
        }
        if (!casRead.etag) {
          return json(409, { error: CONFLICT_MESSAGE, rev: latestRev }, origin);
        }
      } else if (current.found || (expected !== null && expected > 0)) {
        // The library already has a complete copy, or this client is
        // updating from a positive rev. A miss is not a first save.
        // Never fall through to onlyIfNew in that case.
        const again = await loadManifestState(store, id);
        return json(409, { error: CONFLICT_MESSAGE, rev: again.rev || current.rev }, origin);
      }
      const latestRev = casRead.exists ? normalizeRev(casRead.data?.rev) : 0;
      const nextRev = casRead.exists ? latestRev + 1 : 1;
      const casState = casRead.exists
        ? {
            found: true,
            rev: latestRev,
            partVersion: currentPartVersion(casRead.data),
            partList: casRead.data?.partList,
            previousPartList: casRead.data?.previousPartList,
            parts: casRead.data?.parts,
          }
        : current;
      const previousPartList = casState.found ? namedPartEntries(id, casState) : [];
      const doc = {
        version: 1,
        rev: nextRev,
        parts,
        totalBytes,
        partVersion,
        writeId: writeId || null,
        partList: verified,
        previousPartList,
        complete: true,
        updatedAt: new Date().toISOString(),
      };
      const written = await writeRevDocConditional(store, id, doc, casRead.etag, casRead.exists);
      if (!written.ok) {
        const again = await loadManifestState(store, id);
        if (!(again.found && sameRevWrite(again, doc))) {
          return json(409, { error: CONFLICT_MESSAGE, rev: again.rev || current.rev }, origin);
        }
        // CAS reported a conflict, but the live document is this write.
      } else {
        const confirmed = await confirmOwnRevDoc(store, id, doc);
        if (!confirmed.ok) {
          const again = await loadManifestState(store, id);
          if (!(again.found && sameRevWrite(again, doc))) {
            return json(409, { error: CONFLICT_MESSAGE, rev: again.rev || nextRev }, origin);
          }
          // Confirm reads were stale. The follow-up read is this writer's
          // own document, so the save landed. Return 200, not 409.
        }
      }
      // Confirmed (or the follow-up re-read is this write). Return 200
      // with no further awaits. No leftover GC, journal write, or trigger
      // may run between this confirm and the 200.
      const keep = [...verified, ...previousPartList];
      const knownRetired = [];
      if (current.found && Array.isArray(current.previousPartList)) {
        for (const row of current.previousPartList) {
          if (row && typeof row.key === "string") knownRetired.push(row.key);
        }
      }
      queuePostConfirmWork(store, id, { keep, knownRetired, current, partVersion, nextRev });
      const okBody = manifestSavedBody(doc, previousPartList, event.__rateWindow);
      return json(200, okBody, origin, { includeStore: true, event });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(502, { error: `Cloud save PUT failed: ${message}` }, origin);
    }
  }

  if (event.httpMethod === "PUT" && op === "part") {
    const i = Number(params.i);
    if (!Number.isInteger(i) || i < 0 || i >= MAX_PARTS) {
      return json(400, { error: "Part index is not valid." }, origin);
    }
    let body;
    try {
      body = parseBody(event);
    } catch {
      return json(400, { error: "Invalid JSON body." }, origin);
    }
    if (typeof body.data !== "string") {
      return json(400, { error: "Part data is required." }, origin);
    }
    if (body.totalBytes !== undefined && Number(body.totalBytes) > MAX_TOTAL_BYTES) {
      return json(413, { error: "This cloud copy is larger than the 25 MB limit." }, origin);
    }
    let buf;
    try {
      buf = Buffer.from(body.data, "base64");
    } catch {
      return json(400, { error: "Part data is not valid." }, origin);
    }
    if (buf.byteLength > MAX_PART_BYTES) {
      return json(413, { error: "That part is larger than 4 MB." }, origin);
    }
    const writeId = normalizeWriteId(body.writeId);
    if (!writeId) {
      return json(400, { error: "A write id is required." }, origin);
    }
    const dest = partKeyForWrite(id, writeId, i);
    if (!dest) {
      return json(400, { error: "Part keys for this update are not valid." }, origin);
    }
    try {
      const { current, response } = await staleConflict(store, id, body, origin);
      if (response) return response;
      const partVersion = nextPartVersion(current);
      const keep = liveAndPreviousKeys(id, current);
      if (keep.has(dest)) {
        return json(500, { error: "Refusing to overwrite the current cloud copy." }, origin);
      }
      await store.set(dest, buf);
      await recordWriteId(store, id, writeId);
      const hash = hashPartBytes(buf);
      return json(
        200,
        {
          part: i,
          bytes: buf.byteLength,
          hash,
          writeId,
          key: dest,
          rev: current.rev,
          partVersion,
          message: "Part saved.",
          rateWindow: event.__rateWindow,
        },
        origin,
        { includeStore: true, event },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(502, { error: `Cloud save PUT failed: ${message}` }, origin);
    }
  }

  return json(405, { error: "Method not allowed. Use GET or PUT with op=manifest or op=part." }, origin);
}

export async function handleGcTrigger(event, store) {
  if (!isBlobStore(store)) store = null;
  const origin = requestOrigin(event);
  const host = requestHost(event);
  if (!isAllowedHost(host) || !isAllowedPreviewContext(event)) {
    return json(403, { error: "This function is not available here." }, origin);
  }
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method not allowed." }, origin);
  }
  let body;
  try {
    body = parseBody(event);
  } catch {
    return json(400, { error: "Invalid JSON body." }, origin);
  }
  const sig = (event.headers && (event.headers["x-qb-gc-signature"] || event.headers["X-QB-Gc-Signature"])) || "";
  if (!verifyGcTrigger(body, sig)) {
    logGcRejected("signature");
    return json(403, { error: "This request is not allowed." }, origin);
  }
  // Accept only a full library id. A prefix is never a valid target.
  if (Object.prototype.hasOwnProperty.call(body, "prefix")) {
    logGcRejected("prefix");
    return json(403, { error: "This request is not allowed." }, origin);
  }
  if (typeof body.id !== "string" || !ID_RE.test(body.id)) {
    logGcRejected("id");
    return json(403, { error: "This request is not allowed." }, origin);
  }
  const id = body.id.toLowerCase();
  if (!maySweepLibraryId(id)) {
    logGcRejected("skip-list");
    return json(403, { error: "This request is not allowed." }, origin);
  }
  const nonce = String(body.nonce || "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(nonce)) {
    logGcRejected("nonce");
    return json(403, { error: "This request is not allowed." }, origin);
  }
  if (!store) {
    try {
      store = openStore(event);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(503, { error: `Cloud save is unavailable. ${message}` }, origin);
    }
  }
  const consumed = await consumeGcNonce(store, nonce, body.exp);
  if (!consumed) {
    logGcRejected("replay");
    return json(403, { error: "This request is not allowed." }, origin);
  }
  const jobId = await writeGcJobTicket(store, id);
  if (jobId) pendingGcWorkerTickets.push(jobId);
  pendingGcJobs.push(async () => {
    await runGcNow(store, id, [], [], effectiveBudget(DEFAULT_GC_BACKGROUND_BUDGET_MS));
  });
  return json(202, { ok: true, accepted: true }, origin);
}

export async function handleGcBackground(event, store) {
  if (!isBlobStore(store)) store = null;
  const origin = requestOrigin(event);
  // The worker is not on prod, requires an unguessable job ticket, and
  // already refuses a production CONTEXT. Function-to-function POSTs may
  // not carry the alias as X-Forwarded-Host, and the *-background wrapper
  // would hide a 403, so the host gate is not used here.
  if (!isAllowedPreviewContext(event)) {
    return json(403, { error: "This function is not available here." }, origin);
  }
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(origin), body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method not allowed." }, origin);
  }
  let body;
  try {
    body = parseBody(event);
  } catch {
    return json(400, { error: "Invalid JSON body." }, origin);
  }
  if (!store) {
    try {
      store = openStore(event);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(503, { error: `Cloud save is unavailable. ${message}` }, origin);
    }
  }

  let id = null;
  const jobId = typeof body.job === "string" ? body.job.toLowerCase() : "";
  if (/^[0-9a-f]{32}$/.test(jobId)) {
    const ticket = await getJSON(store, gcJobKey(jobId));
    const ticketId = ticket && typeof ticket.id === "string" ? ticket.id.toLowerCase() : "";
    if (ID_RE.test(ticketId) && maySweepLibraryId(ticketId)) {
      id = ticketId;
      try {
        await store.delete(gcJobKey(jobId));
      } catch {
        // still run once
      }
    }
  }

  if (!id) {
    const sig = (event.headers && (event.headers["x-qb-gc-signature"] || event.headers["X-QB-Gc-Signature"])) || "";
    if (!verifyGcTrigger(body, sig)) {
      logGcRejected("signature");
      return json(403, { error: "This request is not allowed." }, origin);
    }
    if (Object.prototype.hasOwnProperty.call(body, "prefix")) {
      logGcRejected("prefix");
      return json(403, { error: "This request is not allowed." }, origin);
    }
    if (typeof body.id !== "string" || !ID_RE.test(body.id)) {
      logGcRejected("id");
      return json(403, { error: "This request is not allowed." }, origin);
    }
    const candidate = body.id.toLowerCase();
    if (!maySweepLibraryId(candidate)) {
      logGcRejected("skip-list");
      return json(403, { error: "This request is not allowed." }, origin);
    }
    const nonce = String(body.nonce || "").toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(nonce)) {
      logGcRejected("nonce");
      return json(403, { error: "This request is not allowed." }, origin);
    }
    const consumed = await consumeGcNonce(store, nonce, body.exp);
    if (!consumed) {
      logGcRejected("replay");
      return json(403, { error: "This request is not allowed." }, origin);
    }
    id = candidate;
  }

  const results = [];
  try {
    const gc = await runGcNow(store, id, [], [], effectiveBudget(60000));
    results.push({
      prefix: id.slice(0, 8),
      deferred: Boolean(gc && gc.deferred),
      removed: gc ? gc.removed : 0,
      kept: gc ? gc.kept : 0,
      failed: gc ? gc.failed : 0,
    });
  } catch {
    results.push({ prefix: id.slice(0, 8), skipped: "gc-error" });
  }
  return json(200, { ok: true, n: results.length, results }, origin);
}

async function findLibraryIdsByPrefix(store, prefix) {
  const ids = new Set();
  if (typeof store.list !== "function") return [];
  try {
    const listed = await store.list({ prefix: `keylib/${prefix}` });
    const blobs = listed && listed.blobs ? listed.blobs : [];
    if (listed && typeof listed[Symbol.asyncIterator] === "function") {
      for await (const page of listed) {
        const rows = page?.blobs || page?.keys || page || [];
        for (const b of rows) {
          const raw = typeof b === "string" ? b : b?.key;
          const m = String(raw || "").match(/^keylib\/([0-9a-f]{64})\//);
          if (m) ids.add(m[1]);
        }
      }
    } else {
      for (const b of blobs) {
        const raw = typeof b === "string" ? b : b?.key;
        const m = String(raw || "").match(/^keylib\/([0-9a-f]{64})\//);
        if (m) ids.add(m[1]);
      }
    }
  } catch {
    // best-effort
  }
  return [...ids];
}

export async function handler(event, context) {
  // Node 24 Lambda runtimes reject callback-style handlers. This must
  // stay a promise handler: two arguments, no callback parameter.
  const response = await handleRequest(event);
  const jobs = pendingGcJobs.splice(0, pendingGcJobs.length);
  const triggers = pendingGcTriggers.splice(0, pendingGcTriggers.length);
  const tickets = pendingGcWorkerTickets.splice(0, pendingGcWorkerTickets.length);
  // Post-response work is frozen on this runtime, so an unawaited fetch
  // never starts. After the 200 body is built, write a job ticket and
  // wait only for the background function's 202 accept, never for GC.
  // Trigger signing failure is swallowed and cannot change the 200.
  if (triggers.length || tickets.length) {
    try {
      for (const payload of triggers) {
        try {
          // Await only the platform 202, never GC. Signed body goes
          // directly to the background worker so it does not depend on
          // a ticket read in a second invocation.
          await fireBackgroundGc(payload, { directWorker: true });
        } catch {
          // Trigger failure is swallowed. The 200 is already built.
        }
      }
      for (const jobId of tickets) {
        try {
          await kickGcWorker(jobId);
        } catch {
          // in-process job or a later save can still resume
        }
      }
    } catch {
      // swallowed
    }
  }
  const run = async () => {
    await runJobs(jobs);
  };
  if (jobs.length) {
    const started = run();
    if (context && typeof context.waitUntil === "function") {
      context.waitUntil(started);
    } else if (context && typeof context === "object") {
      context.callbackWaitsForEmptyEventLoop = true;
      started.catch(() => {});
    } else {
      started.catch(() => {});
    }
  }
  return response;
}


export async function dispatchQueuedGcWork(context) {
  const jobs = pendingGcJobs.splice(0, pendingGcJobs.length);
  const triggers = pendingGcTriggers.splice(0, pendingGcTriggers.length);
  const tickets = pendingGcWorkerTickets.splice(0, pendingGcWorkerTickets.length);
  if (!jobs.length && !triggers.length && !tickets.length) return;
  // Accept the background worker before this handler returns, because
  // work after the reply is frozen on this runtime. Do not await GC.
  if (triggers.length) {
    try {
      // triggers on this path already have tickets written by handleGcTrigger
    } catch {
      // ignore
    }
  }
  for (const jobId of tickets) {
    try {
      await kickGcWorker(jobId);
    } catch {
      // swallowed
    }
  }
  const started = runJobs(jobs);
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(started);
  } else if (context && typeof context === "object") {
    context.callbackWaitsForEmptyEventLoop = true;
    started.catch(() => {});
  } else {
    started.catch(() => {});
  }
}
