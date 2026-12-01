/* Quillbench before and after slider (preview). Moves a CSS variable only. No network, cookies or storage. */
(function () {
  var d = document, reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  [].forEach.call(d.querySelectorAll("[data-qbf-ba]"), function (el) {
    var r = el.querySelector("input[type=range]"), f = el.querySelector(".qbf-ba-frame");
    if (!r || !f) return;
    function set(v) { el.style.setProperty("--p", v + "%"); r.setAttribute("aria-valuetext", Math.round(v) + " percent before cover"); }
    r.addEventListener("input", function () { set(r.value); });
    set(r.value);
    if (reduce || !("IntersectionObserver" in window)) return;
    var done = false, io = new IntersectionObserver(function (es) {
      if (done || !es[0].isIntersecting) return; done = true; io.disconnect();
      var t0 = null;
      function step(ts) {
        if (!t0) t0 = ts; var k = Math.min(1, (ts - t0) / 1800), v = 50 + Math.sin(k * Math.PI * 2) * -32 * (1 - k * 0.35);
        if (k >= 1) v = 50; if (d.activeElement === r || r.__touched) return; r.value = Math.round(v); set(v); if (k < 1) requestAnimationFrame(step);
      }
      setTimeout(function () { requestAnimationFrame(step); }, 400);
    }, { threshold: 0.6 });
    ["pointerdown", "keydown", "touchstart"].forEach(function (n) { r.addEventListener(n, function () { r.__touched = true; }, { passive: true }); });
    io.observe(f);
  });
})();
