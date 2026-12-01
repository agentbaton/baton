(function () {
  var ua = navigator.userAgent || '';
  var platform = navigator.platform || '';
  var isiPadDesktopMode = platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  var isMobileOS = /Android|iPhone|iPad|iPod/i.test(ua) || isiPadDesktopMode;
  // The HarmonyOS shell serves its pages from app://; its system browser shares the UA.
  var isHarmonyShell = /^app:/.test((window.location && window.location.protocol) || '');
  var isNativeMobile = (!!window.__TAURI_INTERNALS__ && isMobileOS) || isHarmonyShell;
  var isTouchBrowser = (navigator.maxTouchPoints || 0) > 0
    && !!window.matchMedia?.('(pointer: coarse)').matches;
  var isMobileLayout = isNativeMobile || isMobileOS || /Mobile|HarmonyOS|OpenHarmony/i.test(ua) || isTouchBrowser;

  // Reuse the existing mobile CSS in browsers; keep app-only behavior separate.
  document.documentElement.classList.toggle('native-mobile', isMobileLayout);
  document.documentElement.classList.toggle('native-mobile-app', isNativeMobile);
  window.__BATON_NATIVE_MOBILE__ = isNativeMobile;
  window.__BATON_MOBILE_LAYOUT__ = isMobileLayout;

  // The window height before a keyboard took part of it (a keyboard changes only the height), so
  // layout that depends on height does not flip while typing (Android resizes the page for it).
  var baseWidth = 0, baseHeight = 0;
  window.__batonBaseHeight = function () {
    if (window.innerWidth !== baseWidth) { baseWidth = window.innerWidth; baseHeight = 0; }
    return baseHeight = Math.max(baseHeight, window.innerHeight || 0);
  };
  function syncShortLandscape() {
    var height = window.__batonBaseHeight();
    document.documentElement.classList.toggle('short-landscape', window.innerWidth > height && height <= 500);
  }
  syncShortLandscape();
  window.addEventListener?.('resize', syncShortLandscape);
})();
