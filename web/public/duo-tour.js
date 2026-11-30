// DEBUG (debug/iphone-duo only): mock login, one scene per app launch, and a layout readout overlay.
(function () {
  try {
    if (!localStorage.getItem('_ak')) { localStorage.setItem('_ak', btoa('bt_mock')); localStorage.setItem('_as', location.origin); localStorage.setItem('baton-theme', 'dark'); }
    var S = '#/pc-mac/-Users-alex-code-storefront/6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11';
    var scene = sessionStorage.getItem('duoScene');
    if (!scene && /index\.html|\/$/.test(location.pathname)) {
      var n = +(localStorage.getItem('duoN') || 0);
      localStorage.setItem('duoN', n + 1);
      scene = 'home';
      sessionStorage.setItem('duoScene', scene);
      if (scene !== 'home' && !location.hash) location.hash = S;
      if (scene === 'approve') setTimeout(function () {
        window.__push && window.__push({ action: 'permission_request', sessionId: '6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11', requestId: 'r1',
          kind: 'tool', toolName: 'Bash', input: { command: 'git push origin fix/checkout', description: 'Push the branch' },
          sessionScope: { label: 'Allow git push in this session' } });
      }, 6000);
    }
    function v(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '-'; }
    function tick() {
      var b = document.getElementById('duo-readout');
      if (!b && document.body) {
        b = document.createElement('div'); b.id = 'duo-readout';
        b.style.cssText = 'display:none;position:fixed;left:50%;bottom:30%;transform:translateX(-50%);z-index:2147483647;background:rgba(200,0,120,.85);color:#fff;font:11px/1.3 Menlo,monospace;padding:3px 6px;border-radius:4px;pointer-events:none;white-space:pre';
        document.body.appendChild(b);
      }
      var p = document.getElementById('duo-probe');
      if (!p && document.body) { p = document.createElement('div'); p.id = 'duo-probe'; p.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'; document.body.appendChild(p); }
      var cs = p && getComputedStyle(p);
      if (b) b.textContent = (cs ? 'env t/b/l/r ' + [cs.paddingTop, cs.paddingBottom, cs.paddingLeft, cs.paddingRight].join(' ') + '\n' : '') + (scene || '?') + ' ' + innerWidth + 'x' + innerHeight + ' @' + devicePixelRatio + ' scr ' + screen.width + 'x' + screen.height +
        '\nsat/sab/sal/sar ' + [v('--sat'), v('--sab'), v('--sal'), v('--sar')].join(' ') +
        '\nland=' + matchMedia('(orientation: landscape)').matches + ' side=' + matchMedia('(min-width: 768px) and (hover: hover) and (pointer: fine)').matches +
        ' coarse=' + matchMedia('(pointer: coarse)').matches + ' hover=' + matchMedia('(hover: hover)').matches;
    }
    setInterval(tick, 400);
    // Lab remote control: the runner serves the next command on 127.0.0.1:8765 ("<id>\n<js>").
    var last = '';
    setInterval(function () {
      fetch('http://127.0.0.1:8765/cmd', { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
        var i = t.indexOf('\n'), id = t.slice(0, i);
        if (id && id !== last) { last = id; try { (0, eval)(t.slice(i + 1)); } catch (e) {} }
      }).catch(function () {});
    }, 300);
  } catch (e) {}
})();
