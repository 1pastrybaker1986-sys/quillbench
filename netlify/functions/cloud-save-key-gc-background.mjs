/**
 * Background GC worker for Option A cloud save. Named *-background so Netlify runs it off the
 * request path (up to 15 minutes) and returns 202 to the caller.
 * Host-gated with the library function. No secrets in URLs or logs.
 * Never prints a library key, write token, or signing key.
 * Accepts only a job ticket written after a verified signed trigger.
 * Does not touch the prod store. Reviewer and leftover prefixes are skipped.
 */

import { handleGcBackground } from "./cloud-save-key-library.mjs";

export async function handler(event, context) {
  return handleGcBackground(event);
}
