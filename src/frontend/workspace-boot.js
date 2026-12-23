(function () {
  var html = document.documentElement;
  try {
    var rawTheme = window.localStorage.getItem("aggregator-site-theme-v1");
    if (rawTheme) {
      var parsed = JSON.parse(rawTheme);
      if (parsed && parsed.theme === "new-year") {
        html.setAttribute("data-theme", "new-year");
        html.setAttribute("data-ny-garland", parsed.garland === false ? "off" : "on");
        html.setAttribute("data-ny-snow", parsed.snow === false ? "off" : "on");
      }
    }
  } catch (e) {
    // Ignore storage / JSON errors.
  }

  var isDesktopMedia = false;
  try {
    isDesktopMedia = window.matchMedia("(min-width: 1201px) and (hover: hover) and (pointer: fine)").matches;
  } catch (e) {
    isDesktopMedia = false;
  }
  if (!isDesktopMedia) return;

  var desktopEnabled = true;
  var railCollapsed = false;
  try {
    var rawMode = window.localStorage.getItem("autoservice.desktopWorkspaceEnabled");
    if (rawMode === "0") desktopEnabled = false;
    else if (rawMode === "1") desktopEnabled = true;
    railCollapsed = window.localStorage.getItem("autoservice.desktopRailMode") === "1";
  } catch (e) {
    // Ignore storage errors.
  }

  if (desktopEnabled) {
    html.classList.add("desktop-workspace");
    if (railCollapsed) html.setAttribute("data-dw-rail", "collapsed");
    html.setAttribute("data-dw-booting", "1");
    window.setTimeout(function () {
      html.removeAttribute("data-dw-booting");
    }, 3000);
  }
})();
