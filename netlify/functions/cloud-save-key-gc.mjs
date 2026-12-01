/**
 * Signed GC trigger for Option A cloud save. Regular function so a 403 or 202 is visible
 * to the caller (a *-background wrapper always returns 202).
 * Host-gated with the library function. No secrets in URLs or logs.
 * Never prints a library key, write token, or signing key.
 * Accepts only a full library id, never a prefix. Enforces the skip list.
 * Does not touch the prod store or prior test stores.
 */

import { handleGcTrigger, dispatchQueuedGcWork } from "./cloud-save-key-library.mjs";

export async function handler(event, context) {
  // Promise handler only: two arguments, no callback parameter.
  const response = await handleGcTrigger(event);
  await dispatchQueuedGcWork(context);
  return response;
}
