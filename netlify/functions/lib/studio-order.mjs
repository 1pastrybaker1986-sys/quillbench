/**
 * Paid-order check shared by studio-intake and studio-upload (fix #4 merge prep).
 * Same logic as checkOrder/bypassAllowed/bypassPkg in fix #1's studio-intake.mjs (b6cdcea), moved here
 * so both functions use one copy. studio-intake.mjs can switch to this import at merge time.
 * Preview-only test bypass: env QB_INTAKE_TEST_BYPASS="on", QB_INTAKE_STORE not "studio-intake",
 * a <name>--quillbench.netlify.app host, and a cs_test_qbpreviewbypass... session id.
 */
import Stripe from "stripe";
import { PROD_STORE, PREVIEW_HOST, BYPASS_PREFIX, BYPASS_COVER_PREFIX, BYPASS_EDIT_PREFIX, hostOf } from "./studio-intake-shared.mjs";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function bypassAllowed(event, sid) {
  if (process.env.QB_INTAKE_TEST_BYPASS !== "on") return false;
  if (process.env.QB_INTAKE_STORE === PROD_STORE) return false;
  if (!sid.startsWith(BYPASS_PREFIX)) return false;
  return PREVIEW_HOST.test(hostOf(event));
}

export function bypassPkg(sid) {
  if (sid.startsWith(BYPASS_COVER_PREFIX)) return "cover-design";
  if (sid.startsWith(BYPASS_EDIT_PREFIX)) return "full-edit";
  if (sid.startsWith(BYPASS_PREFIX)) return "studio-bundle";
  return null;
}

/** Returns { paid, pkg, mode, buyerName }. Never throws for unknown or forged ids. */
export async function checkOrder(event, sid) {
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
