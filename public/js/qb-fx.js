/* Quillbench soft reveal (preview). Only below-the-fold blocks are touched, only opacity and transform change, and everything is
   shown after 4 seconds, on print, and when the visitor prefers reduced motion. No cookies, no storage, no network. */
(function () {
  var d = document, w = window;
  try {
    if (!("IntersectionObserver" in w) || (w.matchMedia && w.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    if (d.querySelector('script[src*="qb-motion"],link[href*="qb-motion"]')) return; /* those pages already have a reveal */
    var sel = "h2,figure,.box,.qb-price-card,details,table,.ba,.samples>*,.pf-pub";
    var all = [].slice.call(d.querySelectorAll(sel)).filter(function (el) {
      if (el.closest("[hidden],nav,.qb-site-nav,.qbx,dialog") || el.querySelector("h1")) return false;
      if (el.parentElement && el.parentElement.closest(sel)) return false; /* outermost only */
      var r = el.getBoundingClientRect();
      return r.top > (w.innerHeight || 700) + 40;
    });
    if (!all.length) return;
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.05 });
    all.forEach(function (el, i) { el.classList.add("qbfx-r"); el.style.setProperty("--d", (i % 3) * 70 + "ms"); io.observe(el); });
    setTimeout(function () { all.forEach(function (el) { el.classList.add("in"); }); }, 4000);
    w.addEventListener("beforeprint", function () { all.forEach(function (el) { el.classList.add("in"); }); });
  } catch (e) { /* the page simply stays static */ }
})();
