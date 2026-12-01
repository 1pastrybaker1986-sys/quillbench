/**
 * Order lookup by intake code.
 * Live production serves this handler as order-status. This file is the
 * guardrail name for that same handler. It does not create a Stripe session
 * and it does not read or change prices.
 */
export { handler, checkOrder, handleAction } from "./order-status.mjs";
