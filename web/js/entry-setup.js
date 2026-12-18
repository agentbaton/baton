import { mountThemeSettings } from './theme.js';
// Entry for setup.html — install command + Start URL QR
import { defaultServer, state } from './state.js';
import './api.js';
import { mountBackButton } from './components/back-button.js';
import { attachPageEdgeBackGesture } from './edge-back.js';
import '../css/back-button.css';
import qrcode from 'qrcode-generator';
import { initSystemBack } from './system-back.js';
import { CHECK_ICON_SVG } from './components/icons.js';
import { initMacosTabs, setNativeTabTitle } from './macos-tabs.js';
import { initMobileNotifications, mountNotificationSettings } from './mobile-notifications.js';
import { mountTextSizeSettings } from './text-size-settings.js';
import { initPageZoomShortcuts } from './page-zoom.js';
import { recoveryKey, removeDevice, viaComputer } from './v2/pairing.js';
import { openAddDevice } from './v2/add-device.js';
import { cachedOnlineDevices, connect, devices, relayFrameBytes, request } from './v2/direct-transport.js';
import { toPhrase } from './v2/recovery.js';
import { confirmDialog } from './components/confirm-dialog.js';
import { showToast } from './components/toast.js';
import { COPY_ICON } from './copy.js';
import { showCenteredModal, hideCenteredModal } from './components/modal-viewport.js';
import { routeExternalLinks } from './native-shell.js';
import { LOCALES, applyI18n, getLocalePreference, setLocalePreference, t } from './i18n/index.js';

initMacosTabs();
initPageZoomShortcuts();
routeExternalLinks();
applyI18n();
setNativeTabTitle(t('settings.title'));

