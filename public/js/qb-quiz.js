/* Quillbench style quiz (preview). Runs in this browser tab only. Answers are not stored or sent anywhere: no fetch, no cookies, no storage. */
(function () {
  var d = document, root = d.getElementById("qz");
  if (!root) return;
  var Q = [
    { k: "genre", t: "What are you writing?", o: [["thriller", "A thriller or crime novel"], ["romance", "A romance"], ["fantasy", "Fantasy or science fiction"], ["cozy", "A cozy mystery or light fiction"], ["nonfic", "Nonfiction or something else"]] },
    { k: "mood", t: "Which mood fits the story best?", o: [["dark", "Dark and tense"], ["warm", "Warm and playful"], ["epic", "Epic and dramatic"], ["clean", "Clean and modern"]] },
    { k: "look", t: "What should the front cover lean on?", o: [["image", "One strong image"], ["scene", "A painted or illustrated scene"], ["type", "Mostly the title lettering"]] },
    { k: "print", t: "Where will readers find the book?", o: [["ebook", "Ebook and audiobook only"], ["print", "Ebook and print"]] },
    { k: "stage", t: "Where are you with the cover today?", o: [["idea", "I only have an idea"], ["have", "I have a cover and I am not sure it works"], ["new", "I need a new cover made"], ["all", "I want the whole launch covered"]] }
  ];
  var STYLE = {
    genre: { thriller: "Bold, high-contrast title, one strong image, and a limited palette.", romance: "A warm color story, a focal figure or object, and a soft serif or script title that still reads small.", fantasy: "A dramatic central image with a clear light source, and a large title with room around it.", cozy: "Bright, friendly color and playful detail, with a title big enough to read in a thumbnail.", nonfic: "A plain, confident layout where the title states the promise and nothing competes with it." },
    mood: { dark: ["Deep shadows", "One sharp accent color"], warm: ["Warm light tones", "Rounded, friendly lettering"], epic: ["Big scale", "Strong light against dark"], clean: ["Plenty of space", "One typeface family"] },
    look: { image: ["Single focal image"], scene: ["Illustrated scene"], type: ["Type-led layout"] }
  };
  var STAGE = {
    idea: { h: "Start with the free Cover Brief tool", p: "Turn your idea into a clear brief, work out spine width and cover sizes, then decide if you want Cover Design.", href: "/tools/cover-brief/", cta: "Open the Cover Brief tool", id: "quiz_brief" },
    have: { h: "Start with a Cover Check, $29", p: "Written notes on the cover you already have: what works, what is holding it back, and what to fix first. Delivered in 7 business days. The $29 is credited toward Cover Design.", href: "/pricing/cover-check/", cta: "Get Cover Check $29", id: "quiz_cover_check" },
    "new": { h: "Cover Design, $99", p: "An ebook front cover, a 2400x2400 audiobook cover and a 3D book mockup, with 2 rounds of changes. Already have a cover you want checked first? Cover Check is $29.", href: "/pricing/cover/", cta: "See Cover Design $99", id: "quiz_cover_design" },
    all: { h: "Studio Bundle, $499", p: "The cover, the print wrap, a proofread up to 40,000 words and a blurb polish, with 5 rounds included. Prefer a smaller first step? Cover Check is $29.", href: "/pricing/bundle/", cta: "See Studio Bundle $499", id: "quiz_bundle" }
  };
  var ans = {}, step = 0, card = d.getElementById("qz-card");
  function el(tag, cls, txt) { var e = d.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function bar() { var b = el("div", "qz-bar"); b.setAttribute("aria-hidden", "true"); Q.forEach(function (q, i) { b.appendChild(el("span", i <= step ? "on" : "")); }); return b; }
  function ask() {
    var q = Q[step]; card.textContent = ""; card.appendChild(bar());
    var c = el("p", "qz-count", "Question " + (step + 1) + " of " + Q.length); card.appendChild(c);
    var fs = el("fieldset", "qz-step"), lg = el("legend", "", q.t); lg.tabIndex = -1; fs.appendChild(lg);
    var box = el("div", "qz-opts");
    q.o.forEach(function (o, i) {
      var lab = el("label", "qz-opt"), inp = d.createElement("input"); inp.type = "radio"; inp.name = q.k; inp.value = o[0]; inp.id = "qz-" + q.k + i;
      if (ans[q.k] === o[0]) inp.checked = true;
      inp.addEventListener("change", function () { ans[q.k] = o[0]; nxt.disabled = false; });
      lab.appendChild(inp); lab.appendChild(el("span", "", o[1])); box.appendChild(lab);
    });
    fs.appendChild(box); card.appendChild(fs);
    var nav = el("div", "qz-nav");
    var nxt = el("button", "btn", step === Q.length - 1 ? "See my result" : "Next"); nxt.type = "button"; nxt.disabled = !ans[q.k];
    nxt.addEventListener("click", function () { if (!ans[q.k]) return; if (step < Q.length - 1) { step++; ask(); lg2(); } else result(); });
    nav.appendChild(nxt);
    if (step > 0) { var bk = el("button", "qz-back", "Back"); bk.type = "button"; bk.addEventListener("click", function () { step--; ask(); lg2(); }); nav.appendChild(bk); }
    card.appendChild(nav);
  }
  function lg2() { var l = card.querySelector("legend"); if (l) l.focus({ preventScroll: true }); }
  function result() {
    card.textContent = ""; var wrap = el("div", "qz-res qz-step");
    var h = el("h2", "", "Your style notes"); h.tabIndex = -1; wrap.appendChild(h);
    var sb = el("div", "qz-block"); sb.appendChild(el("h3", "", "What tends to work for this kind of book"));
    sb.appendChild(el("p", "", STYLE.genre[ans.genre]));
    var tags = el("ul", "qz-tags"); STYLE.mood[ans.mood].concat(STYLE.look[ans.look]).forEach(function (t) { tags.appendChild(el("li", "", t)); }); sb.appendChild(tags);
    wrap.appendChild(sb);
    var st = STAGE[ans.stage], tb = el("div", "qz-block"); tb.appendChild(el("h3", "", "Where to start")); tb.appendChild(el("p", "", st.h + "."));
    tb.appendChild(el("p", "", st.p));
    if (ans.print === "print" && ans.stage !== "all") tb.appendChild(el("p", "", ans.stage === "new" ? "Printing the book? Add the Print Wrap for $59, or $158 with the cover." : "Printing the book? When you move to a new cover, the Print Wrap is $59 on top, or $158 with the cover."));
    if (ans.print === "print" && ans.stage === "all") tb.appendChild(el("p", "", "The print wrap is already included."));
    wrap.appendChild(tb);
    var nav = el("div", "qz-nav"), a = el("a", "btn", st.cta); a.href = st.href; a.setAttribute("data-cta", st.id); nav.appendChild(a);
    var rt = el("button", "qz-back", "Start over"); rt.type = "button"; rt.addEventListener("click", function () { ans = {}; step = 0; ask(); lg2(); }); nav.appendChild(rt);
    wrap.appendChild(nav);
    wrap.appendChild(el("p", "qz-note", "General guidance, not a critique of your cover. Your answers stay in this tab and are not saved or sent."));
    card.appendChild(wrap); h.focus({ preventScroll: false });
  }
  root.hidden = false; d.documentElement.classList.add("qz-on"); window.__qz = 1; ask();
})();
