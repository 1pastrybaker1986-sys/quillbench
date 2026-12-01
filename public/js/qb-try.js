/* Quillbench cover try-it (preview). Everything runs in this browser tab. The picked image is drawn to small canvases and is never
   uploaded, stored or sent anywhere: no fetch, no XHR, no beacon, no cookies, no storage. General signals only, not a critique. */
(function () {
  var d = document, root = d.documentElement;
  var tool = d.getElementById("qbt-tool");
  if (!tool || !window.FileReader || !d.createElement("canvas").getContext) return;
  var pick = d.getElementById("qbt-pick"), out = d.getElementById("qbt-out"), file = d.getElementById("qbt-file"),
      drop = d.getElementById("qbt-drop"), demo = d.getElementById("qbt-demo"), rows = d.getElementById("qbt-rows"),
      again = d.getElementById("qbt-again"), err = d.getElementById("qbt-err"), thumbs = d.getElementById("qbt-thumbs");
  var DEMO = "/samples/edens-fall-front-published-480.jpg";
  var OKTYPE = /^image\/(jpeg|png|webp)$/;
  tool.hidden = false; root.classList.add("qbt-ready");

  function shrink(img, w) { /* step down by halves for a clean small copy */
    var iw = img.naturalWidth, ih = img.naturalHeight, h = Math.max(8, Math.min(Math.round(w * ih / iw), w * 3));
    var src = img, sw = iw, sh = ih;
    while (sw / 2 > w) {
      var c0 = d.createElement("canvas"); c0.width = Math.round(sw / 2); c0.height = Math.round(sh / 2);
      var x0 = c0.getContext("2d"); x0.fillStyle = "#fff"; x0.fillRect(0, 0, c0.width, c0.height); x0.imageSmoothingQuality = "high";
      x0.drawImage(src, 0, 0, c0.width, c0.height); src = c0; sw = c0.width; sh = c0.height;
    }
    var c = d.createElement("canvas"); c.width = w; c.height = h;
    var x = c.getContext("2d", { willReadFrequently: true }); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.imageSmoothingQuality = "high";
    x.drawImage(src, 0, 0, w, h);
    return { c: c, w: w, h: h };
  }
  function lum(s) {
    var px = s.c.getContext("2d").getImageData(0, 0, s.w, s.h).data, L = new Float32Array(s.w * s.h);
    for (var i = 0, j = 0; i < px.length; i += 4, j++) L[j] = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
    return L;
  }
  function spread(L, w, y0, y1) { /* 5th to 95th percentile of brightness in rows y0..y1 */
    var bins = new Uint32Array(256), n = 0;
    for (var y = y0; y < y1; y++) for (var x = 0; x < w; x++) { bins[Math.min(255, Math.round(L[y * w + x] * 255))]++; n++; }
    if (!n) return 0;
    var a = 0, lo = 0, hi = 255, acc = 0;
    for (a = 0; a < 256; a++) { acc += bins[a]; if (acc >= n * 0.05) { lo = a; break; } }
    acc = 0; for (a = 255; a >= 0; a--) { acc += bins[a]; if (acc >= n * 0.05) { hi = a; break; } }
    return Math.max(0, (hi - lo) / 255);
  }
  function fineDetail(L, w, h, sp) { /* how much detail is finer than a 3 pixel block, relative to overall contrast */
    var tot = 0, n = 0;
    for (var by = 0; by + 3 <= h; by += 3) for (var bx = 0; bx + 3 <= w; bx += 3) {
      var m = 0, k, q;
      for (k = 0; k < 3; k++) for (q = 0; q < 3; q++) m += L[(by + k) * w + bx + q];
      m /= 9;
      for (k = 0; k < 3; k++) for (q = 0; q < 3; q++) tot += Math.abs(L[(by + k) * w + bx + q] - m);
      n += 9;
    }
    return n ? (tot / n) / Math.max(sp, 0.08) : 0;
  }
  function edgeMean(L, w, h) {
    var e = Math.max(1, Math.round(Math.min(w, h) * 0.04)), s = 0, n = 0;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (x < e || y < e || x >= w - e || y >= h - e) { s += L[y * w + x]; n++; }
    return n ? s / n : 0;
  }
  function analyse(img) {
    var iw = img.naturalWidth, ih = img.naturalHeight, r = [];
    var s = shrink(img, 100), L = lum(s), sp = spread(L, s.w, 0, s.h);
    var t3 = Math.floor(s.h / 3);
    var top = spread(L, s.w, 0, t3), bot = spread(L, s.w, s.h - t3, s.h), mid = spread(L, s.w, t3, s.h - t3);
    var s2 = shrink(img, 120), L2 = lum(s2), sp2 = spread(L2, s2.w, 0, s2.h), fd = fineDetail(L2, s2.w, s2.h, sp2);
    var edge = edgeMean(L, s.w, s.h), asp = ih / iw, longSide = Math.max(iw, ih);
    /* 1 contrast at small size */
    if (sp >= 0.5) r.push(["good", "Good sign", "Contrast.", "Strong light and dark areas, so the cover still has shape at thumbnail size."]);
    else if (sp >= 0.32) r.push(["note", "Worth noting", "Contrast.", "Medium contrast. At thumbnail size the lighter parts may soften."]);
    else r.push(["look", "Worth a look", "Contrast.", "Light and dark are close together, so much of the cover may blend at thumbnail size."]);
    /* 2 fine detail */
    if (fd <= 0.2) r.push(["good", "Good sign", "Small size.", "Mostly large shapes, which tend to stay clear when the cover is shrunk."]);
    else if (fd <= 0.34) r.push(["note", "Worth noting", "Small size.", "Some fine detail. Large lettering should survive; small lettering may not."]);
    else r.push(["look", "Worth a look", "Small size.", "A lot of fine detail. Much of it can disappear when the cover is shrunk."]);
    /* 3 where titles usually sit */
    var best = Math.max(top, bot);
    if (best >= 0.38) r.push(["good", "Good sign", "Title areas.", "The top or bottom third, where titles usually sit, has strong light and dark contrast."]);
    else r.push(["look", "Worth a look", "Title areas.", "The top and bottom thirds are low in contrast. A title there may be hard to read when small."]);
    /* 4 shape and size */
    var shapeOk = asp >= 1.45 && asp <= 1.8, sizeOk = longSide >= 1600;
    var txt = shapeOk ? "Shape suits ebook stores (about 1:1.6)." : "Shape is " + (asp < 1 ? "wide" : asp < 1.45 ? "squarer than" : "taller than") + (asp < 1 ? "." : " the usual ebook shape of about 1:1.6.");
    txt += " File is " + iw + " by " + ih + " pixels" + (sizeOk ? "." : "; 1600 by 2560 is common.");
    if (edge > 0.9) txt += " Very light edges can blend into a white store page.";
    r.push([shapeOk && sizeOk && edge <= 0.9 ? "good" : "note", shapeOk && sizeOk && edge <= 0.9 ? "Good sign" : "Worth noting", "Shape and size.", txt]);
    return r;
  }
  function paint(img) {
    var small = window.innerWidth < 760 || window.innerHeight < 640, tiny = window.innerHeight < 620;
    var specs = small ? [["Phone list", 40], ["Store thumbnail", 68], ["Larger", 100]] : [["Phone list", 56], ["Store thumbnail", 96], ["Larger", 160]];
    if (tiny) specs = specs.slice(0, 2);
    thumbs.textContent = "";
    var asp = img.naturalHeight / img.naturalWidth;
    specs.forEach(function (sp) {
      var h = sp[1], w = Math.max(24, Math.min(Math.round(h / asp), 200));
      var f = d.createElement("figure"), c = d.createElement("canvas"), cap = d.createElement("figcaption");
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + "px"; c.style.height = h + "px";
      c.setAttribute("role", "img"); c.setAttribute("aria-label", sp[0] + " size preview of your cover");
      var x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high";
      var sh = shrink(img, Math.max(8, c.width)); x.drawImage(sh.c, 0, 0, c.width, c.height);
      cap.textContent = sp[0]; f.appendChild(c); f.appendChild(cap); thumbs.appendChild(f);
    });
  }
  function show(img) {
    err.hidden = true;
    var res;
    try { res = analyse(img); paint(img); } catch (e) { fail("That image could not be read. Try a JPG, PNG or WebP."); return; }
    rows.textContent = "";
    res.forEach(function (r) {
      var li = d.createElement("li"); li.className = "qbt-row " + r[0];
      var chip = d.createElement("span"); chip.className = "qbt-chip"; chip.textContent = r[1];
      var body = d.createElement("span"), st = d.createElement("strong"); st.textContent = r[2] + " "; body.appendChild(st); body.appendChild(d.createTextNode(r[3]));
      li.appendChild(chip); li.appendChild(body); rows.appendChild(li);
    });
    pick.hidden = true; out.hidden = false;
  }
  function fail(m) { err.textContent = m; err.hidden = false; pick.hidden = false; out.hidden = true; }
  function loadUrl(url, revoke) {
    var img = new Image();
    img.onload = function () { if (revoke) URL.revokeObjectURL(url); if (!img.naturalWidth) { fail("That image could not be read."); return; } show(img); };
    img.onerror = function () { if (revoke) URL.revokeObjectURL(url); fail("That file could not be opened as an image. Try a JPG, PNG or WebP."); };
    img.src = url;
  }
  function handle(f) {
    if (!f) return;
    if (!OKTYPE.test(f.type)) { fail("Please choose a JPG, PNG or WebP image."); return; }
    if (f.size > 25 * 1024 * 1024) { fail("That file is over 25 MB. Try a smaller copy."); return; }
    loadUrl(URL.createObjectURL(f), true);
  }
  file.addEventListener("change", function () { handle(file.files && file.files[0]); file.value = ""; });
  ["dragenter", "dragover"].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.add("is-over"); }); });
  ["dragleave", "drop"].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.remove("is-over"); }); });
  drop.addEventListener("drop", function (e) { handle(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); });
  demo.addEventListener("click", function () { loadUrl(DEMO, false); });
  again.addEventListener("click", function () { out.hidden = true; pick.hidden = false; err.hidden = true; });
  // After a result, surface Cover Check as the paid next step (same path as Shelf Test / quiz).
  (function ensureCheckCta() {
    var actions = out && out.querySelector(".qbt-actions");
    if (!actions || actions.querySelector("[data-cta='try_result_cover_check']")) return;
    var a = d.createElement("a");
    a.className = "qbt-btn qbt-btn-check";
    a.href = "/pricing/cover-check/";
    a.setAttribute("data-cta", "try_result_cover_check");
    a.textContent = "Get Cover Check, $29";
    actions.appendChild(a);
  })();
  window.__qbt = 1;
})();
