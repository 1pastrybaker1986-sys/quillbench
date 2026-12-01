(function () {
  var empty = document.getElementById("empty");
  var cards = document.getElementById("cards");
  var avg = document.getElementById("avg");
  if (!cards) return;

  function starsText(n) {
    var v = Number(n);
    if (!v || v < 1) return "";
    v = Math.max(1, Math.min(5, Math.round(v)));
    return v + " out of 5";
  }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text != null) node.textContent = text;
    return node;
  }

  function render(data) {
    var reviews = (data && Array.isArray(data.reviews)) ? data.reviews : [];
    var min = (data && Number(data.min_for_average)) || 5;

    if (!reviews.length) {
      if (empty) empty.hidden = false;
      cards.hidden = true;
      cards.innerHTML = "";
      if (avg) {
        avg.hidden = true;
        avg.textContent = "";
      }
      return;
    }

    if (empty) empty.hidden = true;
    cards.hidden = false;
    cards.innerHTML = "";

    if (avg) {
      if (reviews.length >= min) {
        var sum = 0;
        var count = 0;
        reviews.forEach(function (r) {
          var n = Number(r.overall);
          if (n >= 1 && n <= 5) { sum += n; count += 1; }
        });
        if (count) {
          avg.hidden = false;
          avg.textContent = "Average of " + (sum / count).toFixed(1) + " out of 5, from " + count + " published comments.";
        } else {
          avg.hidden = true;
        }
      } else {
        avg.hidden = true;
        avg.textContent = "";
      }
    }

    reviews.forEach(function (r) {
      var card = el("article", { "class": "card" });
      var who = r.display_name || "A client";
      card.appendChild(el("p", { "class": "who" }, who));
      var metaBits = [];
      if (r.service_label) metaBits.push(r.service_label);
      if (r.genre) metaBits.push(r.genre);
      if (r.book_title) metaBits.push(r.book_title);
      if (r.date_label) metaBits.push(r.date_label);
      if (r.overall) metaBits.push(starsText(r.overall));
      if (metaBits.length) card.appendChild(el("p", { "class": "meta" }, metaBits.join(" · ")));
      if (r.comment) card.appendChild(el("blockquote", { "class": "quote" }, r.comment));
      if (r.aspects && r.aspects.length) {
        var list = el("ul", { "class": "aspects" });
        r.aspects.forEach(function (a) {
          if (!a || !a.label) return;
          var li = el("li");
          li.appendChild(el("span", null, a.label));
          li.appendChild(el("span", { "class": "stars-text" }, starsText(a.rating)));
          list.appendChild(li);
        });
        card.appendChild(list);
      }
      if (r.disclosure) {
        card.appendChild(el("p", { "class": "disclosure" }, r.disclosure));
      }
      cards.appendChild(card);
    });
  }

  fetch("/testimonials/testimonials.json", { cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("status " + r.status); return r.json(); })
    .then(render)
    .catch(function () {
      if (empty) empty.hidden = false;
    });
})();