(function () {
  // Auth guard: handle ?key= URL param, redirect if missing key
  var urlKey = new URLSearchParams(location.search).get('key');
  if (urlKey) {
    setCredentials(urlKey, defaultServer());
    history.replaceState(null, '', location.pathname);
  }
  if (!state.KEY) { location.replace('landing.html'); return; }
  mountTextSizeSettings();
  mountNotificationSettings();
  void initMobileNotifications();
  // The App socket, for in-app alerts (mobile-notifications.js), again when shown. On AWS a Bridge sends them only
  // to Apps it has heard from: a one-way hello (no handler, ignored) makes this connection known.
  var join = function () {
    connect();
    devices().then(function () { if (!relayFrameBytes()) cachedOnlineDevices().forEach(function (d) { request(d, 'hello', {}, { oneWay: true }).catch(function () {}); }); }).catch(function () {});
  };
  join();
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') join(); });
  mountThemeSettings();
  mountLanguageSettings();

  function fromIndex() {
    var referrer = document.referrer ? new URL(document.referrer) : null;
    return referrer && referrer.origin === location.origin && /\/(?:index\.html)?$/.test(referrer.pathname);
  }

  function leaveSetup() {
    if (!(window.isTauri || window.__TAURI_INTERNALS__)) {
      location.href = 'index.html';
      return;
    }
    sessionStorage.setItem('baton-returning-home', '1');
    if (fromIndex() && history.length > 1) history.back();
    else location.href = 'index.html';
  }

  // The scan icon shows where Add device can scan: the phone apps (as on the sign-in page).
  var nativeApp = !location.origin.startsWith('http') || location.origin.includes('tauri.localhost');
  if ((nativeApp && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) || window.harmonyBridge) {
    document.querySelector('.add-device .scan-icon').removeAttribute('hidden'); // an SVG has no .hidden property
    document.querySelector('.add-device .add-icon').setAttribute('hidden', '');
  }

  // After adding, home is shown: going back past this page when home opened it.
  function addDevice() {
    var backToHome = fromIndex() && history.length > 2;
    openAddDevice({
      underlaySelectors: ['.setup-bar', '.setup-content'],
      onAdded: function () { if (backToHome) history.go(-2); else location.replace('index.html'); },
    });
  }
  document.querySelector('.add-device').addEventListener('click', function (event) { event.preventDefault(); addDevice(); });
  if (location.hash === '#add') { history.replaceState(null, '', location.pathname + location.search); addDevice(); }

  // Only an account created by pairing has a recovery phrase, deletion and Apps to remove (not a paired App
  // of a self-hosted, API-key account).
  var paired = state.KEY.indexOf('bt_') === 0;
  var listing = null;
  var installBase = '';  // the hosted service's short install address (agentbaton.app), if it has one
  // The first frame uses what /devices said last time (or the hosted service's known values); it only corrects.
  var accountStore = 'baton-settings-account';  // cleared with the account (api.js)
  var account = state.SERVER === 'https://api.agentbaton.app' ? { hosted: true, install: 'https://agentbaton.app' } : null;
  try { account = JSON.parse(localStorage.getItem(accountStore)) || account; } catch (_) {}
  if (paired) devices().then(function (body) {
    listing = body;
    account = { hosted: !!body.hosted, install: body.install || '' };
    try { localStorage.setItem(accountStore, JSON.stringify(account)); } catch (_) {}
    applyAccount();
    saveFirstFrame();
  }, function () {});

  // Text content only (the device's own name); never inside an attribute.
  function esc(text) { var el = document.createElement('span'); el.textContent = text; return el.innerHTML; }

  function renderApps() {
    var apps = (listing && listing.apps || []).filter(function (app) { return app.kind === 'app'; });
    document.getElementById('appsRemoveOthers').hidden = apps.length < 3;
    document.getElementById('appsList').innerHTML = apps.map(function (app) {
      var seen = app.lastSeen ? new Date(app.lastSeen * 1000).toLocaleString(document.documentElement.lang) : '';
      return '<div class="agent-thread-row"><span class="agent-thread-copy"><span class="agent-thread-title"><strong>' + esc(app.deviceName)
        + '</strong></span><span class="agent-thread-meta"><small>' + esc(seen) + '</small></span></span>'
        + (app.id === listing.self ? '<span class="app-self">' + esc(t('settings.apps.self')) + '</span>'
          : '<button class="app-remove" type="button" data-id="' + app.id + '">' + esc(t('common.remove')) + '</button>')
        + '</div>';
    }).join('');
  }

  // The Subagents sheet's open/close (app.js), which this page does not load.
  var sheet = document.getElementById('appsSheet');
  window.openAppsSheet = function () {
    renderApps();
    sheet.style.display = 'flex';
    void sheet.offsetWidth;
    sheet.classList.add('open');
    devices().then(function (body) { listing = body; renderApps(); }, function () {});
  };
  window.closeAppsSheet = function () {
    sheet.classList.remove('open');
    setTimeout(function () { if (!sheet.classList.contains('open')) sheet.style.display = 'none'; }, 320);
  };

  function failed(title, error) { return confirmDialog(title, [[true, t('common.ok'), true]], true, error.message); }

  // A lost phone or browser: its token stops and the account key is replaced, as for a computer.
  document.getElementById('appsList').addEventListener('click', async function (event) {
    var button = event.target.closest('.app-remove');
    // The name comes from the listing, never from markup: a device picks its own name.
    var app = button && listing.apps.find(function (candidate) { return candidate.id === button.dataset.id; });
    if (!app || !await confirmDialog(t('common.removeName', { name: app.deviceName }), [[false, t('common.cancel')], [true, t('common.remove'), true]], false,
      t('settings.apps.removeOneDetail'))) return;
    button.disabled = true;
    try {
      listing = await removeDevice('/api/tokens/revoke', { id: button.dataset.id });
      renderApps();
    } catch (e) {
      button.disabled = false;
      await failed(t('settings.apps.removeOneFailed'), e);
    }
  });

  window.removeOtherApps = async function (button) {
    var others = listing.apps.filter(function (app) { return app.kind === 'app' && app.id !== listing.self; });
    if (!others.length || !await confirmDialog(t('settings.apps.removeMany', { count: others.length }), [[false, t('common.cancel')], [true, t('common.remove'), true]], false,
      t('settings.apps.removeManyDetail'))) return;
    button.disabled = true;
    try {
      listing = await removeDevice('/api/tokens/revoke', { ids: others.map(function (app) { return app.id; }).join(',') });
      renderApps();
    } catch (e) {
      await failed(t('settings.apps.removeManyFailed'), e);
    } finally { button.disabled = false; }
  };

  // Opened by Show phrase; Show opens it in place (R sealed under K, from /devices) and the dialog stays.
  var phraseDialog = document.getElementById('phraseDialog');
  var phraseRun = 0;  // a load that finishes after close or reopen is dropped
  phraseDialog.addEventListener('keydown', function (event) { if (event.key === 'Escape') window.closePhrase(); });
  window.showRecoveryPhrase = function () {
    phraseRun++;
    document.getElementById('phraseShow').disabled = false;
    document.getElementById('phraseNote').textContent = t('settings.phrase.note');
    phraseDialog.querySelector('.phrase').hidden = true;
    phraseDialog.querySelector('.cancel').style.display = '';
    document.getElementById('phraseShow').textContent = t('settings.phrase.show');
    showCenteredModal(phraseDialog);
    phraseDialog.querySelector('.modal-box').focus();
  };
  window.closePhrase = function () {
    phraseRun++;
    document.getElementById('phraseWords').textContent = '';
    hideCenteredModal(phraseDialog);
  };
  window.loadPhrase = async function (button) {
    if (!phraseDialog.querySelector('.phrase').hidden) return window.closePhrase();
    button.innerHTML = '<span class="spinner"></span>';
    button.disabled = true;
    var run = phraseRun;
    try {
      var r = await recoveryKey();
      if (!r) throw new Error(t('settings.phrase.offline'));
      var phrase = await toPhrase(r);
      if (run !== phraseRun) return;
      // Shown as it is pasted: words separated by spaces, no numbers.
      document.getElementById('phraseWords').textContent = phrase;
      phraseDialog.querySelector('.phrase .code-btn').innerHTML = COPY_ICON;
      phraseDialog.querySelector('.phrase').hidden = false;
      document.getElementById('phraseNote').textContent = t('settings.phrase.shownNote');
      phraseDialog.querySelector('.cancel').style.display = 'none';
      button.textContent = t('common.done');
    } catch (e) {
      if (run !== phraseRun) return;
      button.textContent = t('settings.phrase.show');
      await failed(t('settings.phrase.failed'), e);
    } finally { if (run === phraseRun) button.disabled = false; }
  };
  window.copyPhrase = function (button) {
    copyText(button, document.getElementById('phraseWords').textContent);
  };

  // Signing back in needs a new code or the recovery phrase (paired) or the Start URL: asked first.
  window.confirmLogout = async function () {
    if (await confirmDialog(t('settings.logoutTitle'), [[false, t('common.cancel')], [true, t('settings.logout'), true]], false,
      t(paired ? 'settings.logoutPaired' : 'settings.logoutStartUrl'))) logout();
  };

  window.deleteAccount = async function () {
    var answer = confirmDialog(t('settings.delete.title'), [[false, t('common.cancel')], [true, t('common.delete'), true]], false,
      t('settings.delete.detail'));
    // Armed after 5 s, like removing a computer on home.
    var button = Array.from(document.querySelectorAll('.modal-overlay .modal-btn.confirm')).pop();
    var left = 5;
    button.classList.add('danger');
    button.disabled = true;
    button.textContent = t('settings.delete.countdown', { seconds: 5 });
    var timer = setInterval(function () {
      button.disabled = --left > 0;
      button.textContent = left > 0 ? t('settings.delete.countdown', { seconds: left }) : t('common.delete');
      if (!left) clearInterval(timer);
    }, 1000);
    if (!await answer) return;
    try {
      await apiPost('/api/account/delete');
      logout();
    } catch (e) {
      await failed(t('settings.delete.failed'), e);
    }
  };

  mountBackButton(document.getElementById('setupBackButton'), leaveSetup);
  initSystemBack({ navigate: () => { leaveSetup(); return true; } });

  // One 15-minute code serves the three tabs, requested only when one is shown: with the API key a start
  // token (the key never appears in them), for a paired App an invite an online computer seals K into.
  var platform = /Win/.test(navigator.platform) ? 'windows' : 'unix';
  var tokenRequest = null;

  function startToken() {
    tokenRequest = tokenRequest || (paired ? viaComputer('pair_invite') : apiPost('/api/auth/start-token')).then(function (result) {
      setTimeout(resetConnect, result.expiresIn * 1000);
      return paired ? result.link : state.SERVER + '/?t=' + result.token;
    }, function (error) { tokenRequest = null; throw error; });
    return tokenRequest;
  }

  // A paired account installs with the public command; an API-key one with its start token.
  function connectText(panel, startUrl) {
    if (panel === 'url') return startUrl;
    if (installBase) return platform === 'windows' ? 'irm ' + installBase + '/install.ps1 | iex' : 'curl -fsSL ' + installBase + '/install | bash';
    var url = paired ? state.SERVER + '/install' : startUrl.replace('/?t=', '/auth/install?t=');
    return platform === 'windows' ? "irm '" + url + (paired ? '?' : '&') + "platform=windows' | iex" : 'curl -sL "' + url + '" | bash';
  }

  var values = {};  // each tab's full text; a code is shown only as its first and last characters

  function resetConnect() {
    tokenRequest = null;
    document.querySelectorAll('.connect .code-block').forEach(function (block) {
      if (paired && block.dataset.panel === 'install') return;  // public, never expires
      delete values[block.dataset.panel];
      block.classList.add('masked');
      block.querySelector('.text').textContent = '••••••••••••••••••••••••••••••••';
    });
    document.querySelector('.connect .qr-frame').classList.remove('ready');
    if (!document.querySelector('[data-panel="qr"]').hidden) reveal().catch(function () {});
  }

  // One code fills all three tabs, so switching tabs never loads again.
  function reveal() {
    return startToken().then(function (startUrl) {
      var code = /[#?&][ct]=([^&]+)/.exec(startUrl)[1];
      document.querySelectorAll('.connect .code-block').forEach(function (block) {
        var text = values[block.dataset.panel] = connectText(block.dataset.panel, startUrl);
        block.querySelector('.text').textContent = text.split(code).join(code.slice(0, 4) + '***' + code.slice(-4));
        block.classList.remove('masked');
      });
      drawQr(startUrl);
    });
  }

  // Copies at once, requesting the code first if needed (the clipboard write starts within the click).
  window.copyConnect = function (button) {
    var panel = button.parentElement.dataset.panel;
    if (values[panel]) return copyText(button, values[panel]);
    button.innerHTML = '<span class="spinner"></span>';
    button.disabled = true;
    copyText(button, reveal().then(function () { return values[panel]; }))
      .catch(function () { button.innerHTML = COPY_ICON; })
      .finally(function () { button.disabled = false; });
  };

  window.selectConnectTab = function (tab) {
    document.querySelectorAll('.connect-tabs .platform-option').forEach(function (button) {
      button.classList.toggle('active', button.dataset.tab === tab);
    });
    document.querySelectorAll('.connect [data-panel]').forEach(function (panel) { panel.hidden = panel.dataset.panel !== tab; });
    if (tab === 'qr' && !document.querySelector('.connect .qr-frame.ready')) reveal().catch(function () {});
  };

  // A paired account's install command is public (no credential): shown as it is.
  function applyAccount() {
    installBase = account && account.install || '';
    var install = document.querySelector('[data-panel="install"]');
    var text = connectText('install', '');
    values.install = text;
    if (install.querySelector('.text').textContent !== text) install.querySelector('.text').textContent = text;
    install.classList.remove('masked');
    if (!account) return;
    document.querySelectorAll('.hosted-only').forEach(function (row) { row.hidden = !account.hosted; });
    hideEmptyGroups();
    // A paired App of a self-hosted stack has no install command it could show (the public one is hosted only).
    var tab = document.querySelector('[data-tab="install"]');
    tab.hidden = !account.hosted;
    if (tab.hidden && tab.classList.contains('active')) window.selectConnectTab('url');
  }
  // A group whose rows are all hidden goes too (CSS :has() needs iOS 15.4).
  function hideEmptyGroups() {
    document.querySelectorAll('.settings-group').forEach(function (group) {
      group.hidden = !group.querySelector('.settings-card > :not([hidden])');
    });
  }
  if (paired) applyAccount();
  hideEmptyGroups();

  function drawQr(startUrl) {
    var qr = qrcode(0, 'M');
    qr.addData(startUrl);
    qr.make();

    var canvas = document.getElementById('qrCanvas');
    var size = 200;
    var cellSize = size / qr.getModuleCount();
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000000';
    for (var r = 0; r < qr.getModuleCount(); r++) {
      for (var c = 0; c < qr.getModuleCount(); c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(c * cellSize, r * cellSize, cellSize + 0.5, cellSize + 0.5);
        }
      }
    }
    canvas.parentElement.classList.add('ready');
  }

  // `text` may be a promise: WebKit only accepts a later value through a ClipboardItem made during the click.
  function copyText(btn, text) {
    var later = function () { return Promise.resolve(text).then(function (value) { return navigator.clipboard.writeText(value); }); };
    var write = typeof text === 'string' || !window.ClipboardItem ? later()
      : navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(function (value) { return new Blob([value], { type: 'text/plain' }); }) })])
        .catch(later);
    return write.then(function () {
      btn.innerHTML = CHECK_ICON_SVG;
      btn.classList.add('copied');
      setTimeout(function () { btn.innerHTML = COPY_ICON; btn.classList.remove('copied'); }, 2000);
    });
  }

  attachPageEdgeBackGesture(leaveSetup, ['.setup-bar', '.setup-content']);

  // The next visit's first frame (setup.html): this page as drawn, form state as attributes, the connect
  // tabs at their start with every code masked (only a paired account's public install command stays).
  function saveFirstFrame() {
    if (!window.__setupFrameKey) return;
    var bar = document.querySelector('.setup-bar').cloneNode(true);
    var settings = document.querySelector('.settings').cloneNode(true);
    var live = document.querySelectorAll('.settings input, .settings option');
    settings.querySelectorAll('input, option').forEach(function (el, i) {
      if (el.type === 'checkbox') el.toggleAttribute('checked', live[i].checked);
      else if (el.tagName === 'OPTION') el.toggleAttribute('selected', live[i].selected);
      else el.setAttribute('value', live[i].value);
    });
    var tab = settings.querySelector('[data-tab="install"]').hidden ? 'url' : 'install';
    settings.querySelectorAll('.connect-tabs .platform-option').forEach(function (button) {
      button.classList.toggle('active', button.dataset.tab === tab);
    });
    settings.querySelectorAll('.connect [data-panel]').forEach(function (panel) {
      panel.hidden = panel.dataset.panel !== tab;
      if (!panel.classList.contains('code-block') || (paired && panel.dataset.panel === 'install')) return;
      panel.classList.add('masked');
      panel.querySelector('.text').textContent = '••••••••••••••••••••••••••••••••';
    });
    settings.querySelectorAll('.connect .code-btn').forEach(function (button) {
      button.innerHTML = COPY_ICON;
      button.classList.remove('copied');
      button.disabled = false;
    });
    settings.querySelector('.qr-frame').classList.remove('ready');
    try {
      localStorage.setItem('baton-settings-frame', JSON.stringify({ key: window.__setupFrameKey, bar: bar.innerHTML, content: settings.innerHTML }));
    } catch (_) {}
  }

  // Languages are named in their own script; "System" follows the page's language.
  function mountLanguageSettings() {
    var select = document.getElementById('languageSelect');
    var value = document.getElementById('languageValue');
    var sync = function () {
      select.replaceChildren.apply(select, [{ id: 'system', name: t('common.system') }].concat(LOCALES).map(function (locale) {
        return new Option(locale.name, locale.id, false, locale.id === getLocalePreference());
      }));
      value.textContent = select.selectedOptions[0].textContent;
    };
    // The page reloads in the new language: text set from code (status, labels) is drawn again too.
    select.addEventListener('change', function () {
      setLocalePreference(select.value).then(function (changed) {
        if (changed) { setTimeout(function () { location.reload(); }, 50); return; }
        sync();
        showToast(t('settings.languageLoadFailed'));
      });
    });
    sync();
  }

  // App version — baked at build time from package.json, shown on all platforms.
  var verEl = document.getElementById('appVersion');
  if (verEl && typeof __APP_VERSION__ !== 'undefined') {
    verEl.textContent = 'v' + __APP_VERSION__;

    // Native shells show the installed package's version and build number.
    var harmony = window.harmonyBridge;
    if (harmony && typeof harmony.appVersion === 'function') {
      try {
        var installed = JSON.parse(harmony.appVersion());
        if (installed.versionCode) {
          verEl.textContent = 'v' + (installed.versionName || __APP_VERSION__) + ' (' + installed.versionCode + ')';
        }
      } catch (_) {}
    } else if (window.__TAURI_INTERNALS__) {
      import('@tauri-apps/api/core').then(function (core) {
        return core.invoke('ios_build_number');
      }).then(function (buildNumber) {
        if (buildNumber) {
          verEl.textContent = 'v' + __APP_VERSION__ + ' (' + buildNumber + ')';
          saveFirstFrame();
        }
      }).catch(function () {});
    }
  }
  document.documentElement.classList.remove('setup-pending');
  saveFirstFrame();
  window.addEventListener('pagehide', saveFirstFrame);
})();
