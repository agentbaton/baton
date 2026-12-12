import './theme.js';
// Entry for index.html — first-paint modules only.
// Viewer libs and modules are loaded
// lazily by globals.js -> loadViewerLibs(), triggered after the inline shell renders
// the device list. Diff rendering stays deferred until an Edit is expanded.

import { EMBED } from './state.js';
import './api.js';
import { showToast } from './components/toast.js';
import { onDeviceOnline, request } from './v2/direct-transport.js';
import { confirmDialog } from './components/confirm-dialog.js';
import './components/skeleton.js';
import '../css/back-button.css';
import '../css/breadcrumb.css';
import '../css/file-icons.css';
import '../css/loading.css';
import '../css/project-files.css';
import '../css/git-status.css';
import '../css/workspace-header.css';
import '../css/copy.css';
import './globals.js';   // defines window.loadViewerLibs (does NOT download libs yet)
import './app.js';
import './preview-prewarm.js';
import './project/browser.js';
import './scroll-indicator.js';
import './side-panel.js';
import { initMacosZoom } from './macos-zoom.js';
import { initPageZoomShortcuts } from './page-zoom.js';
import { initMacosTabs } from './macos-tabs.js';
import { initSystemBack } from './system-back.js';
import { initMobileNotifications } from './mobile-notifications.js';
import { applyI18n, getLocale, t } from './i18n/index.js';

applyI18n();
// The language this page is drawn in, for the home snapshot taken when Settings opens (index.html restores it).
try { sessionStorage.setItem('baton-page-preview-locale', getLocale()); } catch {}
initMacosZoom();
initPageZoomShortcuts();
initMacosTabs();
if (!EMBED) {
  initSystemBack();
  void initMobileNotifications();
}

// Replay any clicks queued by the inline shell before app.js was ready.
if (Array.isArray(window.__navQueue)) {
  var q = window.__navQueue;
  window.__navQueue = null;
  for (var i = 0; i < q.length; i++) { try { q[i](); } catch (e) {} }
}

// Preheat viewer libs after 1.5s — yields IPC/main thread to navigation on Tauri.
if (window.__preheatViewer) setTimeout(window.loadViewerLibs, 1500);

// Settings → Add device returns here (history.go(-2), possibly from the back-forward cache): show home,
// where the new computer appears once its Bridge (started only after approval) is online.
addEventListener('pageshow', (event) => {
  const added = sessionStorage.getItem('baton-added');
  if (!added) return;
  if (event.persisted) { location.reload(); return; }
  const label = sessionStorage.getItem('baton-added-name') || added;
  sessionStorage.removeItem('baton-added');
  sessionStorage.removeItem('baton-added-name');
  window.__connecting = label; // home says so until the computer is online
  const home = () => (window.loadDevices ? window.loadDevices() : setTimeout(home, 100));
  home();
  showToast(t('device.added', { name: label }));
  // Only while home is still shown: a user who moved on is not pulled back.
  onDeviceOnline((device) => {
    if (device !== added) return;
    window.__connecting = '';
    if (!location.hash.replace(/^#\/?/, '')) window.loadDevices?.();
  });
});

// A device card's Update (index.html): a Bridge update that has waited a day for idle, applied now on confirmation.
async function confirmBridgeUpdate(pill) {
  const detail = t('device.updateDetail');
  if (!await confirmDialog(t('device.updateTitle', { name: pill.dataset.label }), [[false, t('common.cancel')], [true, t('common.update'), true]], false, detail)) return;
  try {
    await request(pill.dataset.update, 'update_now');
    showToast(t('device.updating', { name: pill.dataset.label }));
    pill.remove();
  } catch (error) {
    showToast(t('device.updateFailed', { error: error.message }));
  }
}
const updatePill = (event) => event.target.closest?.('.update-pill[data-update]');
addEventListener('click', (event) => {
  const pill = updatePill(event);
  if (!pill) return;
  event.preventDefault(); // the card is a link
  event.stopPropagation();
  void confirmBridgeUpdate(pill);
}, true);
addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ') && updatePill(event)) { event.preventDefault(); event.stopPropagation(); void confirmBridgeUpdate(updatePill(event)); }
}, true);
