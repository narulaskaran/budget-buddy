// Runs before the first paint so the page never flashes the wrong theme.
(function () {
  var choice = "system";
  try {
    var stored = localStorage.getItem("bb-theme");
    if (stored === "light" || stored === "dark") choice = stored;
  } catch {
    // Storage can be blocked; follow the system.
  }
  var dark =
    choice === "dark" ||
    (choice === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  var root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  root.dataset.themeChoice = choice;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#090f1f" : "#f5f1ea");
})();
