/**
 * Atomic per-order upload slots.
 *
 * The per-order file cap is 10. A slot is claimed at init with a
 * conditional write (onlyIfNew, or onlyIfMatch when taking over an expired
 * reservation) so two inits that start together cannot both pass the cap.
 * A slot stays held while state is "stored", or "pending" and not past
 * expiresAt. Refused or abandoned uploads release the slot (immediate
 * release on 413/415, or when the reservation TTL has passed).
 */
/** Same length as PENDING_UPLOAD_TTL_MS in studio-intake-shared.mjs. */
export const RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;

export const UPLOAD_SLOT_LIMIT = 10;

export function slotKey(sessionHash, i) {
  return `sessions/${sessionHash}/slots/${String(i).padStart(2, "0")}.json`;
}

export function slotIsHeld(rec, now = Date.now()) {
  if (!rec || typeof rec !== "object") return false;
  if (rec.state === "stored") return true;
  if (rec.state === "pending") {
    const exp = rec.expiresAt ? Date.parse(rec.expiresAt) : NaN;
    if (Number.isFinite(exp)) return now < exp;
    const created = Date.parse(rec.createdAt);
    return Number.isFinite(created) && now - created <= RESERVATION_TTL_MS;
  }
  return false;
}

async function readSlot(store, sessionHash, i) {
  return store.getWithMetadata(slotKey(sessionHash, i), { type: "json", consistency: "strong" });
}

export async function countHeldSlots(store, sessionHash, { limit = UPLOAD_SLOT_LIMIT, now = Date.now() } = {}) {
  let n = 0;
  for (let i = 1; i <= limit; i++) {
    const got = await readSlot(store, sessionHash, i);
    if (got && slotIsHeld(got.data, now)) n++;
  }
  return n;
}

export async function findSlotForRef(store, sessionHash, ref, { limit = UPLOAD_SLOT_LIMIT } = {}) {
  if (!ref) return 0;
  for (let i = 1; i <= limit; i++) {
    const got = await readSlot(store, sessionHash, i);
    if (got && got.data && got.data.ref === ref) return i;
  }
  return 0;
}

/**
 * Claim one free slot for `ref` as a pending reservation.
 * Returns the 1-based slot index, or 0 if the cap is already held.
 */
export async function reserveUploadSlot(store, sessionHash, ref, {
  limit = UPLOAD_SLOT_LIMIT,
  ttlMs = RESERVATION_TTL_MS,
  now = Date.now(),
  state = "pending",
} = {}) {
  const expiresAt = new Date(now + ttlMs).toISOString();
  const payload = {
    ref,
    state,
    createdAt: new Date(now).toISOString(),
    expiresAt,
  };
  if (state === "stored") payload.storedAt = payload.createdAt;
  for (let i = 1; i <= limit; i++) {
    const key = slotKey(sessionHash, i);
    const got = await readSlot(store, sessionHash, i);
    if (!got || !got.data) {
      const wr = await store.setJSON(key, payload, { onlyIfNew: true });
      if (wr && wr.modified) return i;
      continue;
    }
    if (got.data.ref === ref) return i;
    if (slotIsHeld(got.data, now)) continue;
    const wr = got.etag
      ? await store.setJSON(key, payload, { onlyIfMatch: got.etag })
      : await store.setJSON(key, payload, { onlyIfNew: true });
    if (wr && wr.modified) return i;
  }
  return 0;
}

/** Free the slot held by `ref` (pending or stored). */
export async function releaseUploadSlot(store, sessionHash, ref, { limit = UPLOAD_SLOT_LIMIT } = {}) {
  if (!ref) return 0;
  for (let i = 1; i <= limit; i++) {
    const key = slotKey(sessionHash, i);
    const got = await readSlot(store, sessionHash, i);
    if (got && got.data && got.data.ref === ref) {
      await store.delete(key);
      return i;
    }
  }
  return 0;
}

/**
 * Mark the reserved slot for `ref` as stored. If the reservation is gone,
 * try to claim a free slot as stored. Returns the slot index, or 0 if the
 * cap is full.
 */
export async function commitUploadSlot(store, sessionHash, ref, { limit = UPLOAD_SLOT_LIMIT } = {}) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const i = await findSlotForRef(store, sessionHash, ref, { limit });
    if (i) {
      const key = slotKey(sessionHash, i);
      const got = await readSlot(store, sessionHash, i);
      if (!got || !got.data || got.data.ref !== ref) continue;
      if (got.data.state === "stored") return i;
      const next = { ...got.data, state: "stored", storedAt: new Date().toISOString() };
      const wr = got.etag
        ? await store.setJSON(key, next, { onlyIfMatch: got.etag })
        : await store.setJSON(key, next);
      if (wr && wr.modified) return i;
      continue;
    }
    const claimed = await reserveUploadSlot(store, sessionHash, ref, { limit, state: "stored" });
    if (claimed) return claimed;
    return 0;
  }
  return 0;
}

/**
 * For submissions that already exist from before slots were added, occupy
 * a slot so the cap still applies to that order.
 */
export async function backfillStoredSlots(store, sessionHash, refs, { limit = UPLOAD_SLOT_LIMIT } = {}) {
  const list = Array.isArray(refs) ? refs : [];
  for (const ref of list) {
    if (typeof ref !== "string" || !ref) continue;
    if (await findSlotForRef(store, sessionHash, ref, { limit })) continue;
    const rec = await store.get(`submissions/${ref}.json`, { type: "json", consistency: "strong" });
    if (!rec) continue;
    const claimed = await reserveUploadSlot(store, sessionHash, ref, { limit, state: "stored" });
    if (!claimed) break;
  }
}
