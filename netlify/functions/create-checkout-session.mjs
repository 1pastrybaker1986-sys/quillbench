/**
 * Create a Stripe Checkout Session for Quillbench studio packages.
 * Secret key + price ids live in Netlify env only — never log them.
 */
import Stripe from "stripe";
import { openOrdersStore, recordCheckoutOrder } from "./lib/order-record.mjs";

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


// full-edit and marketing removed Sep 30 2026 (Sarah approved packet v2, 9:52 AM): deliverables undefined, archived.
const ALLOWED_PACKAGES = new Set([
  "cover-design",
  "studio-bundle",
  "cover-check",
  "cover-brief-method",
]);

const PROD_ORIGIN = "https://quillbench.netlify.app";
const ALLOWED_HOST = /^(quillbench\.netlify\.app|[a-z0-9-]+--quillbench\.netlify\.app)$/;

/** Origin of the deploy that served this request (prod or a Netlify preview); anything else falls back to prod. */
function siteOrigin(event) {
  const h = event.headers || {};
  const host = String(h["x-forwarded-host"] || h.host || "").toLowerCase().split(",")[0].trim();
  return ALLOWED_HOST.test(host) ? `https://${host}` : PROD_ORIGIN;
}

/** Keep a client cancel URL only if it is on the same origin; otherwise use the fallback. */
function sameOriginOr(candidate, origin, fallback) {
  try {
    if (candidate && new URL(candidate).origin === origin) return candidate;
  } catch {
    /* ignore */
  }
  return fallback;
}

const PRICE_ENV_BY_PACKAGE = {
  "full-edit": "STRIPE_PRICE_FULL_EDIT",
  "cover-design": "STRIPE_PRICE_COVER_DESIGN",
  marketing: "STRIPE_PRICE_MARKETING",
  "studio-bundle": "STRIPE_PRICE_STUDIO_BUNDLE",
  "cover-check": "STRIPE_PRICE_COVER_CHECK",
  "cover-brief-method": "STRIPE_PRICE_COVER_BRIEF_METHOD",
};


