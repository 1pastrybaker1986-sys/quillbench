/**
 * GET /.netlify/functions/checkout-status?session_id=cs_...
 * Looks up a Stripe Checkout Session server-side and returns ONLY
 * { status: "paid" | "processing" | "unpaid", pkg } — no email, name, or amount.
 * Packet softlaunch-successurl v1 item c (Rook 9:55 AM Sep 30 2026).
 */
import Stripe from "stripe";
import { openOrdersStore, markSessionPaid } from "./lib/order-record.mjs";

const ORDER_WRITE_MS = 1500;
function withTimeout(promise, ms = ORDER_WRITE_MS) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error("order-record timeout")), ms);
    }),
  ]).finally(() => clearTimeout(t));
}


const PKGS = new Set(["cover-design", "studio-bundle", "cover-check", "cover-brief-method"]);
// Unguessable PDF path, returned ONLY for a verified paid Cover Brief Method session.
// Live $19 Payment Link and Price (public ids, not secrets).
const CBM19_LINK_LIVE = "plink_1UV9mc11jqNlRHnuOgHR7kAZ";
const CBM19_PRICE_LIVE = "price_1UV9mW11jqNlRHnussttKFqZ";
const CBM19_PDF = "/dl/c51ffccb26fb82472992066522c73174/cover-brief-method.pdf";

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  };
}

export async function handler(event) {
  if (event.httpMethod !== "GET") return json(405, { error: "GET only." });
  const id = String((event.queryStringParameters || {}).session_id || "").trim();
  if (!/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(id)) {
    return json(400, { error: "Invalid session_id." });
  }
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return json(503, { error: "Not configured." });
  try {
    const stripe = new Stripe(secretKey);
    const s = await stripe.checkout.sessions.retrieve(id);
    const pkgRaw = s.metadata && s.metadata.packageId;
    let pkg = PKGS.has(pkgRaw) ? pkgRaw : null;
    // Cover Brief Method ($19) sessions carry metadata.packageId; the fallback Payment Link has no metadata, so match its link id.
    const cbmLinks = new Set([CBM19_LINK_LIVE, process.env.CBM19_PAYMENT_LINK_ID?.trim()].filter(Boolean));
    if (!pkg && s.payment_link && cbmLinks.has(s.payment_link)) pkg = "cover-brief-method";
    if (!pkg) {
      // Last resort: identify by the $19 price on the session's line items.
      const cbmPrices = new Set([CBM19_PRICE_LIVE, process.env.STRIPE_PRICE_COVER_BRIEF_METHOD?.trim()].filter(Boolean));
      try {
        const items = await stripe.checkout.sessions.listLineItems(id, { limit: 5 });
        if (items.data.some((li) => li.price && cbmPrices.has(li.price.id))) pkg = "cover-brief-method";
      } catch { /* leave pkg null */ }
    }
    let status = "unpaid";
    if (s.payment_status === "paid" || s.payment_status === "no_payment_required") status = "paid";
    else if (s.status === "complete") status = "processing"; // delayed method (e.g. bank debit) not cleared yet
    // Plan #11: a paid Cover Design / Studio Bundle session marks its order record received.
    // Best effort: a 1.5s timeout applies, and this never changes the response.
    if (status === "paid" && (pkg === "cover-design" || pkg === "studio-bundle")) {
      try {
        await withTimeout(markSessionPaid(openOrdersStore(event), id));
      } catch {
        /* ignore, including a hung store write */
      }
    }
    const out = { status, pkg };
    if (status === "paid" && pkg === "cover-brief-method") out.download = CBM19_PDF;
    return json(200, out);
  } catch {
    // Unknown, forged, or other-mode session ids all look the same to the caller.
    return json(200, { status: "unpaid", pkg: null });
  }
}
