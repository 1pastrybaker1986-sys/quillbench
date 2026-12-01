/* Quillbench Cover File Check, v1 preview (Nov 20, 2026).
 *
 * PRIVACY: every file is read with FileReader / ArrayBuffer inside this page. Nothing here
 * calls fetch, XMLHttpRequest, sendBeacon or a form submit with file data, file names or
 * measurements. pdf.js and the TIFF reader are self-hosted under ./vendor/ (same origin).
 *
 * SPEC SOURCES (KDP's own help pages, fetched Nov 20, 2026 by Quillbench Lead; no figures
 * were taken from other checkers):
 *  [E]  KDP ebook cover:  https://kdp.amazon.com/en_US/help/topic/G200645690
 *       TIFF or JPEG; ideal 2,560 h x 1,600 w; best quality 2,500 h; min 1,000 h x 625 w;
 *       max 10,000 either side; ideal h/w ratio at least 1.6:1; under 50MB; RGB without
 *       color separation; light covers: "narrow (3-4 pixel) border in medium gray".
 *  [P]  Create a Paperback Cover: https://kdp.amazon.com/en_US/help/topic/G201953020
 *       single PDF (back + spine + front as one image); 650MB won't convert, 40MB or less
 *       recommended; bleed 0.125 in top, bottom, outside; Cover Width = Bleed + Back + Spine
 *       + Front + Bleed; Cover Height = Bleed + Trim Height + Bleed; spine: white x 0.002252,
 *       cream x 0.0025, premium color x 0.002347, standard color x 0.002252; spine text
 *       "at least 79 pages" (intro, layout item 6, Adding text) and "more than 79 pages"
 *       (Spine text section); 0.0625 in between spine text and spine edge; allow 0.0625 in
 *       variance either side of fold lines; front/back text at least 0.125 in inside trim;
 *       images 300 DPI; CMYK recommended; no spot colors; don't mix color spaces; embed
 *       fonts; flatten transparencies; no crop marks; remove file security; 7 pt minimum.
 *  [S]  Paperback Submission Guidelines: https://kdp.amazon.com/en_US/help/topic/G201857950
 *       same cover-size equations; groundwood x 0.00235; "Color paper" x 0.002347; content
 *       not meant to be trimmed at least 0.25 in from the outside cover edge; page count is
 *       rounded up to an even number; min 24 pages; per-trim page limits table (US).
 *  [F]  Fix Paperback and Hardcover Formatting Issues (Print Previewer):
 *       https://kdp.amazon.com/en_US/help/topic/G201834260
 *       "Book has fewer than 79 pages and can't have text on the spine"; cover must fit on
 *       one page; no white space around the edges; text inside the safe zone.
 *
 * Spine-text rule used here: KDP rounds the page count up to an even number [S], so an
 * entered 79 becomes 80. At 80+ both KDP wordings allow spine text; at 78 or fewer both say
 * no. The tool shows KDP's two wordings so the author sees the source.
 */
