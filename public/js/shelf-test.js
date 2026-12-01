/**
 * Shelf Test — client-only cover standout read.
 * Image never leaves the browser. Heuristics only; not a Cover Check.
 */
(function () {
  "use strict";

  var SAMPLE = "/samples/edens-fall-front-800.webp";
  var COVER_CHECK = "/pricing/cover-check/";
  var COVER_DESIGN = "/pricing/cover/";

  var GENRES = {
    thriller: {
      label: "Thriller / suspense",
      hint: "Dark grounds, bold type, one stark image.",
      comps: [
        { title: "Nobody Leaves Orlewick", author: "Hollis Quennell", bg: "linear-gradient(165deg,#0f1419 0%,#1a2430 55%,#2a1a1a 100%)", accent: "#c45c4a", color: "#f2ebe3" },
        { title: "Night Wire", author: "M. Kenner", bg: "linear-gradient(180deg,#111 0%,#222 70%,#3a1010 100%)", accent: "#e8e2d8", color: "#f5f0ea" },
        { title: "Cold Signal", author: "Rae Voss", bg: "linear-gradient(140deg,#0a1620 0%,#152535 60%,#0d1c18 100%)", accent: "#6ec1c4", color: "#eef5f6" },
        { title: "Red Ledger", author: "J. Hale", bg: "linear-gradient(180deg,#1a0c0c 0%,#2b1212 100%)", accent: "#b02020", color: "#f6ecec" },
        { title: "After Hours", author: "S. Quinn", bg: "linear-gradient(160deg,#121212 0%,#1e1e24 100%)", accent: "#d4af37", color: "#f0ead8" }
      ]
    },
    romance: {
      label: "Romance",
      hint: "Warm light, soft focus, readable title at thumbnail.",
      comps: [
        { title: "Last Ferry to Larkholm", author: "Delphine Arkwright", bg: "linear-gradient(160deg,#f3d9c8 0%,#d9a48a 45%,#6b3f4a 100%)", accent: "#fff6ef", color: "#2a1518" },
        { title: "Salt & Sugar", author: "Nina Pell", bg: "linear-gradient(180deg,#f7e7dc 0%,#e8b7a8 100%)", accent: "#8c3d4a", color: "#3a1f24" },
        { title: "June Again", author: "C. Mora", bg: "linear-gradient(150deg,#efe6d8 0%,#c9b6a0 100%)", accent: "#5a6b4a", color: "#2c241c" },
        { title: "Hold the Line", author: "Ava Reed", bg: "linear-gradient(170deg,#f2c9c0 0%,#9b4a5c 100%)", accent: "#ffe9e4", color: "#1f1014" },
        { title: "Soft Landing", author: "Tess Wren", bg: "linear-gradient(160deg,#f6efe6 0%,#d4b5a0 100%)", accent: "#7a4e3a", color: "#2a1c16" }
      ]
    },
    cozy: {
      label: "Cozy mystery",
      hint: "Illustrated charm, clear series cues, friendly color.",
      comps: [
        { title: "Marzipan & Misdeeds", author: "Winifred Bramblecott", bg: "linear-gradient(160deg,#f4e4c8 0%,#d4a574 50%,#6b4a3a 100%)", accent: "#5c3d2e", color: "#2a1a12" },
        { title: "Tea & Treachery", author: "P. Lang", bg: "linear-gradient(180deg,#e8f0e4 0%,#a8c4a0 100%)", accent: "#4a6b44", color: "#1e2a1c" },
        { title: "Bookshop Clue", author: "M. Finch", bg: "linear-gradient(150deg,#efe6d4 0%,#c4a882 100%)", accent: "#8b4513", color: "#2c1e14" },
        { title: "Lavender Lies", author: "H. Bloom", bg: "linear-gradient(160deg,#ebe4f0 0%,#9a8ab8 100%)", accent: "#5a4a78", color: "#1e1628" },
        { title: "Pie & Peril", author: "G. Moss", bg: "linear-gradient(170deg,#f5e8d0 0%,#e09a6a 100%)", accent: "#8b3a2a", color: "#2a1810" }
      ]
    },
    fantasy: {
      label: "Fantasy / romantasy",
      hint: "Atmospheric, symbolic, title that still reads small.",
      comps: [
        { title: "Crownfall", author: "A. Bramble", bg: "linear-gradient(165deg,#1a1028 0%,#3a2048 50%,#8b4a3a 100%)", accent: "#d4a574", color: "#f5ebe0" },
        { title: "Ash Court", author: "L. Thorne", bg: "linear-gradient(180deg,#0e1a18 0%,#1a3030 60%,#3a2820 100%)", accent: "#c9a227", color: "#f0e8d0" },
        { title: "Moon Pact", author: "I. Vale", bg: "linear-gradient(150deg,#12182a 0%,#2a3050 100%)", accent: "#a8b8e0", color: "#e8ecf8" },
        { title: "Gilded Vein", author: "R. Cass", bg: "linear-gradient(160deg,#1c1410 0%,#4a3020 100%)", accent: "#d4af37", color: "#f5e8d0" },
        { title: "Wildfire Queen", author: "K. Ryo", bg: "linear-gradient(170deg,#1a0c10 0%,#5a1a20 70%,#c45c20 100%)", accent: "#f0c060", color: "#f8ece0" }
      ]
    },
    scifi: {
      label: "Science fiction",
      hint: "Clean geometry, high contrast, one futuristic cue.",
      comps: [
        { title: "Down Is Where You Land", author: "Sarah Brundige", bg: "linear-gradient(165deg,#0a1018 0%,#1a2838 50%,#c45c30 100%)", accent: "#e8a060", color: "#f2ebe3" },
        { title: "Orbit Drift", author: "N. Cho", bg: "linear-gradient(180deg,#060c14 0%,#102030 100%)", accent: "#40c0e0", color: "#e0f0f8" },
        { title: "Static Field", author: "P. Nix", bg: "linear-gradient(150deg,#101418 0%,#203040 100%)", accent: "#80e0a0", color: "#e8f5ec" },
        { title: "Hard Light", author: "T. Meridian", bg: "linear-gradient(160deg,#0c0c14 0%,#282840 100%)", accent: "#f0e040", color: "#f5f0d0" },
        { title: "Null Harbor", author: "J. Okonkwo", bg: "linear-gradient(170deg,#0a1418 0%,#183040 100%)", accent: "#60a0c0", color: "#e0eef5" }
      ]
    },
    literary: {
      label: "Literary / book club",
      hint: "Quiet confidence, textured fields, restrained type.",
      comps: [
        { title: "Winter Kitchen", author: "E. March", bg: "linear-gradient(160deg,#e8e0d4 0%,#a09080 100%)", accent: "#4a3c30", color: "#1e1812" },
        { title: "The Quiet Year", author: "S. Hale", bg: "linear-gradient(180deg,#d8e0dc 0%,#708080 100%)", accent: "#2a3838", color: "#101818" },
        { title: "Paper Birds", author: "M. Lin", bg: "linear-gradient(150deg,#f0e8e0 0%,#c8b0a0 100%)", accent: "#6a4030", color: "#241810" },
        { title: "River House", author: "A. Brooks", bg: "linear-gradient(160deg,#dce4e8 0%,#6880a0 100%)", accent: "#203040", color: "#101820" },
        { title: "Ordinary Hours", author: "F. Grant", bg: "linear-gradient(170deg,#ebe4d8 0%,#908070 100%)", accent: "#3a3028", color: "#1c1612" }
      ]
    }
  };

  var els = {
    genre: document.getElementById("genre"),
    hint: document.getElementById("genre-hint"),
    title: document.getElementById("book-title"),
    file: document.getElementById("cover-file"),
    drop: document.getElementById("drop"),
    dropEmpty: document.getElementById("drop-empty"),
    dropFilled: document.getElementById("drop-filled"),
    dropThumb: document.getElementById("drop-thumb"),
    shelf: document.getElementById("shelf-row"),
    shelfWrap: document.getElementById("shelf"),
    results: document.getElementById("results"),
    btnChoose: document.getElementById("btn-choose"),
    btnSample: document.getElementById("btn-sample"),
    btnReplace: document.getElementById("btn-replace"),
    btnClear: document.getElementById("btn-clear"),
    toCheck: document.getElementById("to-check"),
    toDesign: document.getElementById("to-design")
  };

  var objectUrl = null;
  var coverSrc = null;

  function count(e) {
    try {
      window.__qbCount && window.__qbCount(e);
    } catch (x) {}
  }

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }

  function luma(r, g, b) {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        reject(new Error("load"));
      };
      img.src = src;
    });
  }

  function analyze(src) {
    return loadImage(src).then(function (img) {
      var size = 160;
      var canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      var ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("canvas");
      var scale = Math.max(size / img.width, size / img.height);
      var w = img.width * scale;
      var h = img.height * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      var data = ctx.getImageData(0, 0, size, size).data;
      var sum = 0;
      var sumSq = 0;
      var satSum = 0;
      var edgeTop = 0;
      var edgeAll = 0;
      var topCutoff = Math.floor(size * 0.38);
      var n = data.length / 4;
      for (var i = 0; i < data.length; i += 4) {
        var r = data[i];
        var g = data[i + 1];
        var b = data[i + 2];
        var y = luma(r, g, b);
        sum += y;
        sumSq += y * y;
        var mx = Math.max(r, g, b);
        var mn = Math.min(r, g, b);
        satSum += mx === 0 ? 0 : (mx - mn) / mx;
        var px = (i / 4) % size;
        var py = Math.floor(i / 4 / size);
        if (px > 0) {
          var prev = i - 4;
          var dy = Math.abs(y - luma(data[prev], data[prev + 1], data[prev + 2]));
          if (dy > 28) {
            edgeAll += 1;
            if (py < topCutoff) edgeTop += 1;
          }
        }
      }
      var mean = sum / n;
      var contrast = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
      var saturation = satSum / n;
      var titleZone = edgeTop / Math.max(1, edgeAll);
      var findings = [];
      if (contrast >= 55) {
        findings.push({ sev: "good", title: "Strong contrast", detail: "At thumbnail size, light and dark areas separate cleanly. That helps a cover pop on a crowded shelf." });
      } else if (contrast >= 35) {
        findings.push({ sev: "watch", title: "Moderate contrast", detail: "Readable, but neighboring covers with harder light/dark splits may steal the glance first." });
      } else {
        findings.push({ sev: "risk", title: "Soft contrast at thumbnail", detail: "The cover looks muted when shrunk. Boost title/background separation so it still reads in a search grid." });
      }
      if (mean < 45) {
        findings.push({ sev: contrast >= 45 ? "watch" : "risk", title: "Dark overall field", detail: "Dark covers can feel premium in thriller and fantasy, but only if type and a bright accent stay sharp at small size." });
      } else if (mean > 200) {
        findings.push({ sev: contrast >= 40 ? "watch" : "risk", title: "Very light field", detail: "Pale covers wash out next to saturated neighbors unless the title has weight and a clear color anchor." });
      } else {
        findings.push({ sev: "good", title: "Balanced brightness", detail: "Neither crushed nor washed out — a workable starting point for shelf scanning." });
      }
      if (titleZone >= 0.42) {
        findings.push({ sev: "good", title: "Busy top third", detail: "There is visual activity where titles usually live. Make sure that energy is the title itself, not noise." });
      } else if (titleZone >= 0.22) {
        findings.push({ sev: "watch", title: "Quiet title zone", detail: "The top of the cover is relatively calm. Confirm the title still reads when this image is the size of a postage stamp." });
      } else {
        findings.push({ sev: "risk", title: "Title zone looks empty", detail: "Little edge detail up top. At Amazon thumbnail size, a title that is small or low-contrast disappears." });
      }
      if (saturation < 0.12) {
        findings.push({ sev: "watch", title: "Low color saturation", detail: "Gray or muted palettes can look intentional, or they can vanish between brighter genre comps. Check the shelf view." });
      } else if (saturation > 0.55) {
        findings.push({ sev: "watch", title: "Very saturated color", detail: "Bold color gets attention. Watch that it still matches your genre lane so the right readers stop." });
      }
      findings.push({ sev: "watch", title: "This is a first look, not a Cover Check", detail: "Shelf Test reads pixels in your browser. A $29 Cover Check is a written critique from Sarah on what to fix first." });
      var score = Math.round(
        clamp((contrast / 70) * 40, 0, 40) + clamp(titleZone * 35, 0, 35) + clamp(35 - Math.abs(mean - 110) / 4, 0, 25)
      );
      score = clamp(score, 12, 96);
      return { score: score, findings: findings };
    });
  }

  function scoreLabel(score) {
    if (score >= 72) return "Likely to get a second look";
    if (score >= 48) return "Might blend in";
    return "Easy to miss at thumbnail";
  }

  function clearObjectUrl() {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  }

  function renderShelf() {
    var g = GENRES[els.genre.value] || GENRES.fantasy;
    els.hint.textContent = g.hint;
    var left = g.comps.slice(0, 2);
    var right = g.comps.slice(2, 5);
    var html = "";
    function comp(c, delay) {
      return (
        '<article class="book book-comp" style="background:' +
        c.bg +
        ";color:" +
        c.color +
        ";--accent:" +
        c.accent +
        ";animation-delay:" +
        delay +
        'ms" aria-hidden="true"><div class="book-inner"><p class="book-title">' +
        escapeHtml(c.title) +
        '</p><p class="book-author">' +
        escapeHtml(c.author) +
        '</p></div><div class="book-shine"></div></article>'
      );
    }
    left.forEach(function (c, i) {
      html += comp(c, i * 60);
    });
    if (coverSrc) {
      html +=
        '<article class="book book-yours book-has" style="animation-delay:140ms" aria-label="Your cover"><img class="book-photo" src="' +
        coverSrc +
        '" alt="" /><span class="book-tag">Yours</span></article>';
    } else {
      html +=
        '<article class="book book-yours" style="animation-delay:140ms" aria-label="Your cover slot"><div class="book-ph"><span>Your cover</span><span class="book-ph-hint">drops in here</span></div><span class="book-tag">Yours</span></article>';
    }
    right.forEach(function (c, i) {
      html += comp(c, 200 + i * 60);
    });
    els.shelf.innerHTML = html;
    els.shelfWrap.classList.toggle("shelf-lit", !!coverSrc);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showDrop(filled) {
    els.dropEmpty.hidden = filled;
    els.dropFilled.hidden = !filled;
    els.drop.classList.toggle("drop-filled", filled);
  }

  function showIdle() {
    els.results.innerHTML =
      '<div class="card"><h2>No cover yet</h2><p>Pick a genre, then drop a cover (or try the sample). Your image stays in this browser — Shelf Test does not upload it.</p></div>';
  }

  function showLoading() {
    els.results.innerHTML =
      '<div class="card"><h2>Reading your cover…</h2><p>Checking contrast, brightness, and the title zone at thumbnail size.</p></div>';
  }

  function showError(msg) {
    els.results.innerHTML =
      '<div class="card card-error" role="alert"><h2>Something went wrong</h2><p>' +
      escapeHtml(msg) +
      '</p><button type="button" class="btn" id="err-retry">Try another image</button></div>';
    var btn = document.getElementById("err-retry");
    if (btn) btn.addEventListener("click", function () {
      els.file.click();
    });
  }

  function showReport(result) {
    var q = location.search || "";
    var findings = result.findings
      .map(function (f) {
        return (
          '<li class="finding finding-' +
          f.sev +
          '"><p class="finding-title">' +
          escapeHtml(f.title) +
          '</p><p class="finding-detail">' +
          escapeHtml(f.detail) +
          "</p></li>"
        );
      })
      .join("");
    els.results.innerHTML =
      '<div class="report">' +
      '<div class="score-block"><p class="eyebrow">Standout read</p><p class="score-number">' +
      result.score +
      '</p><p class="score-label">' +
      escapeHtml(scoreLabel(result.score)) +
      '</p><p class="score-note">A rough browser heuristic for this shelf, not a sales forecast.</p></div>' +
      '<ul class="findings">' +
      findings +
      "</ul>" +
      '<div class="cta"><h2>Want a human read?</h2><p>Cover Check is $29: written notes from Sarah on what\'s working, what\'s holding the cover back, and what to fix first. Full refund within 5 business days of receiving your critique, no reason needed.</p>' +
      '<div class="cta-row"><a class="btn" id="cta-check" href="' +
      COVER_CHECK +
      q +
      '">Get Cover Check, $29</a><a class="btn ghost" id="cta-design" href="' +
      COVER_DESIGN +
      q +
      '">Or Cover Design, $99</a></div></div></div>';
    var c = document.getElementById("cta-check");
    var d = document.getElementById("cta-design");
    if (c) c.addEventListener("click", function () {
      count("shelf_test_to_cover_check");
    });
    if (d) d.addEventListener("click", function () {
      count("shelf_test_to_cover_design");
    });
  }

  function setCover(src, fromSample) {
    coverSrc = src;
    els.dropThumb.src = src;
    showDrop(true);
    renderShelf();
    showLoading();
    analyze(src)
      .then(function (result) {
        showReport(result);
        count(fromSample ? "shelf_test_sample" : "shelf_test_analyze");
      })
      .catch(function () {
        showError("Could not read that image. Try a PNG, JPEG, or WebP under 8 MB.");
      });
  }

  function acceptFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      showError("Please upload an image file (PNG, JPEG, or WebP).");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showError("That file is over 8 MB. Compress it a little and try again.");
      return;
    }
    clearObjectUrl();
    objectUrl = URL.createObjectURL(file);
    setCover(objectUrl, false);
  }

  function reset() {
    clearObjectUrl();
    coverSrc = null;
    els.file.value = "";
    showDrop(false);
    renderShelf();
    showIdle();
  }

  // Carry UTM tags on static CTAs in the footer of results (set after report).
  if (location.search) {
    if (els.toCheck) els.toCheck.href = COVER_CHECK + location.search;
    if (els.toDesign) els.toDesign.href = COVER_DESIGN + location.search;
  }

  els.genre.addEventListener("change", function () {
    renderShelf();
    count("shelf_test_genre");
  });
  els.btnChoose.addEventListener("click", function () {
    els.file.click();
  });
  els.btnReplace.addEventListener("click", function () {
    els.file.click();
  });
  els.btnClear.addEventListener("click", reset);
  els.btnSample.addEventListener("click", function () {
    clearObjectUrl();
    els.title.value = "Eden's Fall";
    els.genre.value = "fantasy";
    setCover(SAMPLE, true);
  });
  els.file.addEventListener("change", function () {
    acceptFile(els.file.files && els.file.files[0]);
  });

  ["dragenter", "dragover"].forEach(function (ev) {
    els.drop.addEventListener(ev, function (e) {
      e.preventDefault();
      els.drop.classList.add("drop-over");
    });
  });
  els.drop.addEventListener("dragleave", function () {
    els.drop.classList.remove("drop-over");
  });
  els.drop.addEventListener("drop", function (e) {
    e.preventDefault();
    els.drop.classList.remove("drop-over");
    acceptFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
  });

  renderShelf();
  showIdle();
})();
