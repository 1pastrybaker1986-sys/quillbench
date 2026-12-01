/**
 * Store name for the daily order-status-purge job.
 * Evaluates ordersStoreName / isLiveHost on every call so those helpers stay in
 * the order-status-purge bundle (r1 go-live left that digest unchanged because
 * the bundler dropped them). A production deploy always purges the live store,
 * even when a scheduled invoke has no Host. Preview and branch deploys follow
 * the same host rule as lookup and checkout.
 */
import { ORDERS_STORE_LIVE, ORDERS_STORE_NONLIVE } from "./orders-store-name.mjs";
import { isLiveHost } from "./live-hosts.mjs";

export function hostOfPurgeEvent(event) {
  const h = (event && event.headers) || {};
  const v = h["x-forwarded-host"] || h["X-Forwarded-Host"] || h.host || h.Host || "";
  return String(v).toLowerCase().split(",")[0].trim();
}

export function ordersStoreNameForPurge(host) {
  return isLiveHost(host) ? ORDERS_STORE_LIVE : ORDERS_STORE_NONLIVE;
}

export function purgeStoreName(event) {
  const host = hostOfPurgeEvent(event);
  const fromHost = ordersStoreNameForPurge(host);
  const live = isLiveHost(host);
  return process.env.CONTEXT === "production" || live ? ORDERS_STORE_LIVE : fromHost;
}