const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(statusCode, body) {
  return {
    statusCode,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function softLaunchCode() {
  return process.env.STRIPE_COUPON_SOFTLAUNCH?.trim() || "SOFTLAUNCH50";
}

/** Resolve SOFTLAUNCH50 as a promotion_code id or coupon id (Dashboard names often differ). */
async function softLaunchDiscount(stripe) {
  const code = softLaunchCode();
  try {
    const promos = await stripe.promotionCodes.list({ code, active: true, limit: 1 });
    if (promos.data[0]?.id) return { promotion_code: promos.data[0].id };
  } catch {
    /* fall through */
  }
  // Coupon ids are often auto-generated; only try when env/code looks like a coupon id
  // or matches a coupon that was deliberately named SOFTLAUNCH50.
  try {
    const coupon = await stripe.coupons.retrieve(code);
    if (coupon?.id) return { coupon: coupon.id };
  } catch {
    /* fall through */
  }
  return null;
}

async function createCheckoutSession(stripe, fields) {
  try {
    return await stripe.checkout.sessions.create({
      ...fields,
      branding_settings: { display_name: "Quillbench" },
    });
  } catch (brandErr) {
    const brandMsg =
      brandErr && typeof brandErr === "object" && "message" in brandErr
        ? String(brandErr.message)
        : "";
    if (!/branding_settings|unknown parameter/i.test(brandMsg)) throw brandErr;
    return await stripe.checkout.sessions.create(fields);
  }
}

function resolvePriceId(packageId, clientPriceId) {
  const envName = PRICE_ENV_BY_PACKAGE[packageId];
  const fromEnv = envName ? process.env[envName]?.trim() : "";
  // Prefer env only when it is a real Stripe Price id (price_…); ignore product ids etc.
  if (fromEnv && fromEnv.startsWith("price_")) return fromEnv;
  // Never accept a client-supplied price id: the amount must come from server config.
  return "";
}

export async function handler(event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method not allowed. Use POST." });
  }

  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    console.error("create-checkout-session: missing STRIPE_SECRET_KEY");
    return json(503, {
      error: "Checkout is unavailable right now. Please try again, or email sarah@brundigebusiness.com.",
    });
  }

  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "Invalid JSON body." });
  }

  const packageId = typeof payload.packageId === "string" ? payload.packageId.trim() : "";
  const cancelUrl = typeof payload.cancelUrl === "string" ? payload.cancelUrl.trim() : "";
  const clientPriceId = payload.priceId;

  if (!ALLOWED_PACKAGES.has(packageId)) {
    return json(400, {
      error: "Invalid packageId. Allowed: cover-design, studio-bundle, cover-check, cover-brief-method.",
    });
  }

  // Success/cancel URLs are built on the server (packet softlaunch-successurl v1 item c, Rook 9:55 AM).
  // The client's successUrl is ignored so no caller can redirect buyers elsewhere.
  const origin = siteOrigin(event);
  // Cover Check has its own thank-you page (same path the old $29 Payment Link redirected to).
  // Cover Brief Method ($19) thank-you verifies the paid session and reveals the PDF link.
  const serverSuccessUrl = packageId === "cover-check"
    ? `${origin}/thank-you/cover-check/?session_id={CHECKOUT_SESSION_ID}`
    : packageId === "cover-brief-method"
    ? `${origin}/thank-you/cover-brief-method/?session_id={CHECKOUT_SESSION_ID}`
    : `${origin}/thank-you/?pkg=${encodeURIComponent(packageId)}&session_id={CHECKOUT_SESSION_ID}`;
  const serverCancelUrl = sameOriginOr(cancelUrl, origin, `${origin}/?checkout=cancel&pkg=${encodeURIComponent(packageId)}`);

  const priceId = resolvePriceId(packageId, clientPriceId);
  if (!priceId) {
    console.error(`create-checkout-session: no price for ${packageId}; set ${PRICE_ENV_BY_PACKAGE[packageId]}`);
    return json(503, {
      error: "Checkout is unavailable right now. Please try again, or email sarah@brundigebusiness.com.",
    });
  }

  if (!priceId.startsWith("price_")) {
    return json(400, {
      error: "Invalid priceId: must use a Stripe Price ID (price_…), not a product id.",
    });
  }

  try {
    const stripe = new Stripe(secretKey);
    // Every package, Cover Design included, uses its Stripe catalog Price (amount and
    // description live in Stripe). Cover default Price = $99 (Sarah, Sep 30 12:52 PM CT).
    const lineItem = { price: priceId, quantity: 1 };
    const fields = {
      mode: "payment",
      line_items: [lineItem],
      success_url: serverSuccessUrl,
      cancel_url: serverCancelUrl,
      metadata: { packageId },
    };
    // Stripe forbids discounts + allow_promotion_codes on the same session.
    let session;
    if (packageId === "studio-bundle") {
      // Studio Bundle charges its catalog Price ($499) flat: SOFTLAUNCH50 is no longer auto-applied.
      session = await createCheckoutSession(stripe, {
        ...fields,
        allow_promotion_codes: true,
      });
    } else if (packageId === "cover-check") {
      // Match the old $29 Payment Link: automatic tax on, own thank-you page.
      session = await createCheckoutSession(stripe, {
        ...fields,
        automatic_tax: { enabled: true },
        payment_intent_data: { metadata: { packageId } },
      });
    } else if (packageId === "cover-brief-method") {
      // Match the live $19 Payment Link: fixed price, no promo codes, automatic tax off.
      session = await createCheckoutSession(stripe, {
        ...fields,
        payment_intent_data: { metadata: { packageId } },
      });
    } else if (packageId === "cover-design") {
      // Cover Design is a fixed $99 with a promo-code field for unique single-use
      // COVERCHECK29 / SERIES25 codes (Sarah 3:34 PM CT Nov 3, 2026, via Rook card t2591s9836).
      session = await createCheckoutSession(stripe, { ...fields, allow_promotion_codes: true });
    } else {
      session = await createCheckoutSession(stripe, {
        ...fields,
        allow_promotion_codes: true,
      });
    }

    if (!session.url) {
      console.error("create-checkout-session: Stripe returned no Checkout URL");
      return json(502, { error: "Checkout is unavailable right now. Please try again, or email sarah@brundigebusiness.com." });
    }

    // Plan #11: record the order (Cover Design / Studio Bundle with an intake code) so the buyer
    // can look it up by code. Best effort: a store problem or a hung write (1.5s timeout) never blocks checkout.
    if (packageId === "cover-design" || packageId === "studio-bundle") {
      try {
        await withTimeout(recordCheckoutOrder(openOrdersStore(event), {
          packageId,
          intakeId: payload.intakeId,
          bookTitle: payload.bookTitle,
          bookId: payload.bookId,
          sessionId: session.id,
        }));
      } catch {
        /* never block checkout, including a hung store write */
      }
    }

    return json(200, { url: session.url });
  } catch (err) {
    const message =
      err && typeof err === "object" && "message" in err && typeof err.message === "string"
        ? err.message
        : "Failed to create Checkout Session.";
    // Do not log secret key or raw env; only a generic failure note.
    console.error("create-checkout-session failed:", message);
    return json(502, {
      error: "Could not start checkout. Please try again, or email sarah@brundigebusiness.com.",
    });
  }
}
