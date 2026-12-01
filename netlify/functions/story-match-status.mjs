/**
 * Read-only Story Match status for Cover Check first-5.
 * GET /.netlify/functions/story-match-status
 * Preview hosts may pass ?fixture=4|5|6|err for proof.
 * Fail closed: paid===0 / non-OK / missing key / Stripe errors → caller keeps Story Match hidden.
 */
import Stripe from "stripe";
import {
  STORY_MATCH_CAP,
  fromFixture,
  isCoverCheckSession,
  storyMatchStartMs,
  summarizePaid,
} from "./lib/story-match-core.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function isPreviewHost(host) {
  return /--quillbench\.netlify\.app$/i.test(host) || /localhost|127\.0\.0\.1/i.test(host);
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response("", { status: 204, headers: CORS });
  if (req.method !== "GET" && req.method !== "HEAD") {
    return json(405, { error: "Method not allowed. Use GET." });
  }

  const url = new URL(req.url);
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  const fixture = url.searchParams.get("fixture");

  if (fixture != null && isPreviewHost(host)) {
    const data = fromFixture(fixture);
    if (!data) return json(503, { error: "fixture error", open: false, preview: true });
    return json(200, { ...data, preview: true, fixture: Number(fixture) || 0 });
  }

  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return json(503, { error: "Story Match status unavailable.", open: false });

  try {
    const stripe = new Stripe(key);
    const start = storyMatchStartMs();
    let paid = 0;
    let starting_after = undefined;
    // Paginate recent paid sessions; stop once we pass STORY_MATCH_START.
    for (let page = 0; page < 10; page++) {
      const list = await stripe.checkout.sessions.list({
        limit: 100,
        status: "complete",
        starting_after,
        expand: ["data.line_items"],
      });
      if (!list.data.length) break;
      for (const session of list.data) {
        const createdMs = (session.created || 0) * 1000;
        if (createdMs < start) {
          // sessions are newest-first; older than start means we can stop
          return json(200, summarizePaid(paid));
        }
        if (isCoverCheckSession(session)) paid += 1;
        if (paid >= STORY_MATCH_CAP) return json(200, summarizePaid(paid));
      }
      if (!list.has_more) break;
      starting_after = list.data[list.data.length - 1].id;
    }
    return json(200, summarizePaid(paid));
  } catch {
    return json(503, { error: "Story Match status unavailable.", open: false });
  }
};
