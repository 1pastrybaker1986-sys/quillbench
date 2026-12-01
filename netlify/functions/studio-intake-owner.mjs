/**
 * Owner inbox for studio-intake. Private to Sarah.
 * GET  /.netlify/functions/studio-intake-owner           -> small page with a key box (no data).
 * POST /.netlify/functions/studio-intake-owner           -> JSON list; header "x-owner-key" must equal env QB_OWNER_INBOX_KEY.
 *      { } or { ref: "QB-..." } lists items (expired ones are purged first).
 *      { action: "delete", ref } owner-deletes one item, then returns the list.
 *      { action: "mark-delivered", ref, deliveredAt? } sets deliveredAt and deleteAfter, then returns the list.
 *      { action: "purge" } deletes items past their delete-after date, then returns the list.
 *      { action: "part", ref, i } (fix #4) one 2 MiB part of a manuscript file, binary. The page joins the
 *        parts, checks the sha256 against the one recorded at upload, then saves the file.
 * Blobs list() is eventually consistent: a new item can take up to about a minute to appear in the
 * full list, but opening it by reference (?ref=QB-..., the link in the alert email) works at once.
 * After delete or mark-delivered the returned list is corrected so it never shows the stale copy.
 * Reads the same store studio-intake writes: "studio-intake" only when env QB_INTAKE_STORE="studio-intake"
 * and the host is quillbench.netlify.app; "studio-intake-preview" everywhere else.
 * Lambda-compatible handler.
 */
import { connectLambda, getStore } from "@netlify/blobs";
import {
  NOSTORE,
  uploadedFileHeaders,
  REF_RE,
  header,
  storeNameFor,
  json,
  ownerKeyOk,
  purgeExpired,
  getAndMaybePurge,
  removeSubmission,
  applyDelivered,
  isExpired,
  wasDeleted,
  PROD_STORE,
  PREVIEW_STORE,
  PREVIEW_HOST,
  hostOf,
} from "./lib/studio-intake-shared.mjs";

