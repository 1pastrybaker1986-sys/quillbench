/**
 * POST /.netlify/functions/order-status  (plan #11 r9)
 * Order lookup by intake code (live host and deploy previews), owner status updates
 * (header x-owner-key = env QB_OWNER_INBOX_KEY), and preview-only test actions.
 * GET ?owner returns a small owner page (no data). Lambda-compatible handler.
 *
 * Store: orders-store-name.mjs via ordersStoreName(host). Live store on quillbench.app, www.quillbench.app, and quillbench.netlify.app.
 * Never imports Stripe; never reads STRIPE_SECRET_KEY; never sends email; never logs secrets,
 * session ids or titles. Retention runs in order-status-purge (daily).
 */
import { requireStoreName, jsonWithCors } from "./lib/order-status-shared.mjs";
import { runHandler } from "./lib/order-status-core.mjs";
import { openStoreForEvent, ordersStoreName, hostOfEvent, purgeExpiredOrders } from "./lib/order-record.mjs";
import { ownerKeyOk } from "./lib/studio-intake-shared.mjs";

const OWNER_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Quillbench order status (owner)</title>
<style>body{font:15px system-ui,sans-serif;margin:24px auto;max-width:560px;padding:0 16px;color:#1C1917;background:#F7F1EA}input,select,button{font:inherit;padding:8px 10px;margin:4px 0;min-height:44px}button{background:#9B3B3B;color:#F7F1EA;border:0;border-radius:6px;cursor:pointer}label{display:block;margin-top:10px}#msg{color:#6b5f56}</style>
<h1>Order status (owner)</h1>
<form id="f"><label>Owner key <input id="k" type="password" autocomplete="off" required></label>
<label>Intake code <input id="c" autocomplete="off" placeholder="QB-XXXXXXXXXX" required></label>
<label>New status <select id="s"><option value="received">Received</option><option value="in-progress">In progress</option><option value="delivered">Delivered</option></select></label>
<button>Save</button></form><p id="msg"></p>
<script>
document.getElementById("f").addEventListener("submit",async function(e){e.preventDefault();var m=document.getElementById("msg");m.textContent="Saving...";
var r=await fetch(location.pathname,{method:"POST",headers:{"content-type":"application/json","x-owner-key":document.getElementById("k").value},body:JSON.stringify({action:"owner-set-status",intakeId:document.getElementById("c").value.trim().toUpperCase(),status:document.getElementById("s").value})});
var d=await r.json().catch(function(){return {};});m.textContent=r.ok?("Saved: "+d.intakeId+" is now "+d.statusLabel+(d.deliveredAt?" (delivered "+d.deliveredAt+")":"")):(d.error||"Could not save.");});
</script>`;

export async function handler(event, deps) {
  try {
    const q = (event && event.queryStringParameters) || {};
    if (event.httpMethod === "GET" && Object.prototype.hasOwnProperty.call(q, "owner")) {
      return { statusCode: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }, body: OWNER_PAGE };
    }
    const storeName = ordersStoreName(hostOfEvent(event));
    requireStoreName(storeName);
    let store = deps && deps.store;
    if (!store) store = openStoreForEvent(event, storeName);
    return await runHandler(event, {
      ...(deps || {}),
      store,
      storeName,
      ownerKeyOk: (deps && deps.ownerKeyOk) || ownerKeyOk,
      purge: (s) => purgeExpiredOrders(s),
    });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    const message = status === 500 ? "Something went wrong." : (err && err.message) || "Something went wrong.";
    if (/secret|sk_live|sk_test|STRIPE_/i.test(String(message))) {
      return jsonWithCors(event, status, { error: "Something went wrong." });
    }
    return jsonWithCors(event, status, { error: status === 500 ? "Something went wrong." : message });
  }
}

export { checkOrder, handleAction } from "./lib/order-status-core.mjs";
