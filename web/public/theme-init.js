(function () {
  var key = 'baton-theme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var preference = 'system';
  function valid(value) { return value === 'system' || value === 'light' || value === 'dark'; }
  function resolve(value) { return value === 'system' ? (media && !media.matches ? 'light' : 'dark') : value; }
  function apply(value, save) {
    var next = valid(value) ? value : 'system';
    var mode = resolve(next);
    var changed = root.dataset.theme !== mode || preference !== next;
    preference = next;
    root.dataset.themePreference = next;
    root.dataset.theme = mode;
    root.style.colorScheme = mode;
    if (save) { try { localStorage.setItem(key, next); } catch (_) {} }
    if (changed) window.dispatchEvent(new CustomEvent('themechange', { detail: mode }));
    return mode;
  }
  var initial;
  try { initial = localStorage.getItem(key); } catch (_) {}
  if (!valid(initial)) {
    initial = window.__BATON_NATIVE_THEME__;
    try { if (window.BatonAndroid) initial = window.BatonAndroid.getTheme(); } catch (_) {}
    try { if (window.harmonyBridge && window.harmonyBridge.getTheme) initial = window.harmonyBridge.getTheme(); } catch (_) {}
  }
  // Until 2.0.4 the default was dark: a signed-in page that never chose keeps it; new installs follow the system.
  if (!valid(initial)) {
    var signedIn = false;
    try { signedIn = !!localStorage.getItem('_ak'); } catch (_) {}
    // Saved either way: a new user who then signs in is not mistaken for one from before 2.0.4.
    initial = signedIn ? 'dark' : 'system';
    try { localStorage.setItem(key, initial); } catch (_) {}
  }
  window.batonTheme = {
    preference: function () { return preference; },
    set: function (value) { return apply(value, true); },
  };
  apply(initial, false);
  if (media) {
    var follow = function () { if (preference === 'system') apply('system', false); };
    if (media.addEventListener) media.addEventListener('change', follow); else if (media.addListener) media.addListener(follow);
  }
  window.addEventListener('storage', function (event) {
    if (event.key === key) apply(event.newValue, false);
  });
})();
