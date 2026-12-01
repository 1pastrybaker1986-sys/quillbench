/**
 * Story Match first-5 helper. Counts paid Cover Check Checkout Sessions created
 * at or after STORY_MATCH_START. Fail closed when Stripe is unavailable, when
 * paid is 0 (go-live: hide until a paid Cover Check lands), or when the cap is met.
 */
export const STORY_MATCH_CAP = 5;

/** ISO moment after which Cover Check sessions count toward the first-5. Overridable via env. */
export function storyMatchStartMs() {
  const raw = (process.env.STORY_MATCH_START || "2026-11-29T00:00:00-06:00").trim();
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : Date.parse("2026-11-29T00:00:00-06:00");
}

export function isCoverCheckSession(session) {
  if (!session || session.payment_status !== "paid") return false;
  const meta = session.metadata || {};
  if (String(meta.packageId || meta.package_id || "").toLowerCase() === "cover-check") return true;
  // Payment Link / price id fallbacks when metadata is absent
  const priceIds = [];
  try {
    for (const item of session.line_items?.data || []) {
      const id = item.price?.id;
      if (id) priceIds.push(id);
    }
  } catch {
    /* ignore */
  }
  const coverCheckPrice = (process.env.STRIPE_PRICE_COVER_CHECK || "").trim();
  if (coverCheckPrice && priceIds.includes(coverCheckPrice)) return true;
  return false;
}

export function summarizePaid(paidCount, cap = STORY_MATCH_CAP) {
  const paid = Math.max(0, Number(paidCount) || 0);
  const remaining = Math.max(0, cap - paid);
  // Fail closed at 0/5: do not surface Story Match until at least one paid Cover Check.
  return {
    cap,
    paid,
    remaining,
    open: paid > 0 && paid < cap,
  };
}

/** Preview-only fixture support: ?fixture=0..N or err */
export function fromFixture(raw) {
  if (raw === "err") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 99) return null;
  return summarizePaid(n);
}
