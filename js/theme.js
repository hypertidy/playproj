// Dark or light page. Loaded as a plain script in <head> (not deferred), so
// the theme is on <html> before anything is drawn and no page flashes dark.
//
// - the choice is kept in localStorage ("playproj-theme") across pages;
// - ?theme=light or ?theme=dark in the address wins (for embeds and links),
//   without being stored;
// - a change in one tab (or the gallery around a framed page) reaches the others;
// - with neither, the page is dark, as it was designed.
//
// Light mode is CSS only (css/app.css, :root[data-theme="light"]): the panel,
// pages list and reading pages go light, and the view keeps its dark palette.
(function () {
  "use strict";
  var KEY = "playproj-theme";
  var root = document.documentElement;

  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  var asked = new URLSearchParams(location.search).get("theme");
  var theme = asked === "light" || asked === "dark" ? asked : stored() === "light" ? "light" : "dark";
  root.setAttribute("data-theme", theme);

  function label(btn) {
    var light = root.getAttribute("data-theme") === "light";
    btn.textContent = light ? "Dark mode" : "Light mode";
    btn.setAttribute("aria-pressed", light ? "true" : "false");
    btn.title = light ? "Switch to a dark page" : "Switch to a light page";
  }

  function addButton() {
    var head = document.querySelector("header");
    if (!head || new URLSearchParams(location.search).has("embed")) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-toggle small";
    label(btn);
    btn.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem(KEY, next); } catch (e) { /* private mode */ }
      label(btn);
    });
    head.insertBefore(btn, head.firstChild);
  }
  // another tab or a framed page changed it: follow (unless the address asked)
  window.addEventListener("storage", function (e) {
    if (e.key !== KEY || asked === "light" || asked === "dark") return;
    root.setAttribute("data-theme", e.newValue === "light" ? "light" : "dark");
    var btn = document.querySelector(".theme-toggle");
    if (btn) label(btn);
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButton);
  else addButton();
})();
