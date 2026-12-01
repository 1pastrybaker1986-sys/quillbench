(function () {
  var form = document.getElementById("qb-survey");
  if (!form) return;

  var service = document.getElementById("service");
  var otherInput = document.getElementById("service_other");
  var otherLabel = document.getElementById("service-other-label");
  var publishOk = document.getElementById("publish_ok");
  var publishFields = document.getElementById("publish-fields");
  var complimentary = document.getElementById("complimentary");
  var ackWrap = document.getElementById("complimentary-ack-wrap");
  var ack = document.getElementById("complimentary_ack");
  var comment = document.getElementById("comment");
  var commentNote = document.getElementById("comment-note");
  var btn = document.getElementById("survey-btn");
  var err = document.getElementById("survey-err");
  var ok = document.getElementById("survey-ok");

  var SERVICE_BLOCKS = {
    "cover-check": "aspects-cover-check",
    "cover-design": "aspects-cover-design",
    "cover-design-wrap": "aspects-cover-design-wrap",
    "brief": "aspects-brief",
    "bundle": "aspects-bundle"
  };

  function setBlock(el, on) {
    if (!el) return;
    el.hidden = !on;
    el.querySelectorAll("input, select, textarea").forEach(function (field) {
      if (on) {
        field.disabled = false;
        if (field.type === "radio" && field.closest(".star-set")) {
          field.required = true;
        }
      } else {
        field.required = false;
        field.disabled = true;
        if (field.type === "radio" || field.type === "checkbox") field.checked = false;
        else if (field !== otherInput) { /* keep other handled separately */ }
      }
    });
  }

  function syncService() {
    var value = service.value;
    Object.keys(SERVICE_BLOCKS).forEach(function (key) {
      setBlock(document.getElementById(SERVICE_BLOCKS[key]), key === value);
    });
    var showOther = value === "other";
    if (otherLabel) otherLabel.hidden = !showOther;
    if (otherInput) {
      otherInput.hidden = !showOther;
      otherInput.disabled = !showOther;
      otherInput.required = showOther;
      if (!showOther) otherInput.value = "";
    }
  }

  function syncPublish() {
    var on = !!(publishOk && publishOk.checked);
    if (publishFields) publishFields.hidden = !on;
    form.querySelectorAll('input[name="name_style"]').forEach(function (r) {
      r.disabled = !on;
      r.required = on;
      if (!on) r.checked = false;
    });
    ["publish_title", "publish_cover", "publish_ads", "publish_improve"].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.disabled = !on;
      if (!on) el.checked = false;
    });
    if (comment) {
      comment.required = on;
      if (commentNote) {
        commentNote.textContent = on
          ? "Required if we may publish it. A few sentences is plenty, in your own words."
          : "Optional, unless you ask us to publish it. A few sentences is plenty.";
      }
    }
    syncComplimentary();
  }

  function syncComplimentary() {
    var pub = !!(publishOk && publishOk.checked);
    var comp = !!(complimentary && complimentary.checked);
    var needAck = pub && comp;
    if (ackWrap) ackWrap.hidden = !needAck;
    if (ack) {
      ack.disabled = !needAck;
      ack.required = needAck;
      if (!needAck) ack.checked = false;
    }
  }

  if (service) {
    service.addEventListener("change", syncService);
    syncService();
  }
  if (publishOk) publishOk.addEventListener("change", syncPublish);
  if (complimentary) complimentary.addEventListener("change", syncComplimentary);
  syncPublish();

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (err) {
      err.classList.add("hidden");
      err.textContent = "";
    }
    if (!form.reportValidity()) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sending…";
    }
    var body = new URLSearchParams(new FormData(form)).toString();
    fetch("/survey/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body
    })
      .then(function (r) {
        if (!r.ok) throw new Error("status " + r.status);
        form.classList.add("hidden");
        if (ok) ok.classList.remove("hidden");
        if (ok && ok.focus) ok.setAttribute("tabindex", "-1"), ok.focus();
      })
      .catch(function () {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Try again";
        }
        if (err) {
          err.textContent = "That didn't go through, so your answers were not saved. Check your connection and try again, or email sarah@brundigebusiness.com.";
          err.classList.remove("hidden");
        }
      });
  });
})();
