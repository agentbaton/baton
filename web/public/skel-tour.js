// DEBUG (debug/duo-coldstart only): mock login so the cold start reaches Home without a server.
(function () {
  try {
    if (!localStorage.getItem('_ak')) { localStorage.setItem('_ak', btoa('bt_mock')); localStorage.setItem('_as', location.origin); localStorage.setItem('baton-theme', 'dark'); }
    localStorage.removeItem('apeek_home_cache'); // LAB: every start draws the skeleton
  } catch (e) {}
})();