(function () {
  "use strict";
  var SRC = {
    ebook: "https://kdp.amazon.com/en_US/help/topic/G200645690",
    cover: "https://kdp.amazon.com/en_US/help/topic/G201953020",
    guide: "https://kdp.amazon.com/en_US/help/topic/G201857950",
    fix: "https://kdp.amazon.com/en_US/help/topic/G201834260"
  };
  var BLEED = 0.125;              // [P] [S]
  var SAFE_FROM_EDGE = 0.25;      // [S] 0.125 bleed + 0.125 inside trim [P]
  var SPINE_TEXT_GAP = 0.0625;    // [P] [S]
  var FOLD_VARIANCE = 0.0625;     // [P] [S]
  var SPINE_TEXT_MIN_PAGES = 80;  // see header note: >79 [P][S], rounded to even [S]
  var SIZE_TOL_IN = 0.01;         // Quillbench measuring tolerance (not a KDP figure)
  // Paper: spine inches per page, and which column of the KDP page-limit table it uses.
  var PAPERS = {
    "bw-white":    { label: "Black ink, white paper", per: 0.002252, col: 0, min: 24, src: "cover" },
    "bw-cream":    { label: "Black ink, cream paper", per: 0.0025, col: 1, min: 24, src: "cover" },
    "bw-ground":   { label: "Black ink, groundwood paper", per: 0.00235, col: 2, min: 24, src: "guide" },
    "std-color":   { label: "Standard color ink, white paper", per: 0.002252, col: 3, min: 72, src: "cover" },
    "prem-color":  { label: "Premium color ink, white paper", per: 0.002347, col: 4, min: 24, src: "cover" }
  };
  // [S] US trim table, max pages per paper column: white, cream, groundwood, standard color, premium color.
  var L1 = [828, 776, 812, 600, 828], L2 = [800, 750, 784, 600, 800], L3 = [590, 550, 578, 600, 590];
  var TRIMS = [
    ["5x8", 5, 8, L1], ["5.06x7.81", 5.06, 7.81, L1], ["5.25x8", 5.25, 8, L1], ["5.5x8.5", 5.5, 8.5, L1],
    ["6x9", 6, 9, L1], ["6.14x9.21", 6.14, 9.21, L1], ["6.69x9.61", 6.69, 9.61, L1], ["7x10", 7, 10, L1],
    ["7.44x9.69", 7.44, 9.69, L1], ["7.5x9.25", 7.5, 9.25, L1], ["8x10", 8, 10, L1],
    ["8.25x6", 8.25, 6, L2], ["8.25x8.25", 8.25, 8.25, L2], ["8.5x8.5", 8.5, 8.5, L3], ["8.5x11", 8.5, 11, L3]
  ];
  var THUMB_HEIGHTS = [300, 150, 100, 60];
  var MAX_BYTES = 100 * 1024 * 1024;

  var $ = function (id) { return document.getElementById(id); };
  var state = { mode: "ebook", file: null, front: null, titleBox: null, report: [] };

  function r4(x) { return (Math.round(x * 10000) / 10000).toString(); }
  function r3(x) { return (Math.round(x * 1000) / 1000).toString(); }
  function mb(b) { return (b / 1048576).toFixed(1) + " MB"; }
  function fmtInt(n) { return Math.round(n).toLocaleString("en-US"); }
  function link(key, text) { return '<a href="' + SRC[key] + '" target="_blank" rel="noopener">' + (text || "KDP source") + "</a>"; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  /* ---------- book settings ---------- */
  function fillSelects() {
    var t = $("trim");
    TRIMS.forEach(function (tr) {
      var o = document.createElement("option");
      o.value = tr[0]; o.textContent = tr[1] + " × " + tr[2] + " in";
      if (tr[0] === "6x9") o.selected = true;
      t.appendChild(o);
    });
    var p = $("paper");
    Object.keys(PAPERS).forEach(function (k) {
      var o = document.createElement("option"); o.value = k; o.textContent = PAPERS[k].label; p.appendChild(o);
    });
  }
  function settings() {
    var tr = TRIMS.filter(function (x) { return x[0] === $("trim").value; })[0];
    var paper = PAPERS[$("paper").value];
    var entered = parseInt($("pages").value, 10) || 0;
    var pages = entered + (entered % 2);   // [S] rounded up to even
    var maxP = tr[3][paper.col];
    var spine = pages * paper.per;
    var fullW = BLEED + tr[1] + spine + tr[1] + BLEED, fullH = BLEED + tr[2] + BLEED;
    return {
      trim: tr, trimW: tr[1], trimH: tr[2], paperKey: $("paper").value, paper: paper,
      entered: entered, pages: pages, minP: paper.min, maxP: maxP,
      pagesOk: pages >= paper.min && pages <= maxP,
      spine: spine, fullW: fullW, fullH: fullH,
      spineText: pages >= SPINE_TEXT_MIN_PAGES
    };
  }
  function renderNumbers() {
    var s = settings(), el = $("numbers");
    var h = "";
    if (!s.entered) { el.innerHTML = '<p class="small">Enter your page count to see your spine and full cover size.</p>'; return; }
    if (!s.pagesOk) {
      h += '<p class="flag fix"><b>Fix</b> KDP accepts ' + s.minP + " to " + s.maxP + " pages for " + esc(s.paper.label.toLowerCase()) + " at this trim (" + link("guide", "Paperback Submission Guidelines") + ").</p>";
    }
    h += "<dl class='nums'>";
    h += "<dt>Page count KDP will use</dt><dd>" + s.pages + (s.pages !== s.entered ? " (KDP rounds " + s.entered + " up to an even number)" : "") + "</dd>";
    h += "<dt>Spine width</dt><dd>" + s.pages + " × " + s.paper.per + " in = <b>" + r4(s.spine) + " in</b></dd>";
    h += "<dt>Full cover with bleed</dt><dd><b>" + r4(s.fullW) + " × " + r4(s.fullH) + " in</b></dd>";
    h += "<dt>Pixels at 300 DPI</dt><dd>" + fmtInt(Math.ceil(s.fullW * 300)) + " × " + fmtInt(Math.ceil(s.fullH * 300)) + " px</dd>";
    h += "<dt>Spine text</dt><dd>" + (s.spineText
      ? "<b>Allowed.</b> Keep it at least 0.0625 in from each spine edge."
      : "<b>Not allowed.</b> KDP only prints spine text above 79 pages. Keep the spine plain.") + "</dd>";
    h += "</dl>";
    h += '<p class="small">Formula and paper factors from KDP\'s ' + link(s.paper.src, s.paper.src === "guide" ? "Paperback Submission Guidelines" : "Create a Paperback Cover") + " page, checked Nov 20, 2026.</p>";
    el.innerHTML = h;
  }

  /* ---------- file reading ---------- */
  function readBuf(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(fr.error); };
      fr.readAsArrayBuffer(file);
    });
  }
  function sniff(u8) {
    if (u8[0] === 0xFF && u8[1] === 0xD8) return "jpeg";
    if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return "png";
    if ((u8[0] === 0x49 && u8[1] === 0x49 && u8[2] === 42) || (u8[0] === 0x4D && u8[1] === 0x4D && u8[3] === 42)) return "tiff";
    if (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) return "pdf";
    return "other";
  }
  // JPEG: components (4 = CMYK), JFIF / EXIF-less density.
  function jpegInfo(u8) {
    var i = 2, out = { comps: null, dpi: null, adobe: false };
    while (i < u8.length - 9) {
      if (u8[i] !== 0xFF) { i++; continue; }
      var m = u8[i + 1], len = (u8[i + 2] << 8) | u8[i + 3];
      if (m === 0xE0 && u8[i + 4] === 0x4A && u8[i + 5] === 0x46) {
        var unit = u8[i + 11], xd = (u8[i + 12] << 8) | u8[i + 13];
        if (unit === 1) out.dpi = xd; else if (unit === 2) out.dpi = Math.round(xd * 2.54);
      }
      if (m === 0xEE && u8[i + 4] === 0x41 && u8[i + 5] === 0x64) out.adobe = true;
      if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
        out.h = (u8[i + 5] << 8) | u8[i + 6]; out.w = (u8[i + 7] << 8) | u8[i + 8]; out.comps = u8[i + 9];
        break;
      }
      if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { i += 2; continue; }
      i += 2 + len;
    }
    return out;
  }
  function pngInfo(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset), out = { w: dv.getUint32(16), h: dv.getUint32(20), dpi: null };
    var i = 8;
    while (i < u8.length - 12) {
      var len = dv.getUint32(i), type = String.fromCharCode(u8[i + 4], u8[i + 5], u8[i + 6], u8[i + 7]);
      if (type === "pHYs" && u8[i + 16] === 1) out.dpi = Math.round(dv.getUint32(i + 8) * 0.0254);
      if (type === "IDAT" || type === "IEND") break;
      i += 12 + len;
    }
    return out;
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
  }
  function tiffDecode(buf) {
    var p = window.pako ? Promise.resolve() : loadScript("/tools/cover-file-check/vendor/pako.min.js");
    return p.then(function () { return window.UTIF ? null : loadScript("/tools/cover-file-check/vendor/UTIF.js"); }).then(function () {
      var ifds = UTIF.decode(buf), ifd = ifds[0];
      var photometric = ifd.t262 ? ifd.t262[0] : null;
      var xres = ifd.t282 ? ifd.t282[0] : null, unit = ifd.t296 ? ifd.t296[0] : 2;
      var dpi = xres ? (unit === 3 ? Math.round(xres * 2.54) : Math.round(xres)) : null;
      UTIF.decodeImage(buf, ifd);
      var rgba = UTIF.toRGBA8(ifd);
      var c = document.createElement("canvas"); c.width = ifd.width; c.height = ifd.height;
      c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), ifd.width, ifd.height), 0, 0);
      return { canvas: c, w: ifd.width, h: ifd.height, cmyk: photometric === 5, dpi: dpi };
    });
  }
  function imgToCanvas(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext("2d").drawImage(im, 0, 0); URL.revokeObjectURL(url); res(c);
      };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error("decode")); };
      im.src = url;
    });
  }

  /* ---------- pixel helpers ---------- */
  function lum(r, g, b) {
    var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  // Share of near-white pixels in a rectangle (sampled).
  function whiteShare(ctx, x, y, w, h) {
    x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y)); w = Math.max(1, Math.floor(w)); h = Math.max(1, Math.floor(h));
    var d = ctx.getImageData(x, y, w, h).data, n = 0, white = 0, step = Math.max(1, Math.floor(d.length / 4 / 40000)) * 4;
    for (var i = 0; i < d.length; i += step) { n++; if (d[i] > 242 && d[i + 1] > 242 && d[i + 2] > 242) white++; }
    return n ? white / n : 0;
  }
  function edgeRing(ctx, W, H, t) {
    return (whiteShare(ctx, 0, 0, W, t) + whiteShare(ctx, 0, H - t, W, t) + whiteShare(ctx, 0, 0, t, H) + whiteShare(ctx, W - t, 0, t, H)) / 4;
  }

  /* ---------- report ---------- */
  function add(status, title, detail) { state.report.push({ s: status, t: title, d: detail || "" }); }
  function showReport() {
    var order = { Fix: 0, Check: 1, "You check": 2, Pass: 3, Info: 4 };
    var rows = state.report.slice().sort(function (a, b) { return order[a.s] - order[b.s]; });
    var counts = { Fix: 0, Check: 0, Pass: 0 };
    rows.forEach(function (r) { if (counts[r.s] !== undefined) counts[r.s]++; });
    var h = '<p class="sum">' + counts.Fix + " to fix, " + counts.Check + " to check, " + counts.Pass + " passed.</p><ul class='rep'>";
    rows.forEach(function (r) {
      h += '<li class="r ' + r.s.replace(" ", "").toLowerCase() + '"><span class="tag">' + r.s + "</span><div><b>" + r.t + "</b>" + (r.d ? "<p>" + r.d + "</p>" : "") + "</div></li>";
    });
    h += "</ul>";
    $("report").innerHTML = h;
    $("results").hidden = false;
  }
  function plainReport() {
    var s = settings(), L = ["Quillbench Cover File Check (measurements only)"];
    if (state.mode === "paperback") L.push("KDP paperback, trim " + s.trimW + " x " + s.trimH + " in, " + s.pages + " pages, " + s.paper.label.toLowerCase() + ", spine " + r4(s.spine) + " in, full cover " + r4(s.fullW) + " x " + r4(s.fullH) + " in");
    else L.push("KDP ebook front cover");
    state.report.forEach(function (r) { L.push(r.s + ": " + r.t.replace(/<[^>]+>/g, "")); });
    return L.join("\n");
  }

  /* ---------- ebook ---------- */
  function checkEbook(file, kind, u8, canvas, meta) {
    var W = canvas.width, H = canvas.height;
    if (kind === "jpeg" || kind === "tiff") add("Pass", "File type: " + kind.toUpperCase(), "KDP takes JPEG or TIFF for ebook covers (" + link("ebook") + ").");
    else add("Fix", "File type: " + kind.toUpperCase(), "KDP takes JPEG or TIFF for ebook covers. Save a JPG or TIFF copy before you upload (" + link("ebook") + ").");
    var dim = W + " × " + H + " px (width × height)";
    if (H < 1000 || W < 625) add("Fix", "Size " + dim + " is below KDP's minimum", "KDP's minimum is 625 px wide and 1,000 px tall. The ideal is 1,600 × 2,560 px. Re-export from your original design file at a larger size (" + link("ebook") + ").");
    else if (H > 10000 || W > 10000) add("Fix", "Size " + dim + " is over KDP's maximum", "KDP's limit is 10,000 px on either side. Export a smaller copy (" + link("ebook") + ").");
    else if (H < 2500) add("Check", "Size " + dim, "Meets KDP's minimum, but KDP says covers look best at 2,500 px tall or more (ideal 1,600 × 2,560 px) (" + link("ebook") + ").");
    else add("Pass", "Size " + dim, "KDP's ideal is 1,600 × 2,560 px; best quality from 2,500 px tall (" + link("ebook") + ").");
    var ratio = H / W;
    if (ratio >= 1.6 - 0.005) add("Pass", "Height to width ratio " + ratio.toFixed(2) + ":1", "KDP's ideal is at least 1.6:1.");
    else add("Check", "Height to width ratio " + ratio.toFixed(2) + ":1", "KDP's ideal is at least 1.6:1 (1,600 px tall for every 1,000 px wide). A wider cover may show with bars or a crop (" + link("ebook") + ").");
    if (file.size >= 50 * 1048576) add("Fix", "File size " + mb(file.size), "KDP needs ebook covers under 50MB (" + link("ebook") + ").");
    else add("Pass", "File size " + mb(file.size), "Under KDP's 50MB limit.");
    if (meta.cmyk) add("Fix", "Color mode: CMYK", "KDP wants RGB ebook covers saved without color separation. Convert to RGB and save again (" + link("ebook") + ").");
    else add("Pass", "Color mode: RGB", "KDP wants RGB for ebook covers.");
    if (meta.dpi) add("Info", "DPI tag in the file: " + meta.dpi, "For ebooks the pixel size above is what counts. KDP's page lists both 72 dpi and 300 PPI, so this tool doesn't mark the tag.");
    var ctx = canvas.getContext("2d"), t = Math.max(2, Math.round(Math.min(W, H) * 0.004));
    var edge = edgeRing(ctx, W, H, t);
    if (edge > 0.6) add("Check", "Very light edges", "Most of the outer edge is white or near white, so the cover can blend into Amazon's white page. KDP suggests a narrow (3-4 pixel) medium gray border (" + link("ebook") + ").");
    else add("Pass", "Edges stand out from a white page", "");
    state.front = canvas;
  }

  /* ---------- paperback ---------- */
  function matchSpine(widthIn, s) {
    // Which page count / paper would give this full width at the chosen trim?
    var spine = widthIn - 2 * BLEED - 2 * s.trimW, out = [];
    if (spine <= 0) return { spine: spine, list: out };
    Object.keys(PAPERS).forEach(function (k) {
      var p = Math.round(spine / PAPERS[k].per); if (p % 2) p += 1;
      if (Math.abs(p * PAPERS[k].per - spine) <= SIZE_TOL_IN) out.push(p + " pages on " + PAPERS[k].label.toLowerCase());
    });
    return { spine: spine, list: out };
  }
  function checkGeometry(wIn, hIn, s, how) {
    var dw = wIn - s.fullW, dh = hIn - s.fullH;
    var size = r4(wIn) + " × " + r4(hIn) + " in";
    if (Math.abs(dw) <= SIZE_TOL_IN && Math.abs(dh) <= SIZE_TOL_IN) {
      add("Pass", "Full cover size " + size, "Matches " + r4(s.fullW) + " × " + r4(s.fullH) + " in for your trim, page count and paper (" + link("cover", "KDP formula") + ").");
      return true;
    }
    var m = matchSpine(wIn, s), extra = "";
    if (Math.abs(dh) > SIZE_TOL_IN) extra += " The height should be " + r4(s.fullH) + " in (trim height plus 0.125 in bleed top and bottom).";
    if (Math.abs(dw) > SIZE_TOL_IN) {
      extra += " The width should be " + r4(s.fullW) + " in, with a " + r4(s.spine) + " in spine.";
      if (m.spine > 0) extra += " This file's spine works out to " + r4(m.spine) + " in" + (m.list.length ? ", which matches " + m.list.slice(0, 3).join(", or ") + "." : ".");
    }
    add("Fix", "Full cover size " + size + (how ? " " + how : ""), "KDP's Print Previewer stops covers that aren't the expected size." + extra + " (" + link("cover", "KDP formula") + ", " + link("fix", "Print Previewer") + ")");
    return false;
  }
  function spineSettingsRows(s) {
    if (!s.pagesOk) add("Fix", "Page count " + s.pages + " is outside KDP's range for this trim and paper", "KDP accepts " + s.minP + " to " + s.maxP + " pages here (" + link("guide") + ").");
    add("Info", "Spine " + r4(s.spine) + " in for " + s.pages + " pages, " + s.paper.label.toLowerCase(), s.pages + " × " + s.paper.per + " in (" + link(s.paper.src) + ").");
  }
  function spineTextRow(s, foundText) {
    if (s.spineText) {
      add(foundText ? "Pass" : "Info", "Spine text allowed at " + s.pages + " pages", "Keep spine text at least 0.0625 in from each spine edge; KDP allows 0.0625 in of shift either side of the folds (" + link("cover") + ").");
    } else if (foundText) {
      add("Fix", "Text found on the spine, but the book has " + s.pages + " pages", "KDP rejects spine text on books under 79 pages. Remove the spine text (" + link("fix", "Print Previewer") + ").");
    } else {
      add("Check", "No spine text allowed at " + s.pages + " pages", "KDP only prints spine text above 79 pages. Make sure the spine is plain (" + link("cover") + ").");
    }
  }
  function frontFromWrap(canvas, s, pxPerIn) {
    var x = (BLEED + s.trimW + s.spine) * pxPerIn, y = BLEED * pxPerIn;
    var w = s.trimW * pxPerIn, h = s.trimH * pxPerIn;
    var c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h);
    c.getContext("2d").drawImage(canvas, x, y, w, h, 0, 0, c.width, c.height);
    return c;
  }
  function bleedRow(canvas, pxPerIn) {
    var ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height;
    var outer = edgeRing(ctx, W, H, Math.max(2, Math.round(0.06 * pxPerIn)));
    var innerX = Math.round(0.3 * pxPerIn), innerT = Math.max(2, Math.round(0.06 * pxPerIn));
    var inner = (whiteShare(ctx, innerX, innerX, W - 2 * innerX, innerT) + whiteShare(ctx, innerX, H - innerX - innerT, W - 2 * innerX, innerT)) / 2;
    if (outer > 0.85 && inner < 0.5) add("Fix", "White border at the outside edge", "The outer edge is white but the art just inside isn't, so the background may not reach the 0.125 in bleed. Extend it to the file edge (" + link("cover") + ", " + link("fix", "Print Previewer") + ").");
    else add("Pass", "Background reaches the file edge", "No white strip found at the outside edge.");
  }
  function drawOverlay(canvas, s, pxPerIn) {
    var c = $("overlay"), maxW = 1200, k = Math.min(1, maxW / canvas.width);
    c.width = Math.round(canvas.width * k); c.height = Math.round(canvas.height * k);
    var g = c.getContext("2d"); g.drawImage(canvas, 0, 0, c.width, c.height);
    var p = pxPerIn * k, W = c.width, H = c.height;
    function vline(xIn, color, dash) { g.save(); g.strokeStyle = color; g.setLineDash(dash || []); g.lineWidth = 2; g.beginPath(); g.moveTo(xIn * p, 0); g.lineTo(xIn * p, H); g.stroke(); g.restore(); }
    function rect(x, y, w, h, color, dash) { g.save(); g.strokeStyle = color; g.setLineDash(dash || []); g.lineWidth = 2; g.strokeRect(x * p, y * p, w * p, h * p); g.restore(); }
    var sx = BLEED + s.trimW, ex = sx + s.spine;
    // fold variance bands
    g.save(); g.fillStyle = "rgba(155,59,59,.18)";
    g.fillRect((sx - FOLD_VARIANCE) * p, 0, 2 * FOLD_VARIANCE * p, H); g.fillRect((ex - FOLD_VARIANCE) * p, 0, 2 * FOLD_VARIANCE * p, H); g.restore();
    rect(BLEED, BLEED, s.fullW - 2 * BLEED, s.trimH, "#0b5cad");                       // trim
    vline(sx, "#0b5cad"); vline(ex, "#0b5cad");                                          // folds
    rect(SAFE_FROM_EDGE, SAFE_FROM_EDGE, s.trimW - 0.25, s.trimH - 0.25, "#1f7a3a", [8, 6]); // back safe
    rect(ex + 0.125, SAFE_FROM_EDGE, s.trimW - 0.25, s.trimH - 0.25, "#1f7a3a", [8, 6]);    // front safe
    if (s.spineText && s.spine > 2 * SPINE_TEXT_GAP) rect(sx + SPINE_TEXT_GAP, SAFE_FROM_EDGE, s.spine - 2 * SPINE_TEXT_GAP, s.trimH - 0.25, "#9B3B3B", [4, 4]);
    $("overlay-wrap").hidden = false;
  }

  /* ---------- PDF ---------- */
  var pdfjsP = null;
  function pdfjs() {
    if (!pdfjsP) pdfjsP = import("/tools/cover-file-check/vendor/pdfjs/pdf.min.mjs").then(function (m) {
      m.GlobalWorkerOptions.workerSrc = "/tools/cover-file-check/vendor/pdfjs/pdf.worker.min.mjs"; return m;
    });
    return pdfjsP;
  }
  function inflate(bytes) {
    if (typeof DecompressionStream === "undefined") return Promise.resolve(null);
    try {
      var ds = new DecompressionStream("deflate");
      var stream = new Blob([bytes]).stream().pipeThrough(ds);
      return new Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); }, function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  function latin1(u8) { var s = "", CH = 65536; for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH)); return s; }
  // Color spaces and encryption from the PDF text, including compressed object streams.
  function pdfScan(u8) {
    var raw = latin1(u8), texts = [raw], jobs = [], rx = /\/Type\s*\/ObjStm[\s\S]{0,400}?stream\r?\n/g, m;
    while ((m = rx.exec(raw)) && jobs.length < 200) {
      var start = m.index + m[0].length, end = raw.indexOf("endstream", start);
      if (end > start) jobs.push(inflate(u8.subarray(start, end)).then(function (d) { if (d) texts.push(latin1(d)); }));
    }
    return Promise.all(jobs).then(function () {
      var all = texts.join("\n");
      return {
        encrypted: /\/Encrypt\s/.test(raw) || /\/Encrypt\s*\d/.test(raw),
        cmyk: /\/DeviceCMYK/.test(all), rgb: /\/DeviceRGB|\/CalRGB/.test(all), gray: /\/DeviceGray/.test(all),
        icc: /\/ICCBased/.test(all), spot: /\/Separation\s*\/(?!All\b|None\b)/.test(all) || /\/DeviceN/.test(all)
      };
    });
  }
  function mul(a, b) { return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]]; }
  function imageDpis(pdf, page, ops) {
    var OPS = pdf.OPS, ctm = [1, 0, 0, 1, 0, 0], stack = [], found = [];
    for (var i = 0; i < ops.fnArray.length; i++) {
      var fn = ops.fnArray[i], a = ops.argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = mul(ctm, a);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm.slice()); if (a && a[0]) ctm = mul(ctm, a[0]); }
      else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
        var pw = fn === OPS.paintImageXObject ? a[1] : a[0] && a[0].width;
        var ph = fn === OPS.paintImageXObject ? a[2] : a[0] && a[0].height;
        var wIn = Math.hypot(ctm[0], ctm[1]) / 72, hIn = Math.hypot(ctm[2], ctm[3]) / 72;
        if (pw && ph && wIn > 0.5 && hIn > 0.5) found.push({ px: pw + " × " + ph, wIn: wIn, hIn: hIn, dpi: Math.min(pw / wIn, ph / hIn) });
      }
    }
    return found;
  }
  function fontRows(page, pdf, ops) {
    var OPS = pdf.OPS, ids = {};
    for (var i = 0; i < ops.fnArray.length; i++) if (ops.fnArray[i] === OPS.setFont) ids[ops.argsArray[i][0]] = 1;
    var missing = [], n = 0;
    Object.keys(ids).forEach(function (id) {
      try { if (page.commonObjs.has(id)) { var f = page.commonObjs.get(id); n++; if (f && f.missingFile) missing.push(f.name || id); } } catch (e) {}
    });
    if (!n) add("Info", "No live text fonts in this PDF", "The text is part of the artwork, which is fine for a flattened cover.");
    else if (missing.length) add("Fix", "Fonts not embedded: " + esc(missing.slice(0, 4).join(", ")), "KDP needs every font embedded. Export the PDF again with fonts embedded (" + link("cover") + ").");
    else add("Pass", n + " font" + (n > 1 ? "s" : "") + " embedded", "");
  }
  function checkPdf(file, u8, s) {
    return Promise.all([pdfjs(), pdfScan(u8)]).then(function (r) {
      var pdf = r[0], scan = r[1];
      if (scan.encrypted) add("Fix", "The PDF has security or encryption", "KDP fails locked or encrypted files. Save it again without a password or restrictions (" + link("cover") + ").");
      else add("Pass", "No PDF security", "");
      return pdf.getDocument({ data: u8.slice(), isEvalSupported: false, fontExtraProperties: true, useSystemFonts: true, disableAutoFetch: true }).promise.then(function (doc) {
        if (doc.numPages !== 1) add("Fix", "The PDF has " + doc.numPages + " pages", "KDP needs one page with back cover, spine and front cover as one image (" + link("cover") + ").");
        else add("Pass", "One page", "Back, spine and front on one page.");
        return doc.getPage(1).then(function (page) {
          var v = page.view, wIn = (v[2] - v[0]) / 72, hIn = (v[3] - v[1]) / 72;
          if (page.rotate % 180) { var t = wIn; wIn = hIn; hIn = t; }
          checkGeometry(wIn, hIn, s);
          spineSettingsRows(s);
          return Promise.all([page.getOperatorList(), page.getTextContent()]).then(function (rr) {
            var ops = rr[0], tc = rr[1];
            var imgs = imageDpis(pdf, page, ops);
            if (!imgs.length) add("Info", "No placed images found", "Vector-only covers have no image resolution to check.");
            else {
              var low = imgs.reduce(function (m, x) { return x.dpi < m.dpi ? x : m; });
              var d = Math.round(low.dpi);
              var det = "Lowest: " + low.px + " px placed at " + r3(low.wIn) + " × " + r3(low.hIn) + " in. KDP needs images at 300 DPI or more (" + link("cover") + ").";
              if (low.dpi < 299.5) add("Fix", "Image resolution " + d + " DPI", det + " Replace or re-export the image at a higher resolution.");
              else add("Pass", "Image resolution " + d + " DPI or higher (" + imgs.length + " image" + (imgs.length > 1 ? "s" : "") + ")", det);
            }
            fontRows(page, pdf, ops);
            // Text on the spine / near the outside edge (live text only).
            var sx = BLEED + s.trimW, ex = sx + s.spine, onSpine = false, nearEdge = [];
            tc.items.forEach(function (it) {
              if (!it.str || !it.str.trim()) return;
              var x = (it.transform[4] - v[0]) / 72, yTop = hIn - (it.transform[5] - v[1]) / 72;
              var vertical = Math.abs(it.transform[1]) > Math.abs(it.transform[0]);
              var len = (vertical ? it.height || 0 : it.width || 0) / 72;
              var x2 = vertical ? x : x + len;
              if (x > sx - 0.01 && x < ex + 0.01 && x2 < ex + 0.02) onSpine = true;
              var y1 = vertical ? yTop - len : yTop;
              if (x < SAFE_FROM_EDGE || x2 > wIn - SAFE_FROM_EDGE || y1 < SAFE_FROM_EDGE || yTop > hIn - SAFE_FROM_EDGE + 0.05) nearEdge.push(it.str.trim().slice(0, 30));
            });
            spineTextRow(s, onSpine);
            if (nearEdge.length) add("Check", "Text close to the outside edge", "\"" + esc(nearEdge[0]) + "\" sits within 0.25 in of the outside edge, where it may be trimmed. KDP wants text at least 0.25 in from the outside cover edge (" + link("guide") + ").");
            else if (tc.items.length) add("Pass", "Live text inside the safe zone", "");
            var cs = [];
            if (scan.cmyk) cs.push("CMYK"); if (scan.rgb) cs.push("RGB"); if (scan.gray) cs.push("grayscale");
            if (scan.spot) add("Check", "Spot colors found", "KDP prints in CMYK and asks you to convert spot colors to CMYK (" + link("cover") + ").");
            if (cs.length > 1) add("Check", "Color spaces: " + cs.join(", "), "KDP recommends CMYK images and not mixing color spaces in one file (" + link("cover") + ").");
            else if (cs[0] === "RGB") add("Check", "Color space: RGB", "KDP recommends CMYK images for print. RGB will print, but colors may shift (" + link("cover") + ").");
            else if (cs.length) add("Pass", "Color space: " + cs[0], "");
            if (scan.icc) add("Info", "Color profile found", "KDP removes color profiles before printing, so colors can look different (" + link("cover") + ").");
            // Render for overlay, bleed and thumbnails.
            var scale = Math.min(150 / 72, 4000 / Math.max(v[2] - v[0], 1) );
            var vp = page.getViewport({ scale: scale });
            var c = document.createElement("canvas"); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
            var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
            return page.render({ canvasContext: g, viewport: vp }).promise.then(function () {
              var pxPerIn = c.width / wIn;
              bleedRow(c, pxPerIn);
              drawOverlay(c, s, pxPerIn);
              state.front = frontFromWrap(c, s, pxPerIn);
            });
          });
        });
      }, function (err) {
        if (err && err.name === "PasswordException") add("Fix", "The PDF needs a password to open", "KDP fails locked or encrypted files. Save it again without a password (" + link("cover") + ").");
        else add("Fix", "This PDF couldn't be opened", "Try exporting it again from your design program.");
      });
    });
  }
  function checkWrapImage(file, kind, canvas, meta, s) {
    add("Check", "This is an image, not a PDF", "KDP needs the full cover as a single PDF. Export a PDF from your design program before you upload. This check still measures the size and layout (" + link("cover") + ").");
    var W = canvas.width, H = canvas.height, ratioFile = W / H, ratioWant = s.fullW / s.fullH;
    var dpiW = W / s.fullW, dpiH = H / s.fullH;
    if (Math.abs(ratioFile - ratioWant) > 0.004) {
      // Use the tagged DPI if present to report inches.
      var d = meta.dpi || Math.round(dpiH);
      checkGeometry(W / d, H / d, s, "(" + W + " × " + H + " px at " + d + " DPI)");
    } else add("Pass", "Shape matches your full cover", W + " × " + H + " px matches " + r4(s.fullW) + " × " + r4(s.fullH) + " in.");
    spineSettingsRows(s);
    var dpiRaw = Math.min(dpiW, dpiH), dpi = Math.round(dpiRaw);
    var need = fmtInt(Math.ceil(s.fullW * 300)) + " × " + fmtInt(Math.ceil(s.fullH * 300)) + " px";
    if (dpiRaw < 299.5) add("Fix", "Resolution about " + dpi + " DPI at full cover size", "KDP needs 300 DPI. At your size that's at least " + need + ". This file is " + W + " × " + H + " px (" + link("cover") + ").");
    else add("Pass", "Resolution " + dpi + " DPI at full cover size", "At least " + need + " needed.");
    if (meta.cmyk) add("Pass", "Color mode: CMYK", ""); else add("Check", "Color mode: RGB", "KDP recommends CMYK images for print. RGB will print, but colors may shift (" + link("cover") + ").");
    spineTextRow(s, false);
    var pxPerIn = W / s.fullW;
    bleedRow(canvas, pxPerIn);
    drawOverlay(canvas, s, pxPerIn);
    state.front = frontFromWrap(canvas, s, pxPerIn);
  }

  /* ---------- thumbnails ---------- */
  function renderThumbs() {
    var src = state.front, box = $("thumbs");
    box.innerHTML = "";
    if (!src) { $("thumb-wrap").hidden = true; return; }
    THUMB_HEIGHTS.forEach(function (h) {
      [false, true].forEach(function (gray) {
        var w = Math.max(1, Math.round(src.width * h / src.height));
        var c = document.createElement("canvas"); c.width = w; c.height = h;
        var g = c.getContext("2d"); g.imageSmoothingQuality = "high";
        if (gray) g.filter = "grayscale(1)";
        g.drawImage(src, 0, 0, w, h);
        if (gray && g.filter !== "grayscale(1)") { // Safari fallback
          var d = g.getImageData(0, 0, w, h), a = d.data;
          for (var i = 0; i < a.length; i += 4) { var y = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]; a[i] = a[i + 1] = a[i + 2] = y; }
          g.putImageData(d, 0, 0);
        }
        var fig = document.createElement("figure"); fig.appendChild(c);
        var cap = document.createElement("figcaption"); cap.textContent = h + " px tall" + (gray ? ", gray" : "");
        fig.appendChild(cap); box.appendChild(fig);
      });
    });
    $("thumb-wrap").hidden = false;
    setupTitleBox();
  }
  function setupTitleBox() {
    var c = $("titlebox"), src = state.front, maxW = Math.min(360, src.width);
    c.width = maxW; c.height = Math.round(src.height * maxW / src.width);
    var g = c.getContext("2d"), start = null;
    function draw() {
      g.drawImage(src, 0, 0, c.width, c.height);
      var b = state.titleBox; if (!b) return;
      g.save(); g.strokeStyle = "#9B3B3B"; g.lineWidth = 3; g.strokeRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height); g.restore();
    }
    function pos(ev) { var r = c.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) }; }
    c.onpointerdown = function (ev) { start = pos(ev); c.setPointerCapture(ev.pointerId); ev.preventDefault(); };
    c.onpointermove = function (ev) { if (!start) return; var p = pos(ev); state.titleBox = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) }; draw(); };
    c.onpointerup = function () { start = null; measureTitle(); };
    state.titleBox = null; $("title-out").textContent = ""; draw();
  }
  function measureTitle() {
    var b = state.titleBox, src = state.front, out = $("title-out");
    if (!b || b.w < 0.02 || b.h < 0.01) { out.textContent = ""; return; }
    var x = Math.round(b.x * src.width), y = Math.round(b.y * src.height), w = Math.max(1, Math.round(b.w * src.width)), h = Math.max(1, Math.round(b.h * src.height));
    var d = src.getContext("2d").getImageData(x, y, w, h).data, L = [], step = Math.max(1, Math.floor(d.length / 4 / 50000)) * 4;
    for (var i = 0; i < d.length; i += step) L.push(lum(d[i], d[i + 1], d[i + 2]));
    L.sort(function (a, c) { return a - c; });
    var lo = L[Math.floor(L.length * 0.1)], hi = L[Math.floor(L.length * 0.9)];
    var ratio = (hi + 0.05) / (lo + 0.05);
    var lines = THUMB_HEIGHTS.map(function (th) { return "at " + th + " px tall the title area is " + Math.max(1, Math.round(b.h * th)) + " px high"; });
    var flag = ratio < 3 ? " That's a small light-to-dark spread, so the title may blend into the background when small. KDP warns about text that blends into the background (" + link("cover") + ")." : "";
    out.innerHTML = "<b>Title area:</b> " + lines.join("; ") + ". Light-to-dark spread inside the box: " + ratio.toFixed(1) + ":1." + flag;
  }

  /* ---------- run ---------- */
  var queue = Promise.resolve();
  function run(file) {
    // One check at a time, so a settings change can't mix two reports.
    queue = queue.then(function () { return runOne(file); }, function () { return runOne(file); });
    return queue;
  }
  function runOne(file) {
    state.report = []; state.front = null; state.file = file;
    $("overlay-wrap").hidden = true; $("thumb-wrap").hidden = true; $("results").hidden = true;
    $("status").textContent = "Reading " + file.name.slice(0, 80) + " on this device…";
    // File-size rows come first, so KDP's own limits are always reported, even for files
    // too big for this page to read. KDP: ebook covers under 50MB [E]; paperback covers
    // over 650MB won't convert, 40MB or less recommended [P]; "not more than 650MB" [S].
    if (state.mode === "paperback") {
      if (file.size > 650 * 1048576) add("Fix", "File size " + mb(file.size), "KDP can't convert paperback cover files over 650MB, and recommends 40MB or less (" + link("cover", "Create a Paperback Cover") + ", " + link("guide", "Paperback Submission Guidelines") + ").");
      else if (file.size > 40 * 1048576) add("Check", "File size " + mb(file.size), "KDP accepts paperback covers up to 650MB but recommends 40MB or less so printing isn't slowed down (" + link("cover") + ").");
      else add("Pass", "File size " + mb(file.size), "KDP recommends 40MB or less.");
    } else if (file.size > MAX_BYTES) { // smaller ebooks get their size row in checkEbook
      add("Fix", "File size " + mb(file.size), "KDP needs ebook covers under 50MB (" + link("ebook") + ").");
    }
    if (file.size > MAX_BYTES) {
      // Quillbench's own browser read limit (not a KDP rule).
      add("Info", "File not read: over 100 MB", "This free check reads files up to 100 MB in your browser, so the size above is the only thing checked. " +
        (state.mode === "paperback" ? "KDP allows paperback covers up to 650MB and recommends 40MB or less (" + link("cover") + "). " : "") +
        "To check the rest, export a smaller copy.");
      showReport(); $("status").textContent = ""; return Promise.resolve();
    }
    var s = settings();
    return readBuf(file).then(function (buf) {
      var u8 = new Uint8Array(buf), kind = sniff(u8);
      if (state.mode === "ebook") {
        if (kind === "pdf") { add("Fix", "This is a PDF", "KDP ebook covers must be JPEG or TIFF. For a paperback wrap, choose Paperback above (" + link("ebook") + ")."); return; }
        if (kind === "tiff") return tiffDecode(buf).then(function (t) { checkEbook(file, kind, u8, t.canvas, { cmyk: t.cmyk, dpi: t.dpi }); });
        if (kind === "jpeg") { var j = jpegInfo(u8); return imgToCanvas(file).then(function (c) { checkEbook(file, kind, u8, c, { cmyk: j.comps === 4, dpi: j.dpi }); }); }
        if (kind === "png") { var p = pngInfo(u8); return imgToCanvas(file).then(function (c) { checkEbook(file, kind, u8, c, { cmyk: false, dpi: p.dpi }); }); }
        add("Fix", "File type not recognized", "Choose a JPG or TIFF ebook cover."); return;
      }
      // paperback (file-size rows were added above)
      if (kind === "pdf") return checkPdf(file, u8, s);
      if (kind === "tiff") return tiffDecode(buf).then(function (t) { checkWrapImage(file, kind, t.canvas, { cmyk: t.cmyk, dpi: t.dpi }, s); });
      if (kind === "jpeg") { var jj = jpegInfo(u8); return imgToCanvas(file).then(function (c) { checkWrapImage(file, kind, c, { cmyk: jj.comps === 4, dpi: jj.dpi }, s); }); }
      if (kind === "png") { var pp = pngInfo(u8); return imgToCanvas(file).then(function (c) { checkWrapImage(file, kind, c, { cmyk: false, dpi: pp.dpi }, s); }); }
      add("Fix", "File type not recognized", "Choose a PDF (or a JPG, PNG or TIFF export) of the full cover.");
    }).then(function () {
      if (state.mode === "paperback") {
        add("You check", "Things this check can't measure", "Text at least 7 pt, transparencies flattened, no crop marks or template text, and title and author matching your KDP book details (" + link("cover") + ").");
      }
      showReport(); renderThumbs();
      $("status").textContent = "Done. Your file stayed on this device.";
      $("results").scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function (e) {
      add("Fix", "This file couldn't be read", "Try exporting it again. If it's a TIFF, try a JPG copy.");
      showReport(); $("status").textContent = "";
    });
  }

  function setMode(m) {
    state.mode = m;
    document.querySelectorAll("[data-mode]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-mode") === m)); });
    $("pb-settings").hidden = m !== "paperback";
    $("file-hint").textContent = m === "ebook" ? "JPG or TIFF (PNG works for the check only)." : "Single-page PDF. A JPG, PNG or TIFF export works for a size and layout check.";
    $("file").setAttribute("accept", m === "ebook" ? ".jpg,.jpeg,.tif,.tiff,.png,image/jpeg,image/tiff,image/png" : ".pdf,application/pdf,.jpg,.jpeg,.png,.tif,.tiff");
  }

  function init() {
    fillSelects(); renderNumbers(); setMode("ebook");
    document.querySelectorAll("[data-mode]").forEach(function (b) { b.addEventListener("click", function () {
      if (state.mode === b.getAttribute("data-mode")) return;
      setMode(b.getAttribute("data-mode"));
      state.file = null; $("file").value = ""; $("results").hidden = true; $("status").textContent = "";
    }); });
    ["trim", "paper", "pages"].forEach(function (id) {
      $(id).addEventListener("input", function () { renderNumbers(); });
      $(id).addEventListener("change", function () { renderNumbers(); if (state.file && state.mode === "paperback") run(state.file); });
    });
    $("file").addEventListener("change", function () { if (this.files && this.files[0]) run(this.files[0]); });
    var dz = $("drop");
    ["dragenter", "dragover"].forEach(function (t) { dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.add("over"); }); });
    ["dragleave", "drop"].forEach(function (t) { dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.remove("over"); }); });
    dz.addEventListener("drop", function (e) { var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) run(f); });
    $("copy").addEventListener("click", function () {
      var t = plainReport(), btn = this;
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { btn.textContent = "Copied"; }, function () { btn.textContent = "Copy failed"; });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
