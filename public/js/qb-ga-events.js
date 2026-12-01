/* Quillbench GA4 events. GA itself only loads on quillbench.app and quillbench.netlify.app (see the tag in each page head).
   view_item      : on load of each offer page (/pricing/cover/, /pricing/cover-check/, /pricing/bundle/, /pricing/cover-brief-method/)
   cta_click      : any element with data-cta
   begin_checkout : any click to a Stripe Payment Link (buy.stripe.com), the JS buy buttons (#buy, #buy-top)
                    on /pricing/cover/ and /pricing/bundle/, and the app's Buy Cover Design / Get Studio Bundle checkout buttons (<button> only)
   purchase       : window.qbPurchase(pkg, sessionId), called by the thank-you pages only after the server
                    confirms a paid Stripe session; nothing is stored in the browser.
   In GA4 Admin > Data display > Events, mark begin_checkout and purchase as Key events. */
(function () {
  var OFFERS = { // list prices (USD), as shown on the live pricing pages
    "cover-design": { value: 99, item: "Cover Design" },
    "cover-check": { value: 29, item: "Cover Check" },
    "studio-bundle": { value: 499, item: "Studio Bundle" },
    "cover-brief-method": { value: 19, item: "Cover Brief Method" },
    "print-wrap": { value: 59, item: "Print Wrap" }
  };
  var LINKS = { // Stripe Payment Link -> offer
    "https://buy.stripe.com/dRm8wHeKigs53SH1DFfbq03": "cover-check",
    "https://buy.stripe.com/fZu5kvau25NrfBp6XZfbq04": "print-wrap",
    "https://buy.stripe.com/5kQ8wH0Tsgs52ODcijfbq05": "cover-brief-method"
  };
  var PAGES = { // offer page path -> offer
    "/pricing/cover/": "cover-design",
    "/pricing/cover-check/": "cover-check",
    "/pricing/bundle/": "studio-bundle",
    "/pricing/cover-brief-method/": "cover-brief-method"
  };
  var APP_BUTTONS = { "Buy Cover Design $99": "cover-design", "Get Studio Bundle $499": "studio-bundle" };
  function ok() { return typeof window.gtag === "function"; }
  function params(id, extra) {
    var o = OFFERS[id] || { value: 0, item: "unknown" };
    var p = { currency: "USD", value: o.value, items: [{ item_id: id || "unknown", item_name: o.item, price: o.value, quantity: 1 }], page_path: location.pathname };
    for (var k in extra) p[k] = extra[k];
    return p;
  }
  function begin(id, how) { if (ok()) window.gtag("event", "begin_checkout", params(id, { link_url: how, transport_type: "beacon" })); }
  var path = location.pathname.replace(/\/?$/, "/");
  if (PAGES[path] && ok()) window.gtag("event", "view_item", params(PAGES[path]));
  document.addEventListener("click", function (e) {
    if (!ok()) return;
    var a = e.target.closest && e.target.closest("a,button");
    if (!a || a.disabled) return;
    var cta = a.getAttribute("data-cta");
    if (cta) window.gtag("event", "cta_click", { cta_id: cta, link_url: a.href || "", page_path: location.pathname });
    var href = (a.href || "").split("?")[0];
    if (href.indexOf("https://buy.stripe.com/") === 0) { begin(LINKS[href], href); return; }
    if (a.tagName === "BUTTON" && (a.id === "buy" || a.id === "buy-top") && PAGES[path]) { begin(PAGES[path], "create-checkout-session"); return; }
    if (path.indexOf("/app/") === 0 && a.tagName === "BUTTON") { // app checkout buttons are <button>; same-text <a> links only open /pricing/cover/
      var t = (a.textContent || "").replace(/\s+/g, " ").trim();
      if (APP_BUTTONS[t]) begin(APP_BUTTONS[t], "app");
    }
  }, true);
  var sent = {};
  window.qbPurchase = function (pkg, sid) {
    try {
      if (!ok() || !OFFERS[pkg] || !sid) return;
      var tid = String(sid).slice(-16); // GA4 also drops repeat purchases with the same transaction_id
      if (sent[tid]) return;
      sent[tid] = 1;
      window.gtag("event", "purchase", params(pkg, { transaction_id: tid }));
    } catch (e) {}
  };
  // A thank-you page that confirmed payment before this file loaded leaves its call in qbPQ.
  (window.qbPQ || []).forEach(function (x) { window.qbPurchase(x[0], x[1]); });
  window.qbPQ = [];
})();
