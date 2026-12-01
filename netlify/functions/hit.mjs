// Records one page view per request as its own blob (no read-modify-write races).
// No cookies. Stores path, event, referrer host, utm tags, and a daily salted
// visitor hash (IP + user agent + date + secret), never the IP itself.
// Handler style matches checkout-status so the function can run as a v1 lambda.
import { connectLambda, getStore } from "@netlify/blobs";
import { createHash, randomBytes } from "node:crypto";
import { publicOkBody, qbVerifyBody, storeName } from "./lib/hit-verify.mjs";

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|embedly|curl|wget|python/i;

function header(event, name) {
  const headers = event.headers || {};
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === want) return Array.isArray(v) ? v[0] : v;
  }
  return "";
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  };
}

function readBody(event) {
  let raw = event.body || "";
  if (event.isBase64Encoded && raw) {
    raw = Buffer.from(raw, "base64").toString("utf8");
  }
  return raw.slice(0, 2000);
}

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "POST only." });
  const ua = header(event, "user-agent") || "";
  if (BOT.test(ua) && !ua.includes("qb-verify")) {
    return { statusCode: 204, headers: { "Cache-Control": "no-store" }, body: "" };
  }
  let body = {};
  try {
    body = JSON.parse(readBody(event) || "{}");
  } catch {
    return json(400, { error: "Invalid JSON." });
  }
  const path = String(body.p || "/").slice(0, 120);
  const EVENTS = new Set(["checkout_click", "tool_generate", "tool_copy", "tool_to_cover", "tool_email"]);
  const ev = EVENTS.has(body.e) ? body.e : "view";
  let refHost = "";
  try {
    refHost = body.r ? new URL(body.r).hostname.replace(/^www\./, "") : "";
  } catch {}
  const q = new URLSearchParams(String(body.q || ""));
  // Store each standard UTM field on its own. Earlier code put content OR
  // campaign into c, which dropped the campaign (e.g. bp-pro-nov9-20) whenever
  // utm_content was also set. New hits: s=source, m=medium, c=campaign, n=content.
  const utm = {
    s: (q.get("utm_source") || "").slice(0, 40),
    m: (q.get("utm_medium") || "").slice(0, 40),
    c: (q.get("utm_campaign") || "").slice(0, 40),
    n: (q.get("utm_content") || "").slice(0, 40),
  };
  const now = new Date();
  const day = now.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const ip = header(event, "x-nf-client-connection-ip") || header(event, "x-forwarded-for") || "";
  const salt = process.env.VISITS_STATS_KEY || "qb";
  const v = createHash("sha256").update(`${salt}|${day}|${ip}|${ua}`).digest("hex").slice(0, 16);
  const test = ua.includes("qb-verify") || path.startsWith("/__");
  const rec = { t: now.toISOString(), p: path, e: ev, ref: refHost, utm, v, test };
  const key = `hits/${day}/${now.getTime()}-${randomBytes(4).toString("hex")}`;
  const store = storeName(event);
  // connectLambda wires the Lambda-compat event's blobs context into getStore.
  // No personal access token (same pattern as cloud-save-library).
  connectLambda(event);
  await getStore(store).setJSON(key, rec);
  if (ua.includes("qb-verify")) return json(200, qbVerifyBody(event, store, key));
  return json(200, publicOkBody(event, { store }));
}
export { qbVerifyBody };
