/**
 * Daily retention job for plan #11 order records (netlify.toml: schedule "@daily").
 * Deletes delivered orders 90 days after delivery and orders never delivered 1 year after the order
 * (Sarah, Nov 16, 2026). Lambda-compatible handler.
 *
 * Guard is modeled on studio-intake-purge: a scheduled invoke may run; any other HTTP call
 * must be POST with a valid x-owner-key, and is refused fail-closed if the key is unset or wrong.
 * The store is not opened on a refused call.
 *
 * Store choice (r2): purgeStoreName always evaluates ordersStoreName / isLiveHost so those
 * helpers stay in this bundle (the r1 go-live left this function's digest unchanged because
 * the bundler dropped them). A production deploy always purges the live store, even when a
 * scheduled invoke has no Host. Preview and branch deploys follow the same host rule as
 * lookup and checkout, so a scheduled preview job with no Host uses the non-live store
 * and never opens the live one.
 */
import { openStoreForEvent, purgeExpiredOrders } from "./lib/order-record.mjs";
import { purgeStoreName } from "./lib/purge-store-name.mjs";
import { header, json, ownerKeyOk } from "./lib/studio-intake-shared.mjs";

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

export { purgeStoreName };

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
  const name = purgeStoreName(event);
  const store = openStoreForEvent(event, name);
  const report = await purgeExpiredOrders(store);
  return json(200, { ok: true, store: name, checked: report.checked, deleted: report.deleted.length, kept: report.kept });
}
