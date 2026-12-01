/**
 * Orders store names for plan #11. This is the ONLY file that differs between the preview
 * pack and the go-live pack for the orders store.
 * GO-LIVE pack: the live host uses the production store; every other host (deploy permalinks,
 * branch deploys) uses a separate non-live store, the same split studio-intake uses.
 */
export const ORDERS_STORE_LIVE = "quillbench-orders";
export const ORDERS_STORE_NONLIVE = "quillbench-orders-preview";
