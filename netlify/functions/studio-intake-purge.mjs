/**
 * Deletion job for studio-intake. Removes items whose deleteAfter date has passed.
 * POST with header "x-owner-key" (same as the owner inbox), or a Netlify scheduled
 * invoke. Always uses the preview store unless QB_INTAKE_STORE="studio-intake" and
 * the host is quillbench.netlify.app. Lambda-compatible handler.
 */
import { connectLambda, getStore } from "@netlify/blobs";
import { header, storeNameFor, json, ownerKeyOk, purgeExpired } from "./lib/studio-intake-shared.mjs";

function isScheduled(event) {
  const ev = header(event, "x-nf-event") || header(event, "x-netlify-event") || "";
  if (ev === "schedule") return true;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : String(event.body || "");
    const b = raw ? JSON.parse(raw) : {};
    return b && typeof b === "object" && typeof b.next_run === "string";
  } catch {
    return false;
  }
}

export async function handler(event) {
  const scheduled = isScheduled(event);
  if (!scheduled) {
    if (event.httpMethod !== "POST") return json(405, { error: "POST only." });
    if (!process.env.QB_OWNER_INBOX_KEY) return json(503, { error: "Inbox not configured on this deploy." });
    if (!ownerKeyOk(header(event, "x-owner-key"))) {
      await new Promise((r) => setTimeout(r, 400));
      return json(401, { error: "Unauthorized." });
    }
  }
  connectLambda(event);
  const name = storeNameFor(event);
  const store = getStore(name);
  const purged = await purgeExpired(store);
  return json(200, { ok: true, store: name, purged, count: purged.length });
}