const MAX_ITEMS = 200;

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Quillbench order inbox</title>
<style>body{font:15px system-ui,sans-serif;margin:24px auto;max-width:760px;padding:0 16px;color:#1C1917;background:#F7F1EA}h1{font-size:22px}input,button{font:inherit;padding:8px 10px}button{background:#9B3B3B;color:#F7F1EA;border:0;border-radius:6px;cursor:pointer;margin:0 8px 0 0}.item{background:#fff;border:1px solid #e6ddd5;border-radius:8px;padding:12px 14px;margin:12px 0}.meta{color:#6b5f56;font-size:13px}dt{font-weight:600;margin-top:8px}dd{margin:2px 0 0;white-space:pre-wrap}#msg{color:#6b5f56}.actions{margin-top:10px}</style>
<h1>Quillbench order inbox</h1>
<p class="meta" id="store"></p>
<form id="f"><label>Owner key <input id="k" type="password" autocomplete="off" required></label> <button>Open inbox</button></form>
<p id="msg"></p><p class="meta" id="lag" hidden>New items can take up to a minute to show in this list. A link with ?ref=QB-... opens one item at once.</p><p><button id="purge" type="button" hidden>Run cleanup now</button></p><div id="list"></div>
<script>
const f=document.getElementById("f"),k=document.getElementById("k"),msg=document.getElementById("msg"),list=document.getElementById("list"),st=document.getElementById("store");
const params=new URLSearchParams(location.search);
function el(t,c,x){const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
async function api(body){
  const r=await fetch(location.pathname,{method:"POST",headers:{"x-owner-key":k.value,"content-type":"application/json"},body:JSON.stringify(body||{})});
  const data=await r.json().catch(function(){return {};});
  return {ok:r.ok,status:r.status,data:data};
}
function mb(n){return n>=1048576?(n/1048576).toFixed(2)+" MB":Math.max(1,Math.round(n/1024))+" KB"}
async function hex(buf){const d=await crypto.subtle.digest("SHA-256",buf);return Array.from(new Uint8Array(d)).map(function(b){return b.toString(16).padStart(2,"0");}).join("");}
async function download(it,out){
  const parts=[];
  for(let i=0;i<it.file.parts;i++){
    out.textContent="Downloading part "+(i+1)+" of "+it.file.parts+"...";
    const r=await fetch(location.pathname,{method:"POST",headers:{"x-owner-key":k.value,"content-type":"application/json"},body:JSON.stringify({action:"part",ref:it.ref,i:i})});
    if(!r.ok){out.textContent="Download failed ("+r.status+").";return;}
    parts.push(await r.arrayBuffer());
  }
  const blob=new Blob(parts,{type:it.file.mime});
  const h=await hex(await blob.arrayBuffer());
  const ok=h===it.file.sha256;
  out.textContent=(ok?"Checked: file matches what the buyer sent (sha256 ":"WARNING: file does not match what the buyer sent (sha256 ")+h.slice(0,16)+"...).";
  out.dataset.sha256=h;out.dataset.match=String(ok);
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=(it.fields&&it.fields.filename)||(it.ref+"."+it.file.ext);
  document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove();},5000);
}
function show(d){
  document.getElementById("lag").hidden=false;document.getElementById("purge").hidden=false;
  st.textContent="Store: "+d.store+" ("+d.count+" item"+(d.count===1?"":"s")+")";
  msg.textContent=d.count?"":"Nothing here yet.";
  list.textContent="";
  for(const it of (d.items||[])){
    const box=el("div","item");box.dataset.ref=it.ref;box.dataset.kind=it.kind||"";
    box.appendChild(el("strong",null,it.label+" \\u00b7 "+(it.book&&it.book.title||"(untitled)")));
    box.appendChild(el("div","meta","Ref "+it.ref+" \\u00b7 received "+new Date(it.receivedAt).toLocaleString("en-US",{timeZone:"America/Chicago"})+" CT \\u00b7 order "+(it.order&&it.order.pkg)+" \\u00b7 "+(it.mode==="preview-test"?"TEST (preview)":"paid order")+" \\u00b7 session \\u2026"+String(it.order&&it.order.sessionId||"").slice(-8)));
    if(it.buyer&&it.buyer.name) box.appendChild(el("div","meta","Buyer "+it.buyer.name));
    if(it.deliveredAt){
      box.appendChild(el("div","meta","Delivered "+new Date(it.deliveredAt).toLocaleString("en-US",{timeZone:"America/Chicago"})+" CT \\u00b7 delete after "+new Date(it.deleteAfter).toLocaleDateString("en-US",{timeZone:"America/Chicago"})));
    } else if(it.kind==="manuscript-upload"){
      box.appendChild(el("div","meta","Not marked delivered yet. Kept until 90 days after delivery, or deleted 1 year after upload if the order is never marked delivered"+(it.deleteAfter?" (on "+new Date(it.deleteAfter).toLocaleDateString("en-US",{timeZone:"America/Chicago"})+")":"")+", or until deleted."));
    } else {
      box.appendChild(el("div","meta","Not marked delivered yet. Kept until 1 year after delivery, or until deleted."));
    }
    const dl=el("dl");
    const isFile=it.kind==="manuscript-upload"&&it.file;
    const rows=isFile?[["File",it.fields.filename],["Type",it.fields.type],["Size",mb(it.fields.sizeBytes)+" ("+it.fields.sizeBytes+" bytes)"],["sha256",it.fields.sha256],["Notes",it.fields.notes||"none"]]:null;
    if(rows){for(const r of rows){dl.appendChild(el("dt",null,r[0]));dl.appendChild(el("dd",null,String(r[1])));}}
    else for(const [kk,v] of Object.entries(it.fields||{})){
      dl.appendChild(el("dt",null,kk));
      dl.appendChild(el("dd",null,typeof v==="object"?Object.entries(v).filter(function(x){return x[1];}).map(function(x){return x[0];}).join(", ")||"none":(v||"(blank)")));
    }
    box.appendChild(dl);
    const actions=el("div","actions");
    const out=el("p","meta");out.setAttribute("data-out","");
    if(isFile){
      const db=el("button",null,"Download file");db.type="button";db.dataset.act="download";
      db.addEventListener("click",function(){download(it,out);});
      actions.appendChild(db);
    }
    if(!it.deliveredAt){
      const md=el("button",null,"Mark delivered");
      md.type="button";md.dataset.act="delivered";
      md.addEventListener("click",async function(){
        const r=await api({action:"mark-delivered",ref:it.ref});
        if(!r.ok){msg.textContent="Couldn't mark delivered ("+r.status+").";return;}
        show(r.data);
      });
      actions.appendChild(md);
    }
    const del=el("button",null,"Delete");
    del.type="button";del.dataset.act="delete";
    del.addEventListener("click",async function(){
      if(!confirm("Delete this item? This cannot be undone.")) return;
      const r=await api({action:"delete",ref:it.ref});
      if(!r.ok){msg.textContent="Couldn't delete ("+r.status+").";return;}
      show(r.data);
    });
    actions.appendChild(del);
    box.appendChild(actions);
    box.appendChild(out);
    list.appendChild(box);
  }
}
document.getElementById("purge").addEventListener("click",async function(){
  const r=await api({action:"purge"});
  if(!r.ok){msg.textContent="Cleanup failed ("+r.status+").";return;}
  show(r.data);msg.textContent="Cleanup done: "+((r.data.purged||[]).length)+" past their keep date deleted.";
});
f.addEventListener("submit",async function(e){
  e.preventDefault();msg.textContent="Loading...";list.textContent="";
  const want=params.get("ref");
  const r=await api(want?{ref:want}:{});
  if(!r.ok){msg.textContent=r.status===401?"That key didn't match.":"Couldn't load the inbox ("+r.status+").";return;}
  show(r.data);
});
</script></html>`;

async function listItems(store, want) {
  if (want) {
    if (await wasDeleted(store, want)) return [];
    const rec = await getAndMaybePurge(store, want);
    return rec ? [rec] : [];
  }
  const { blobs } = await store.list({ prefix: "submissions/" });
  const items = [];
  for (const b of blobs.slice(0, 1000)) {
    const rec = await store.get(b.key, { type: "json" });
    if (!rec) continue;
    if (isExpired(rec)) {
      await removeSubmission(store, rec.ref);
      continue;
    }
    items.push(rec);
  }
  items.sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt)));
  return items.slice(0, MAX_ITEMS);
}

function testClockAllowed(event, name) {
  if (process.env.QB_INTAKE_TEST_BYPASS !== "on" || process.env.QB_INTAKE_STORE === PROD_STORE) return false;
  if (name !== PREVIEW_STORE) return false;
  return PREVIEW_HOST.test(hostOf(event));
}

async function filePart(store, ref, iRaw) {
  if (!ref) return json(400, { error: "Missing ref." });
  if (await wasDeleted(store, ref)) return json(410, { error: "File deleted." });
  const rec = await store.get(`submissions/${ref}.json`, { type: "json" });
  if (!rec || !rec.file) return json(404, { error: "Not found." });
  if (isExpired(rec)) return json(410, { error: "File past its keep date." });
  const i = Number(iRaw);
  if (!Number.isInteger(i) || i < 0 || i >= rec.file.parts) return json(400, { error: "Invalid part." });
  const ab = await store.get(`files/${ref}/${String(i).padStart(4, "0")}`, { type: "arrayBuffer" });
  if (!ab) return json(404, { error: "Part missing." });
  const filename = (rec.fields && rec.fields.filename) || (rec.file && rec.file.filename) || `${ref}.part`;
  return {
    statusCode: 200,
    headers: uploadedFileHeaders(filename),
    body: Buffer.from(ab).toString("base64"),
    isBase64Encoded: true,
  };
}

function parseBody(event) {
  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : String(event.body || "");
  try {
    const b = JSON.parse(raw || "{}");
    return b && typeof b === "object" && !Array.isArray(b) ? b : {};
  } catch {
    return {};
  }
}

export async function handler(event) {
  if (event.httpMethod === "GET") {
    return {
      statusCode: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
        ...NOSTORE,
      },
      body: PAGE,
    };
  }
  if (event.httpMethod !== "POST") return json(405, { error: "GET or POST only." });
  if (!process.env.QB_OWNER_INBOX_KEY) return json(503, { error: "Inbox not configured on this deploy." });
  if (!ownerKeyOk(header(event, "x-owner-key"))) {
    await new Promise((r) => setTimeout(r, 400));
    return json(401, { error: "Unauthorized." });
  }
  const body = parseBody(event);
  const action = typeof body.action === "string" ? body.action : "list";
  const want = typeof body.ref === "string" && REF_RE.test(body.ref) ? body.ref : "";

  connectLambda(event);
  const name = storeNameFor(event);
  const store = getStore(name);
  if (action === "part") return await filePart(store, want, body.i);
  const purged = await purgeExpired(store);
  let removedRef = "";
  let updated = null;

  if (action === "delete") {
    if (!want) return json(400, { error: "Missing ref." });
    const rec = await store.get(`submissions/${want}.json`, { type: "json" });
    if (!rec) return json(404, { error: "Already deleted or not found." });
    await removeSubmission(store, want, "owner");
    removedRef = want;
  } else if (action === "mark-delivered") {
    if (!want) return json(400, { error: "Missing ref." });
    const rec = await store.get(`submissions/${want}.json`, { type: "json" });
    if (!rec) return json(404, { error: "Already deleted or not found." });
    const when = typeof body.deliveredAt === "string" ? body.deliveredAt : undefined;
    applyDelivered(rec, when);
    await store.setJSON(`submissions/${want}.json`, rec);
    updated = rec;
  } else if (action === "purge") {
    // Already purged above at the real time. Preview-only test clock: with the test bypass on, a
    // preview host and the preview store, { testNow } re-runs the purge as if it were that time.
    if (typeof body.testNow === "string" && testClockAllowed(event, name)) {
      const t = Date.parse(body.testNow);
      if (Number.isFinite(t)) {
        // When ref is also set, only that one item is considered. A 1-year test clock must not
        // delete other preview test entries (Sarah, 3:30 PM CT Nov 11, 2026: they stay until live).
        if (want) {
          const rec = await store.get(`submissions/${want}.json`, { type: "json" });
          if (rec && isExpired(rec, t)) {
            await removeSubmission(store, want, "retention");
            purged.push(want);
          }
        } else {
          purged.push(...(await purgeExpired(store, t)));
        }
      }
    }
  } else if (action !== "list") {
    return json(400, { error: "Unknown action." });
  }

  let items = await listItems(store, action === "list" || action === "delete" || action === "mark-delivered" || action === "purge" ? (action === "list" ? want : "") : want);
  // Lists can lag behind writes; correct the list we return with what this request just did.
  const gone = new Set(purged);
  if (removedRef) gone.add(removedRef);
  items = items.filter((it) => !gone.has(it.ref));
  if (updated) {
    if (isExpired(updated)) {
      await removeSubmission(store, updated.ref, "retention");
      items = items.filter((it) => it.ref !== updated.ref);
      purged.push(updated.ref);
    } else {
      items = items.map((it) => (it.ref === updated.ref ? updated : it));
    }
  }
  return json(200, { store: name, count: items.length, items, purged });
}
