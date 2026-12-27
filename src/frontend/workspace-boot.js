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

  function detectPcCapableDevice() {
    try {
      var ua = (window.navigator && window.navigator.userAgent) || "";
      if (window.navigator && window.navigator.userAgentData && window.navigator.userAgentData.mobile === true) {
        return false;
      }
      if (/Android|iPhone|iPod|Mobile|IEMobile|Opera Mini/i.test(ua)) {
        return false;
      }
      if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
        return false;
      }
      var screenW = (window.screen && Number(window.screen.width)) || 0;
      if (screenW > 0 && screenW <= 480) {
        return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  if (!detectPcCapableDevice()) return;
  html.classList.add("dw-pc-device");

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
