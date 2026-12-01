(function () {
  var form = document.getElementById("qb-survey-quick");
  if (!form) return;

  var publishOk = document.getElementById("publish_ok");
  var publishFields = document.getElementById("publish-fields");
  var ackWrap = document.getElementById("complimentary-ack-wrap");
  var ack = document.getElementById("complimentary_ack");
  var btn = document.getElementById("survey-btn");
  var err = document.getElementById("survey-err");
  var ok = document.getElementById("survey-ok");

  function syncPublish() {
    var on = !!(publishOk && publishOk.checked);
    if (publishFields) publishFields.hidden = !on;
    form.querySelectorAll('input[name="name_style"]').forEach(function (r) {
      r.disabled = !on;
      r.required = on;
      if (!on) r.checked = false;
    });
    if (ackWrap) ackWrap.hidden = !on;
    if (ack) {
      ack.disabled = !on;
      ack.required = on;
      if (!on) ack.checked = false;
    }
  }

  if (publishOk) publishOk.addEventListener("change", syncPublish);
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
    fetch("/survey/quick/", {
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
