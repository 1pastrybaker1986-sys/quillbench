/**
 * Save-failed warning for the writing app.
 * Wording, button label, colors, and 44px download control come from
 * plan #8 r6 (6af5168b) SaveFailedWarning / saveStatus / downloadManuscript.
 * This preview does not take #8's IndexedDB or version history (a separate
 * worker is rebuilding those).
 *
 * When a localStorage write fails (quota or any other error), show a visible
 * warning and keep the latest text in memory so a later read still sees it
 * and the writer can download a .md copy. A later successful write clears
 * the warning. No network, no secrets, no cloud-save calls.
 */
(function () {
  "use strict";

  var SAVE_FAILED_MESSAGE =
    "The latest changes weren't saved. Export a copy so you don't lose them.";
  var BOOKS_KEY = "quillbench.books.v1";
  var PREFIX = "quillbench.";

  var pending = Object.create(null);
  var visible = false;
  var banner = null;

  function isTracked(key) {
    return typeof key === "string" && key.indexOf(PREFIX) === 0;
  }

  function bookSlug(title) {
    var s = String(title || "manuscript")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return s || "manuscript";
  }

  function parseBooks() {
    var raw = pending[BOOKS_KEY];
    if (raw == null) {
      try {
        raw = Storage.prototype.getItem.call(localStorage, BOOKS_KEY);
      } catch (e) {
        raw = null;
      }
    }
    if (!raw) return [];
    try {
      var list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function currentDraft() {
    var area = document.querySelector('textarea[aria-label="Manuscript"]');
    var typed = area && typeof area.value === "string" ? area.value : null;
    var books = parseBooks();
    var book = null;
    var i;
    for (i = 0; i < books.length; i++) {
      var b = books[i];
      if (!b || typeof b !== "object") continue;
      if (!book) book = b;
      else if (String(b.updatedAt || "") > String(book.updatedAt || "")) book = b;
    }
    if (typed != null && book) {
      for (i = 0; i < books.length; i++) {
        if (books[i] && books[i].manuscriptText === typed) {
          book = books[i];
          break;
        }
      }
    }
    var title = (book && book.title) || "Untitled manuscript";
    var text = typed != null ? typed : (book && book.manuscriptText) || "";
    return { title: title, text: text };
  }

  function downloadCopy() {
    var draft = currentDraft();
    var filename = bookSlug(draft.title) + ".md";
    var blob = new Blob([draft.text], { type: "text/markdown;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function bodyPad(on) {
    var h = 0;
    if (on && banner) h = Math.ceil(banner.getBoundingClientRect().height);
    document.documentElement.style.scrollPaddingTop = on ? h + "px" : "";
    if (document.body) document.body.style.paddingTop = on ? h + "px" : "";
  }

  function hideWarning() {
    if (!visible) return;
    visible = false;
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = null;
    bodyPad(false);
  }

  function showWarning() {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", showWarning, { once: true });
      return;
    }
    if (!banner) {
      banner = document.createElement("div");
      banner.className = "save-failed-warning";
      banner.setAttribute("role", "alert");
      banner.setAttribute("data-testid", "save-failed-warning");
      var p = document.createElement("p");
      p.className = "save-failed-warning-text";
      p.textContent = SAVE_FAILED_MESSAGE;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "save-failed-export";
      btn.setAttribute("data-testid", "save-failed-export");
      btn.textContent = "Download a copy";
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        downloadCopy();
      });
      banner.appendChild(p);
      banner.appendChild(btn);
    }
    if (!banner.parentNode) document.body.appendChild(banner);
    visible = true;
    bodyPad(true);
  }

  function pendingCount() {
    var n = 0;
    for (var k in pending) {
      if (Object.prototype.hasOwnProperty.call(pending, k)) n += 1;
    }
    return n;
  }

  var proto = Storage.prototype;
  var nativeSet = proto.setItem;
  var nativeGet = proto.getItem;
  var nativeRemove = proto.removeItem;
  var nativeClear = proto.clear;

  proto.setItem = function (key, value) {
    try {
      nativeSet.call(this, key, value);
      if (this === localStorage && isTracked(key)) {
        delete pending[key];
        if (pendingCount() === 0) hideWarning();
      }
    } catch (err) {
      if (this === localStorage && isTracked(key)) {
        pending[key] = String(value);
        showWarning();
        return;
      }
      throw err;
    }
  };

  proto.getItem = function (key) {
    if (this === localStorage && isTracked(key) && Object.prototype.hasOwnProperty.call(pending, key)) {
      return pending[key];
    }
    return nativeGet.call(this, key);
  };

  proto.removeItem = function (key) {
    if (this === localStorage && isTracked(key)) {
      delete pending[key];
      if (pendingCount() === 0) hideWarning();
    }
    return nativeRemove.call(this, key);
  };

  proto.clear = function () {
    if (this === localStorage) {
      pending = Object.create(null);
      hideWarning();
    }
    return nativeClear.call(this);
  };
})();
