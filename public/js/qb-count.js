/* Quillbench visit counter: no cookies and nothing saved in your browser. Sends the page, referrer and campaign tags; the server keeps a one-day visitor code, never the IP address. Details: /privacy */
(function () {
  try {
    if (/bot|crawl|spider|slurp|headless|lighthouse|preview/i.test(navigator.userAgent)) return;
    // Our own automated browser checks (Playwright etc.) set navigator.webdriver; skip them so they stop
    // counting as visitors and checkout clicks. Probes that must log a hit send the qb-verify user agent.
    if (navigator.webdriver && navigator.userAgent.indexOf("qb-verify") === -1) return;
    var send = function (e, p) {
      var d = JSON.stringify({ p: p || location.pathname, q: location.search.slice(0, 200), r: document.referrer.slice(0, 200), e: e || "view" });
      if (navigator.sendBeacon) navigator.sendBeacon("/.netlify/functions/hit", new Blob([d], { type: "text/plain" }));
      else fetch("/.netlify/functions/hit", { method: "POST", body: d, keepalive: true });
    };
    send("view");
    // Checkout clicks: every buy button counts, not only #buy. Covers #buy, #buy-top,
    // any element marked data-qb-checkout, and every link to a Stripe Payment Link.
    // Add-ons (data-qb-checkout="print-wrap") are logged as <page>/print-wrap so they
    // don't count as the page's main offer.
    document.addEventListener("click", function (ev) {
      var el = ev.target && ev.target.closest && ev.target.closest("#buy,#buy-top,[data-qb-checkout],a[href^='https://buy.stripe.com/']");
      if (!el || el.disabled) return;
      var extra = el.getAttribute("data-qb-checkout");
      var p = location.pathname;
      if (extra) p = p.replace(/\/?$/, "/") + extra;
      send("checkout_click", p);
    }, true);
    window.__qbCount = send;
  } catch (e) {}
})();
