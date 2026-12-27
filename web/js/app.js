// App state, routing, page loading
import { EMBED, state, threadProject } from './state.js';
import { layoutPixels, layoutRect } from './page-zoom.js';
import {
  invalidateListCache,
  readListCache,
  writeListCache,
} from './list-cache.js';
import { createListPageStore, LIST_PAGE_SIZE } from './list-pagination.js';
import {
  attachEdgeBackGesture,
  markCurrentRoute,
  prepareNavigation,
  savePagePreview,
  takePreviousNavigation,
} from './edge-back.js';
import { runtimeInfo, runtimeOf, RUNTIMES } from './runtimes.js';
import {
  creatableRuntimes,
  newSessionRuntimePreferenceKey,
  nextNewSessionRuntime,
  preferredNewSessionRuntime,
} from './new-session-runtime.js';
import { setBreadcrumbItemsLoading } from './components/breadcrumb.js';
import { attachmentPreviewText } from './components/attachment.js';
import { loadingSpinner, setButtonLoading } from './components/loading.js';
import { updateWsStatusIndicator } from './components/ws-status.js';
import { setNativeTabTitle } from './macos-tabs.js';
import { openProjectTerminal } from './terminal.js';
import { openSessionRename } from './components/session-rename.js';
import { showCenteredModal, hideCenteredModal } from './components/modal-viewport.js';
import { savedTerminalFolder, saveTerminalView } from './terminal-view-state.js';
import { homeProject } from './project/home.js';
import { showToast } from './components/toast.js';
import { removeDevice } from './v2/pairing.js';
import { knownDeviceNames } from './v2/direct-transport.js';
import { parsePreviewTarget } from './preview-link.js';
import { openExternalLink, previewNativeAvailable } from './native-shell.js';
import { CHECK_ICON_SVG, FOLDER_ICON_SVG, GIT_BRANCH_ICON_SVG, TERMINAL_ICON_SVG } from './components/icons.js';
import {
  GIT_DIFF_VIEW_KEY, saveGitDiffView, saveGitStatusView, shouldRestoreGitStatus,
} from './git/view-state.js';
import { deleteProjectDataCache } from './cache/project-data-cache.js';
import {
  browseNewProjectPath,
  closeNewProjectDirectoryPicker,
  newProjectParentDirectory,
  onNewProjectPathInput,
} from './project/directory-picker.js';
import { getLocale, t } from './i18n/index.js';
import {
  activateComposerDraft,
  deactivateComposerDraft,
  initComposerDrafts,
} from './drafts/composer-draft.js';

initComposerDrafts();

var _navVersion = 0;
var _listPrefetches = {};
var _listPages = createListPageStore(12);
var _activeListKey = null;
var _activeListOptions = null;
var LIST_PRELOAD_PX = 1200;
var _pageWasHidden = document.visibilityState === 'hidden';
var _foregroundRefresh = null;
var _agentThreadsCache = new Map();
var AGENT_THREADS_CACHE_LIMIT = 32;
var _navPointer = null;
var _breadcrumbUpdatePending = false;
var _gitStatusModulePromise = null;

// Stubs replaced when loadViewerLibs() resolves — needed on the device-list path.
if (typeof window.disconnectWs !== 'function') window.disconnectWs = function () {};
if (typeof window.updateSpinner !== 'function') window.updateSpinner = function () {};

function osName(os) {
  return { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[os] || os || t('common.unknown');
}

function openGitStatusPage(options) {
  if (!_gitStatusModulePromise) {
    _gitStatusModulePromise = import('./git/status.js').catch(function (error) {
      _gitStatusModulePromise = null;
      throw error;
    });
  }
  return _gitStatusModulePromise.then(function (module) {
    module.openGitStatus(options);
  });
}

function openPreviewPortPrompt() {
  if (!state.appState.device) return;
  void import('./preview.js').then(module => module.showPreviewInput(state.appState.device))
    .catch(error => showStats(`Preview unavailable: ${error.message}`));
}

function timeAgo(iso) {
  var diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return t('time.justNow');
  if (diff < 3600000) return t('time.minutesAgo', { count: Math.floor(diff / 60000) });
  if (diff < 86400000) return t('time.hoursAgo', { count: Math.floor(diff / 3600000) });
  return t('time.daysAgo', { count: Math.floor(diff / 86400000) });
}

var sizeFormats = {};
function formatSize(bytes) {
  var number = function (value, digits) {
    var key = getLocale() + digits;
    sizeFormats[key] = sizeFormats[key] || new Intl.NumberFormat(getLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return sizeFormats[key].format(value);
  };
  if (bytes < 1024) return t('app.sizeBytes', { size: number(bytes, 0) });
  if (bytes < 1048576) return t('app.sizeKB', { size: number(bytes / 1024, 1) });
  return t('app.sizeMB', { size: number(bytes / 1048576, 1) });
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// A quoted JS argument inside an inline handler: the attribute is decoded before the script runs.
function jsArg(s) {
  return esc(String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\n\r\u2028\u2029]/g, ' '));
}

function releaseNavPointer(pointer) {
  if (!pointer || _navPointer !== pointer) return;
  _navPointer = null;
  pointer.waiters.forEach(function (resolve) { resolve(); });
  if (_breadcrumbUpdatePending) setTimeout(updateBreadcrumb, 0);
}

document.addEventListener('pointerdown', function (e) {
  var target = e.target.closest && e.target.closest('.list > .item[data-id], #breadcrumb a');
  if (!target || e.isPrimary === false || (e.pointerType === 'mouse' && e.button !== 0)) return;
  _navPointer = { id: e.pointerId, target: target, waiters: _navPointer ? _navPointer.waiters : [] };
}, true);

document.addEventListener('pointerup', function (e) {
  if (!_navPointer || e.pointerId !== _navPointer.id) return;
  var pointer = _navPointer;
  setTimeout(function () { releaseNavPointer(pointer); }, 500);
}, true);

document.addEventListener('pointercancel', function (e) {
  if (_navPointer && e.pointerId === _navPointer.id) releaseNavPointer(_navPointer);
}, true);

document.addEventListener('click', function (e) {
  if (_navPointer && _navPointer.target.contains(e.target)) releaseNavPointer(_navPointer);
}, true);

function waitForListPointer() {
  if (!_navPointer) return Promise.resolve();
  return new Promise(function (resolve) { _navPointer.waiters.push(resolve); });
}

// ---- Batch-delete selection ----
// Checkbox markup prepended to each item in select mode (CSS slides it in from the left).
function selectBox(id) {
  var on = state.selected.has(id);
  return '<span class="sel-box' + (on ? ' on' : '') + '" data-selid="' + esc(id) + '">'
    + (on ? '<svg viewBox="0 0 16 16" width="12" height="12"><path d="M13 4L6 11l-3-3" stroke="var(--on-accent)" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '')
    + '</span>';
}

function sessionRenameButton(sessionId) {
  return '<button class="session-rename-button" type="button" title="' + esc(t('session.rename')) + '" aria-label="' + esc(t('session.rename')) + '"'
    + ' onclick="event.stopPropagation();openSessionRename(' + (sessionId ? '\'' + jsArg(sessionId) + '\'' : '') + ')">'
    + '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">'
    + '<path d="m16 3 5 5-12 12-6 1 1-6Z M14 5l5 5"/></svg></button>';
}

// Toggle select mode by mutating the live DOM (add/remove the checkbox column) —
// no list re-fetch/re-render, so entering/leaving doesn't flash.
function applySelectModeDom() {
  var list = document.querySelector('.list');
  if (!list) return;
  list.classList.toggle('select-mode', state.selectMode);
  list.querySelectorAll('.item[data-id]').forEach(function (item) {
    var existing = item.querySelector(':scope > .sel-box');
    if (state.selectMode) {
      if (!existing) item.insertAdjacentHTML('afterbegin', selectBox(item.getAttribute('data-id')));
    } else if (existing) {
      existing.remove();
    }
  });
}

function enterSelectMode(type, firstId) {
  state.selectMode = true;
  state.selectType = type;
  state.selected = new Set(firstId ? [firstId] : []);
  applySelectModeDom();
  updateBreadcrumb();
}

function exitSelectMode() {
  state.selectMode = false;
  state.selectType = null;
  state.selected = new Set();
  applySelectModeDom();
  updateBreadcrumb();
}

// Toggle one item's selection by mutating just its checkbox — no list re-fetch/re-render.
function toggleSelected(id) {
  var on = !state.selected.has(id);
  if (on) state.selected.add(id); else state.selected.delete(id);
  var box = document.querySelector('.list.select-mode .item[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] .sel-box');
  if (box) {
    box.classList.toggle('on', on);
    box.innerHTML = on ? '<svg viewBox="0 0 16 16" width="12" height="12"><path d="M13 4L6 11l-3-3" stroke="var(--on-accent)" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '';
  }
  updateBreadcrumb(); // refresh the Delete count only
}

var LONG_PRESS_MS = 800;
var LONG_PRESS_MOVE_PX = 8;

function detachLongPress(container) {
  if (!container || typeof container.__longPressCleanup !== 'function') return;
  container.__longPressCleanup();
}

// Long-press vs text-selection: require a deliberate 800ms hold so a slightly
// slow click cannot become an edit action. Moving, scrolling, dragging, or
// leaving cancels it.
// In select mode a click toggles the item (capture handler beats the baked nav onclick).
// With onLongPress (home device cards) the hold calls it instead of entering select mode.
function attachLongPress(container, type, onLongPress) {
  detachLongPress(container);
  var timer = null, sx = 0, sy = 0, targetId = null, activePointerId = null;
  var gestureVersion = 0, justLongPressed = false;
  var clear = function () {
    gestureVersion++;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    targetId = null;
    activePointerId = null;
  };
  var clearPointer = function (e) {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    clear();
  };
  var onPointerDown = function (e) {
    // A replacement/duplicate pointerdown must invalidate the previous timer.
    // Otherwise its remaining delay can be mistaken for a very short new press.
    clear();
    justLongPressed = false; // new gesture: a stale flag must not swallow this tap
    if (state.selectMode || e.isPrimary === false) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest && e.target.closest('button, input, textarea, select, [role="button"], [contenteditable="true"]')) return;
    var item = e.target.closest && e.target.closest(onLongPress ? '.device-card[data-name]' : '.item[data-id]');
    if (!item) return;
    var pressVersion = gestureVersion;
    var pressId = item.getAttribute(onLongPress ? 'data-name' : 'data-id');
    var pointerId = e.pointerId;
    sx = e.clientX; sy = e.clientY; targetId = pressId; activePointerId = pointerId;
    timer = setTimeout(function () {
      if (pressVersion !== gestureVersion
          || activePointerId !== pointerId
          || targetId !== pressId
          || state.selectMode) return;
      timer = null;
      justLongPressed = true;
      if (onLongPress) onLongPress(pressId);
      else enterSelectMode(type, pressId);
    }, LONG_PRESS_MS);
  };
  var onPointerMove = function (e) {
    if (timer === null || e.pointerId !== activePointerId) return;
    var dx = e.clientX - sx, dy = e.clientY - sy;
    if ((dx * dx) + (dy * dy) > LONG_PRESS_MOVE_PX * LONG_PRESS_MOVE_PX) clear();
  };
  var onClick = function (e) {
    if (onLongPress) {
      if (justLongPressed) { justLongPressed = false; e.preventDefault(); e.stopPropagation(); }
      return;
    }
    if (!state.selectMode) return;
    e.preventDefault(); e.stopPropagation(); // beat the item's baked navigation onclick
    // The pointerup after a long-press fires a click; swallow it (selection already made).
    if (justLongPressed) { justLongPressed = false; return; }
    var item = e.target.closest && e.target.closest('.item[data-id]');
    if (item && e.target.closest('.session-rename-button')) {
      openSessionRename(item.dataset.sid);
      return;
    }
    if (item) toggleSelected(item.getAttribute('data-id'));
  };

  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('pointermove', onPointerMove);
  container.addEventListener('pointerup', clearPointer);
  container.addEventListener('pointercancel', clearPointer);
  container.addEventListener('pointerleave', clearPointer);
  container.addEventListener('scroll', clear, true);
  container.addEventListener('dragstart', clear);
  container.addEventListener('click', onClick, true);

  var cleanup = function () {
    clear();
    container.removeEventListener('pointerdown', onPointerDown);
    container.removeEventListener('pointermove', onPointerMove);
    container.removeEventListener('pointerup', clearPointer);
    container.removeEventListener('pointercancel', clearPointer);
    container.removeEventListener('pointerleave', clearPointer);
    container.removeEventListener('scroll', clear, true);
    container.removeEventListener('dragstart', clear);
    container.removeEventListener('click', onClick, true);
    if (container.__longPressCleanup === cleanup) delete container.__longPressCleanup;
  };
  container.__longPressCleanup = cleanup;
}

// Three states (running / needs_input / completed); anything else reads as Done.
function statusLabel(status) {
  if (status === 'running') return t('status.running');
  if (status === 'needs_input') return t('status.needsInput');
  return t('status.done');
}

// needs_input reuses the amber .badge.idle style; Done reuses the grey .badge.stopped (quiet terminal state).
function statusClass(status) {
  if (status === 'running') return 'running';
  if (status === 'needs_input') return 'idle';
  return 'stopped';
}

function sessionRuntime(sessionId, runtime) {
  return runtimeOf(sessionId, runtime);
}

function nativeSessionId(sessionId, nativeId, runtime) {
  var value = String(nativeId || sessionId || '');
  var prefix = sessionRuntime(sessionId, runtime) + ':';
  return prefix !== 'claude:' && value.indexOf(prefix) === 0 ? value.slice(prefix.length) : value;
}

function shortSessionId(sessionId, nativeId, runtime) {
  var value = nativeSessionId(sessionId, nativeId, runtime);
  // Codex and OpenCode ids start with a time-ordered prefix.
  return /^(codex|opencode)$/.test(sessionRuntime(sessionId, runtime)) ? value.slice(-8) : value.slice(0, 8);
}

function runtimeIcon(sessionId, runtime) {
  var info = runtimeInfo(sessionRuntime(sessionId, runtime));
  var svg = info.mono && window.__runtimeIconSvg?.(info.id);
  if (svg) return '<span class="runtime-mark runtime-mark-svg" data-runtime="' + info.id + '" role="img" aria-label="' + info.label + '" title="' + info.label + '">' + svg + '</span>';
  // Absolute, since a url() in a custom property resolves against the stylesheet that uses it.
  var src = esc(new URL(window.__runtimeIconSource?.(info.id) || info.icon, document.baseURI).href);
  return '<span class="runtime-mark' + (info.mono ? ' runtime-mark-mono" style="--runtime-mask:url(&quot;' + src + '&quot;)' : '')
    + '" data-runtime="' + info.id + '" role="img" aria-label="' + info.label + '" title="' + info.label + '">'
    + '<img class="runtime-icon" width="16" height="16" decoding="sync" src="' + src + '" alt="" aria-hidden="true"></span>';
}

// An agent shown under its root (phones) is titled as itself: its thread (or {} before the list has it), else null.
function ownTitledThread() {
  var sessionId = state.activeThreadId;
  if (EMBED || !state.appState.session || !sessionId || sessionId === '__new__' || !state.rootSessionId || sessionId === state.rootSessionId) return null;
  var thread = state.sessionThreads.find(function (candidate) { return candidate.sessionId === sessionId; });
  return thread || (sessionId === _linkedOpened ? {} : null);
}
var _linkedOpened = '';

function activeSessionThread() {
  return state.sessionThreads.find(function (thread) {
    return thread.sessionId === state.activeThreadId;
  }) || null;
}

function agentThreadShortId(thread) {
  var value = String(thread.nativeSessionId || thread.sessionId || '');
  var marker = ':subagent:';
  var markerIndex = value.indexOf(marker);
  if (markerIndex >= 0) {
    var childId = value.slice(markerIndex + marker.length).replace(/^agent-/, '');
    return childId.slice(-8) || childId;
  }
  return shortSessionId(
    thread.sessionId,
    thread.nativeSessionId,
    thread.runtime || state.appState.runtime,
  );
}

function agentThreadStatus(threads) {
  var agents = threads.filter(function (thread) {
    return thread.sessionId !== state.rootSessionId;
  });
  if (agents.some(function (thread) { return thread.status === 'needs_input'; })) return 'needs-input';
  if (agents.some(function (thread) { return thread.status === 'running'; })) return 'running';
  return 'completed';
}

function cachedSessionThreads(rootSessionId) {
  var entry = _agentThreadsCache.get(rootSessionId);
  if (!entry) return [];
  _agentThreadsCache.delete(rootSessionId);
  _agentThreadsCache.set(rootSessionId, entry);
  return entry.map(function (thread) { return { ...thread }; });
}

function rememberSessionThreads(rootSessionId, threads) {
  _agentThreadsCache.delete(rootSessionId);
  _agentThreadsCache.set(
    rootSessionId,
    threads.map(function (thread) { return { ...thread }; }),
  );
  while (_agentThreadsCache.size > AGENT_THREADS_CACHE_LIMIT) {
    _agentThreadsCache.delete(_agentThreadsCache.keys().next().value);
  }
}

function sessionRuntimeControl(own) {
  var runtime = own ? sessionRuntime(state.activeThreadId, own.runtime || state.appState.runtime) : sessionRuntime(
    state.rootSessionId || state.appState.session,
    state.appState.runtime,
  );
  var label = runtimeLabel(runtime);
  var text = runtimeIcon('', runtime) + '<b class="session-runtime-name">' + esc(runtimeInfo(runtime).short) + '</b>';
  if (state.sessionThreads.length <= 1) {
    return '<span class="badge session-runtime-label" title="' + label + '">' + text + '</span>';
  }
  return '<button class="badge session-runtime-label agent-thread-trigger" type="button"'
    + ' onclick="event.stopPropagation();openAgentThreadsModal()" aria-label="' + esc(t('session.showAgentThreads', { runtime: label })) + '"'
    + ' aria-haspopup="dialog" aria-controls="agentThreadsModal"'
    + ' title="' + esc(t('session.agentThreadsTitle', { runtime: label })) + '">' + text
    + '<i class="agent-thread-dot ' + agentThreadStatus(state.sessionThreads)
    + '" aria-hidden="true"></i></button>';
}

function runtimeLabel(runtime) {
  return runtimeInfo(runtime).label;
}

function newSessionRuntimeControl() {
  var runtimes = state.newSessionRuntimes;
  var current = state.appState.runtime;
  if (!runtimes.length || !current) return '';
  var mark = runtimeIcon('__new__', current);
  if (runtimes.length === 1) return mark;
  return '<button class="runtime-switch" type="button" onclick="openRuntimePicker()"'
    + ' aria-haspopup="menu" aria-controls="runtimePickerMenu"'
    + ' aria-label="' + esc(t('newSession.chooseRuntime', { runtime: runtimeLabel(current) })) + '"'
    + ' title="' + runtimeLabel(current) + '">' + mark + '</button>';
}

function openRuntimePicker() {
  var layer = document.getElementById('runtimePickerMenu');
  var button = document.querySelector('.runtime-switch');
  if (!layer || !button || state.appState.session !== '__new__') return;
  var menu = document.getElementById('runtimePickerList');
  menu.innerHTML = state.newSessionRuntimes.map(function (runtime) {
    var current = runtime === state.appState.runtime;
    var missing = state.newSessionUnavailable[runtime] ? '<span class="runtime-picker-hint">' + esc(t('newSession.runtimeNotFound')) + '</span>' : '';
    return '<button class="runtime-picker-row' + (missing ? ' unavailable' : '') + '" type="button" role="menuitemradio" aria-checked="' + current + '"'
      + ' onclick="pickNewSessionRuntime(\'' + runtime + '\')">' + runtimeIcon('', runtime)
      + '<span class="runtime-picker-label">' + runtimeLabel(runtime) + missing + '</span>' + (current ? '<span class="runtime-picker-check">' + CHECK_ICON_SVG + '</span>' : '')
      + '</button>';
  }).join('');
  // Drop down from the button, right-aligned, with the arrow under its centre.
  var rect = layoutRect(button);
  var width = layoutPixels(innerWidth);
  var right = Math.max(8, width - rect.right - 4);
  // In a vertical rail (html[data-vbar]) it opens beside the button instead, the arrow pointing at it.
  var side = document.documentElement.dataset.vbar || '';
  if (side) menu.dataset.side = side;
  else delete menu.dataset.side;
  menu.style.top = (side ? rect.top : rect.bottom + 10) + 'px';
  menu.style.right = side === 'left' ? 'auto' : (side ? width - rect.left + 10 : right) + 'px';
  menu.style.left = side === 'left' ? (rect.right + 10) + 'px' : '';
  menu.style.setProperty('--arrow-top', (rect.height / 2 - 6) + 'px');
  menu.style.setProperty('--arrow-right', Math.max(10, width - right - rect.left - rect.width / 2 - 6) + 'px');
  layer.hidden = false;
  addEventListener('keydown', runtimePickerKey);
  addEventListener('resize', closeRuntimePicker);
  menu.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
}

function runtimePickerKey(event) {
  if (event.key === 'Escape') closeRuntimePicker();
}

function closeRuntimePicker() {
  var layer = document.getElementById('runtimePickerMenu');
  if (layer) layer.hidden = true;
  removeEventListener('keydown', runtimePickerKey);
  removeEventListener('resize', closeRuntimePicker);
}

async function pickNewSessionRuntime(runtime) {
  closeRuntimePicker();
  if (state.newSessionUnavailable[runtime]) {
    var nav = _navVersion;
    await refreshNewSessionRuntimes(nav, true); // installed since the last check?
    if (_navVersion !== nav || state.appState.session !== '__new__') return;
    if (state.newSessionUnavailable[runtime]) return showToast(state.newSessionUnavailable[runtime]);
  }
  applyNewSessionRuntime(runtime, true);
}

function showStats() {}  // no-op, stats bar removed

function navHref(view, params) {
  if (view === 'devices') return '#/';
  if (view === 'projects') return '#/' + encodeURIComponent(params.device);
  if (view === 'sessions') return '#/' + encodeURIComponent(params.device) + '/' + encodeURIComponent(params.projectHash);
  return '#/';
}

function displayDeviceName(deviceName) {
  return state.deviceDisplayNameMap[deviceName]
    || window.__deviceDisplayNames?.[deviceName]
    || deviceName;
}

function nativeTabTitle() {
  var app = state.appState;
  if (app.session === '__new__') return t('newSession.title');
  if (app.session) {
    return attachmentPreviewText(state.rootSessionPreview || app.sessionPreview
      || shortSessionId(state.rootSessionId || app.session, '', app.runtime));
  }
  if (app.project) return app.project.name;
  if (app.device) return displayDeviceName(app.device);
  return 'Baton';
}

function updateBreadcrumb() {
  setNativeTabTitle(nativeTabTitle());
  // The docked agent panel belongs to the root Session the page shows.
  if (!EMBED) window.closeLinkedPanel?.(state.appState.session === state.rootSessionId && state.rootSessionId);
  if (_navPointer && _navPointer.target.closest('#breadcrumb')) {
    _breadcrumbUpdatePending = true;
    return;
  }
  _breadcrumbUpdatePending = false;
  var el = document.getElementById('breadcrumb');
  var parts = [];
  if (state.appState.device) {
    // On a Session, a grey dot marks its computer as offline (the page then shows only cached history).
    var offline = state.appState.session && (state.wsHistoryPhase === 'offline' || state.deviceOnlineMap[state.appState.device] === false);
    var deviceLabel = esc(displayDeviceName(state.appState.device));
    parts.push('<a href="' + navHref('projects', {device: state.appState.device}) + '" onclick="loadProjects(\'' + jsArg(state.appState.device) + '\');return false;"'
      + (offline ? ' title="' + esc(t('app.deviceOffline', { name: displayDeviceName(state.appState.device) })) + '"' : '') + '>' + deviceLabel
      + (offline ? '<i class="crumb-offline-dot" aria-label="' + esc(t('app.offline')) + '"></i>' : '') + '</a>');
  }
  if (state.appState.project) {
    parts.push('<a href="' + navHref('sessions', {device: state.appState.device, projectHash: state.appState.project.hash}) + '" onclick="loadSessions(\'' + jsArg(state.appState.device) + '\',\'' + jsArg(state.appState.project.hash) + '\',\'' + jsArg(state.appState.project.name) + '\');return false;">' + esc(state.appState.project.name) + '</a>');
  }
  if (state.appState.session) {
    var label = state.appState.sessionPreview
      || shortSessionId(state.appState.session, '', state.appState.runtime) + '...';
    parts.push('<span>' + esc(label) + '</span>');
  }
  var _addSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
  var _gearHtml = '<a href="setup.html" class="top-gear" title="' + esc(t('settings.title')) + '"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></a>';
  var topRight = document.getElementById('top-right');
  topRight.classList.remove('syncing');
  topRight.classList.toggle('select-actions', state.selectMode);
  if (state.selectMode) {
    var n = state.selected.size;
    topRight.innerHTML = '<button class="text-btn" onclick="exitSelectMode()">' + esc(t('common.cancel')) + '</button>'
      + '<button class="text-btn danger" ' + (n ? '' : 'disabled') + ' onclick="openDeleteModal()">' + esc(t('common.delete')) + (n ? '<span class="sel-count">' + n + '</span>' : '') + '</button>';
  } else if (state.appState.project) {
    var runtimeMark = state.appState.session === '__new__'
      ? newSessionRuntimeControl()
      : '';
    var hasFolder = state.appState.session !== '__new__' && !virtualProjectRuntimes(state.appState.project.hash);
    var filesButton = hasFolder
      ? '<button class="project-files-entry" type="button" data-files-entry="project" onclick="openProjectFiles()"'
        + ' aria-label="' + esc(t('app.projectFiles')) + '" title="' + esc(t('app.projectFiles')) + '">' + FOLDER_ICON_SVG + '</button>'
      : '';
    var terminalButton = hasFolder
      ? '<button class="project-files-entry project-terminal-entry" type="button" onclick="openProjectTerminalPage()"'
        + ' aria-label="' + esc(t('app.projectTerminal')) + '" title="' + esc(t('common.terminal')) + '">' + TERMINAL_ICON_SVG + '</button>'
      : '';
    var gitButton = hasFolder
      ? '<button class="project-files-entry git-status-entry" type="button" onclick="openGitStatusPage()"'
        + ' aria-label="' + esc(t('app.gitChanges')) + '" title="' + esc(t('app.gitChanges')) + '">' + GIT_BRANCH_ICON_SVG + '</button>'
      : '';
    topRight.innerHTML = runtimeMark + filesButton + gitButton + terminalButton
      + '<button class="new-session-btn" onclick="startNewSession(\'' + jsArg(state.appState.project.hash) + '\')" title="' + esc(t('newSession.title')) + '">' + _addSvg + '</button>';
  } else if (state.appState.device && !state.appState.project) {
    var homeFilesButton = '<button class="project-files-entry" type="button" data-files-entry="home" onclick="openHomeFilesPage(this)"'
      + ' aria-label="' + esc(t('app.homeFiles')) + '" title="' + esc(t('app.homeFiles')) + '">' + FOLDER_ICON_SVG + '</button>';
    var homeTerminalButton = '<button class="project-files-entry project-terminal-entry" type="button" onclick="openHomeTerminalPage(this)"'
      + ' aria-label="' + esc(t('app.homeTerminal')) + '" title="' + esc(t('common.terminal')) + '">' + TERMINAL_ICON_SVG + '</button>';
    var previewButton = '<button class="project-files-entry" type="button" onclick="openPreviewPortPrompt()"'
      + ' aria-label="' + esc(t('app.remotePreview')) + '" title="' + esc(t('app.remotePreview')) + '">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">'
      + '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg></button>';
    topRight.innerHTML = homeFilesButton + previewButton + homeTerminalButton
      + '<button class="new-session-btn" onclick="createNewProject()" title="' + esc(t('app.newProject')) + '">' + _addSvg + '</button>';
  } else if (!topRight.querySelector('.top-gear')) {
    topRight.innerHTML = _gearHtml;
  }
  updateWsStatusIndicator();
  var titleHtml = '';
  var titleMeta = '';
  var own = ownTitledThread();
  // A runtime's own subagent shows its own name but cannot be renamed.
  var nativeSubagent = !!state.rootSessionId && !!state.activeThreadId && state.activeThreadId !== state.rootSessionId
    && !(own && (own.linked || !own.sessionId));
  if (state.appState.session) {
    parts.pop();
    var titleText = esc(attachmentPreviewText((own ? own.preview || own.agentName : state.rootSessionPreview)
      || state.appState.sessionPreview
      || shortSessionId(
        own ? state.activeThreadId : state.rootSessionId || state.appState.session,
        '',
        state.appState.runtime,
      ) + '...'));
    var agentMark = state.appState.isAgent ? '<span class="badge agent">' + esc(t('common.agent')) + '</span>' : '';
    titleHtml = '<span class="breadcrumb-sep">/</span><span class="breadcrumb-title">' + titleText + '</span>';
    if (state.appState.session !== '__new__') {
      titleMeta = '<div class="session-title-meta">' + sessionRuntimeControl(own) + agentMark
        + (nativeSubagent ? '' : sessionRenameButton(own && state.activeThreadId)) + '</div>';
    }
  }
  var titleSession = (own ? state.activeThreadId : state.rootSessionId || state.appState.session) || '';
  var oldNav = el.querySelector('.breadcrumb-nav');
  var expanded = oldNav?.dataset.sessionId === titleSession && oldNav.classList.contains('expanded');
  var embedButton = EMBED && state.appState.session
    ? '<button class="workspace-switch embed-back" type="button" onclick="embedBack()" aria-label="' + esc(embedSteps().length ? t('common.back') : t('common.close')) + '">' + (embedSteps().length ? '←' : '✕') + '</button>'
    : '';
  var maxLabel = esc(_embedMax ? t('sidePanel.restore') : t('sidePanel.expand'));
  var maxButton = EMBED && _embedMax != null
    ? '<button class="workspace-switch embed-max" type="button" onclick="embedToggleMax()" title="' + maxLabel + '" aria-label="' + maxLabel + '">'
      + (window.sideDockIcon?.(_embedMax) || '') + '</button>'
    : '';
  el.innerHTML = embedButton + '<div class="breadcrumb-nav' + (expanded ? ' expanded' : '')
    + '" data-session-id="' + esc(titleSession) + '" onclick="toggleBreadcrumbExpand(this)">'
    + parts.join('<span class="breadcrumb-sep">/</span>') + titleHtml + titleMeta
    + '</div>' + maxButton;
  el.classList.toggle('session-detail', !!state.appState.session);
  var title = el.querySelector('.breadcrumb-title');
  if (title && state.appState.session !== '__new__') {
    title.tabIndex = 0;
    title.setAttribute('role', 'button');
    title.setAttribute('aria-expanded', String(!!expanded));
    title.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleBreadcrumbExpand(title.parentElement);
      }
    });
  }
  el.style.display = parts.length > 0 ? 'flex' : 'none';
  requestAnimationFrame(function () {
    updateBreadcrumbTruncation(el.querySelector('.breadcrumb-nav'));
  });
}

function openProjectTerminalPage() {
  const device = state.appState.device;
  const project = state.appState.project;
  const session = state.appState.session;
  if (!device || !project || session === '__new__') return;
  const opening = openProjectTerminal({ device, projectHash: project.hash, projectName: project.name });
  saveNav();
  saveTerminalView(state.appState);
  return opening;
}

let homeOpening = null;

// Home tools open only while the project list of the same device is still showing.
function withHomeProject(open, button) {
  const device = state.appState.device;
  if (!device || state.appState.project || homeOpening) return homeOpening;
  button?.setAttribute('aria-busy', 'true');
  homeOpening = homeProject(device).then(project => {
    if (state.appState.device === device && !state.appState.project) return open(device, project);
  }).catch(error => showToast(error.message === 'project not found'
    ? t('app.updateBridgeToBrowse') : t('app.homeFolderUnavailable', { error: error.message })))
    .finally(() => {
      homeOpening = null;
      button?.removeAttribute('aria-busy');
    });
  return homeOpening;
}

function openHomeFilesPage(button) {
  return withHomeProject((device, project) => window.openHomeFiles?.(project), button);
}

function openHomeTerminal(device, projectHash) {
  const opening = openProjectTerminal({ device, projectHash, projectName: '~' });
  saveNav();
  saveTerminalView(state.appState, undefined, { hash: projectHash, name: '~' });
  return opening;
}

function openHomeTerminalPage(button) {
  return withHomeProject((device, project) => {
    // Resolving home needed the control socket; the terminal uses its own.
    if (!state.wsSessionId) disconnectWs();
    return openHomeTerminal(device, project.hash);
  }, button);
}

function updateBreadcrumbTruncation(nav) {
  if (!nav) return;
  nav.classList.remove('is-truncated');
  if (nav.classList.contains('expanded')) return;
  // Zoom can round the two integer measurements in opposite directions.
  var tolerance = document.documentElement.classList.contains('macos-page-zoom') || window.batonPageZoom?.enabled ? 1 : 0;
  var title = nav.querySelector(':scope > .breadcrumb-title');
  nav.classList.toggle('is-truncated', nav.scrollWidth > nav.clientWidth + tolerance
    || !!title && title.scrollWidth > title.clientWidth + tolerance);
}

// In one frame: the row's new layout and the chat keeping its distance from the bottom.
function toggleBreadcrumbExpand(nav) {
  var content = document.getElementById('content');
  var fromBottom = content ? content.scrollHeight - content.scrollTop - content.clientHeight : 0;
  nav.classList.toggle('expanded');
  nav.querySelector('.breadcrumb-title')?.setAttribute('aria-expanded', String(nav.classList.contains('expanded')));
  updateBreadcrumbTruncation(nav);
  if (content) content.scrollTop = content.scrollHeight - content.clientHeight - fromBottom;
}

function applySessionTitle(message) {
  if (!message.name || !message.sessionId || !message.device || !message.projectHash) return;
  var listKey = 'sessions:' + message.device + ':' + message.projectHash;
  var entry = _listPages.peek(listKey);
  entry?.items.forEach(function (session) {
    if (session.sessionId === message.sessionId) session.preview = message.name;
  });
  invalidateListCache(listKey);
  delete _listPrefetches[listKey];
  localStorage.removeItem('apeek_home_cache');
  _agentThreadsCache.delete(message.sessionId);
  // A listed agent can live in another project (a --worktree child).
  var listed = state.sessionThreads.some(function (thread) { return thread.sessionId === message.sessionId; });
  if (state.appState.device !== message.device || (state.appState.project?.hash !== message.projectHash && !listed)) return;
  document.querySelectorAll('.list .session-item').forEach(function (item) {
    if (item.dataset.sid !== message.sessionId) return;
    item.dataset.preview = message.name;
    item.querySelector('.title').textContent = attachmentPreviewText(message.name);
  });
  state.sessionThreads.forEach(function (thread) {
    if (thread.sessionId === message.sessionId) thread.preview = message.name;
  });
  if (state.rootSessionId === message.sessionId) state.rootSessionPreview = message.name;
  if (state.appState.session === message.sessionId) {
    state.appState.sessionPreview = message.name;
    state._titleTier = 4;
    state._titleRename = { sessionId: message.sessionId, name: message.name };
  }
  updateBreadcrumb();
  saveNav();
}

window.addEventListener('resize', function () {
  requestAnimationFrame(function () {
    updateBreadcrumbTruncation(document.querySelector('#breadcrumb .breadcrumb-nav'));
  });
});

// The open Session's running `baton agent run` children: their approvals show on this page (ws.js watchChildren),
// their cards show their state. Also run when the open Session changes within the same thread list.
var linkedChildState = new Map(); // sessionId → '' | 'running' | 'needs input'
var linkedChildActivity = new Map(); // sessionId → what its live turn is doing ('Bash · npm test')
// A card whose command still runs names a running child even when the thread list says Done: `run --session` adds
// no thread, so no thread push tells this page the child runs again.
var agentCallsRunning = new Map(); // tool id → child sessionId, until that child's turn ends
var agentCallsEnded = new Set(); // tool ids whose child already ended (the card may render again before its result)
function watchAgentCall(toolId, sessionId) {
  if (!toolId || !sessionId || agentCallsEnded.has(toolId) || agentCallsRunning.has(toolId)) return;
  agentCallsRunning.set(toolId, sessionId);
  queueMicrotask(watchLinkedChildren); // after the card is in the page
}
function watchLinkedChildren() {
  agentCallsRunning.forEach(function (_, toolId) { // gone, or its command returned (no progress line any more)
    if (!document.querySelector('.tool-node[data-tool-id="' + CSS.escape(toolId) + '"] .agent-call-activity')) agentCallsRunning.delete(toolId);
  });
  var running = new Set(agentCallsRunning.values());
  var children = (state.sessionThreads || []).filter(function (t) { return t.linked && t.parentSessionId === state.wsSessionId; });
  var watched = children.filter(function (t) { return t.status !== 'completed' || running.has(t.sessionId); })
    .map(function (t) { return [t.sessionId, runtimeLabel(t.runtime)]; });
  running.forEach(function (id) { if (!watched.some(function (w) { return w[0] === id; })) watched.push([id, runtimeLabel(runtimeOf(id))]); });
  window.watchChildren?.(watched);
  children.forEach(function (t) {
    if (!running.has(t.sessionId)) setLinkedChildState(t.sessionId, t.status === 'completed' ? '' : t.status.replace('_', ' '));
  });
  running.forEach(function (id) { if (!linkedChildState.get(id)) setLinkedChildState(id, 'running'); });
  document.querySelectorAll('.agent-wake-gist[data-session]').forEach(function (el) {
    var title = agentThreadTitle(el.dataset.session);
    if (title && el.textContent !== title) el.textContent = title;
  });
  document.querySelectorAll('[data-pending-runtime]:not([data-session])').forEach(function (el) {
    var session = agentCallSession(el.closest('.tool-node')?.dataset.toolId, el.dataset.pendingRuntime);
    if (!session) return;
    el.dataset.session = session;
    if (el.classList.contains('agent-call-activity')) el.innerHTML = agentActivityHtml(session);
  });
  syncAgentActivityClock();
}
// A linked child's title (its task), for its wake node; the wake's own text until the thread list has it.
function agentThreadTitle(sessionId) {
  return (state.sessionThreads || []).find(function (t) { return t.sessionId === sessionId; })?.preview || '';
}
function linkedChildText(sessionId) {
  var status = linkedChildState.get(sessionId);
  return status === 'needs input' || !status ? status : linkedChildActivity.get(sessionId) || 'Working…'; // like Thinking…: English
}
// A running `baton agent run --runtime <rt>` card names no Session until the command ends: it gets a running linked
// child of that runtime under this Session that no other card has, the one titled by its task, else the least
// recently active (the thread list is newest first).
var agentCallClaims = new Map(); // tool id → child sessionId
var agentCallTasks = new Map(); // tool id → its task, for the claim made once the child is listed
function agentCallSession(toolId, runtime, task) {
  if (!toolId) return '';
  if (agentCallClaims.has(toolId)) return agentCallClaims.get(toolId);
  if (task) agentCallTasks.set(toolId, task);
  var claimed = new Set(agentCallClaims.values());
  document.querySelectorAll('.agent-call-open[data-session]').forEach(function (el) { claimed.add(el.dataset.session); });
  var free = (state.sessionThreads || []).filter(function (t) {
    return t.linked && t.parentSessionId === state.wsSessionId && (t.runtime || 'claude') === runtime
      && t.status !== 'completed' && !claimed.has(t.sessionId);
  });
  var head = (agentCallTasks.get(toolId) || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  var child = (head && free.find(function (t) { return (t.preview || '').replace(/\s+/g, ' ').startsWith(head); })) || free[free.length - 1];
  if (!child) return '';
  agentCallClaims.set(toolId, child.sessionId);
  return child.sessionId;
}
// One line under the title's text: 'Bash' + the command (or 'Writing…'), then the time since it started.
function agentActivityHtml(sessionId, inList) {
  var text = linkedChildText(sessionId);
  if (!text) return '';
  var needs = text === 'needs input';
  var cut = needs ? -1 : text.indexOf(' · ');
  var body = needs ? '<span class="agent-activity-text needs">' + esc(inList ? t('status.needsInput') : t('session.agentNeedsInputOpen')) + '</span>'
    : cut > 0 ? '<b>' + esc(text.slice(0, cut)) + '</b><code>' + esc(text.slice(cut + 3)) + '</code>'
    : '<span class="agent-activity-text">' + esc(text) + '</span>';
  // The card's line starts where its title's text does (an invisible copy of the runtime icon, at any icon size);
  // the Agents list's line replaces the row's meta line, at the row's left edge.
  if (inList) return body;
  return '<span class="agent-activity-indent" aria-hidden="true">' + runtimeIcon(sessionId) + '</span><span class="agent-activity-box">' + body
    + '<time class="agent-activity-clock" data-session="' + esc(sessionId) + '"></time></span>';
}
var agentActivityStart = new Map(); // child sessionId → when this page first saw it running
var agentActivityTimer = 0;
function syncAgentActivityClock() {
  var clocks = document.querySelectorAll('.agent-activity-clock');
  clocks.forEach(function (el) {
    var start = agentActivityStart.get(el.dataset.session);
    var card = Date.parse(el.closest('.tl-item')?.dataset.ts || '');
    if (!start) agentActivityStart.set(el.dataset.session, start = card > 0 ? Math.min(card, Date.now()) : Date.now());
    var sec = Math.max(0, Math.floor((Date.now() - start) / 1000));
    el.textContent = sec < 60 ? t('time.durationSeconds', { count: sec })
      : sec % 60 ? t('time.durationMinutesSeconds', { minutes: Math.floor(sec / 60), seconds: sec % 60 })
        : t('time.durationMinutes', { count: Math.floor(sec / 60) });
  });
  if (clocks.length && !agentActivityTimer) agentActivityTimer = setInterval(syncAgentActivityClock, 1000);
  if (!clocks.length && agentActivityTimer) { clearInterval(agentActivityTimer); agentActivityTimer = 0; }
}
function setLinkedChildState(sessionId, text) {
  linkedChildState.set(sessionId, text);
  if (!text) {
    agentActivityStart.delete(sessionId);
    agentCallsRunning.forEach(function (id, toolId) { if (id === sessionId) { agentCallsRunning.delete(toolId); agentCallsEnded.add(toolId); } });
  }
  setLinkedChildActivity(sessionId, text ? linkedChildActivity.get(sessionId) : '');
  // The Agents dot follows at once; the next thread list read confirms it.
  var thread = state.sessionThreads.find(function (t) { return t.sessionId === sessionId; });
  if (!thread) return;
  thread.status = text === 'needs input' ? 'needs_input' : text ? 'running' : 'completed';
  document.querySelectorAll('.agent-thread-dot').forEach(function (dot) { dot.className = 'agent-thread-dot ' + agentThreadStatus(state.sessionThreads); });
}
function setLinkedChildActivity(sessionId, activity) {
  linkedChildActivity.set(sessionId, activity || '');
  document.querySelectorAll('.agent-call-activity[data-session="' + CSS.escape(sessionId) + '"]').forEach(function (el) {
    el.innerHTML = agentActivityHtml(sessionId);
  });
  syncAgentActivityClock();
  var modal = document.getElementById('agentThreadsModal');
  if (modal?.classList.contains('open')) renderAgentThreadsModal(); // its row's second line and badge
}

async function refreshSessionThreads() {
  if (!state.rootSessionId || !state.appState.project || !state.appState.device) {
    state.sessionThreads = [];
    return [];
  }
  var rootSessionId = state.rootSessionId;
  var requestVersion = state.threadRequestVersion;
  var data = await bridgeList('threads', { device: state.appState.device, sessionId: rootSessionId });
  if (requestVersion !== state.threadRequestVersion
    || rootSessionId !== state.rootSessionId) {
    return state.sessionThreads;
  }
  var threads = Array.isArray(data.threads) ? data.threads : [];
  if (!threads.some(function (thread) {
    return thread.sessionId === state.rootSessionId;
  })) {
    threads.unshift({
      sessionId: state.rootSessionId,
      preview: state.rootSessionPreview,
      status: state.wsRunning ? 'running' : 'completed',
      threadKind: 'main',
      canSend: true,
      runtime: state.appState.runtime,
    });
  }
  state.sessionThreads = threads;
  rememberSessionThreads(rootSessionId, threads);
  watchLinkedChildren();
  var active = activeSessionThread();
  state.activeThreadCanSend = active ? active.canSend !== false : true;
  applyThreadInputState();
  updateBreadcrumb();
  var modal = document.getElementById('agentThreadsModal');
  if (modal && modal.classList.contains('open')) renderAgentThreadsModal();
  updateSendBtn();
  return threads;
}

function updateAgentThreadsMainButton() {
  var mainButton = document.getElementById('agentThreadsMain');
  if (!mainButton) return;
  var isMain = state.activeThreadId === state.rootSessionId;
  mainButton.dataset.sessionId = state.rootSessionId || '';
  mainButton.textContent = t('session.mainSession');
  mainButton.setAttribute('aria-current', isMain ? 'true' : 'false');
  mainButton.setAttribute(
    'aria-label',
    isMain ? t('session.closeAgentListCurrent') : t('session.returnToMain'),
  );
  mainButton.title = isMain ? t('session.closeAgentList') : t('session.returnToMain');
}

// A running child refreshes the list often (session_threads_changed); a row replaced mid-tap gets no click on touch.
var _threadsPress = null;
document.addEventListener('pointerdown', function (e) {
  if (e.target.closest?.('#agentThreadsList')) _threadsPress = { pending: false };
}, true);
['pointerup', 'pointercancel'].forEach(function (type) {
  document.addEventListener(type, function () {
    var press = _threadsPress;
    if (press) setTimeout(function () {
      if (_threadsPress !== press) return;
      _threadsPress = null;
      if (press.pending && document.getElementById('agentThreadsModal')?.classList.contains('open')) renderAgentThreadsModal();
    }, 400);
  }, true);
});

function renderAgentThreadsModal() {
  var list = document.getElementById('agentThreadsList');
  if (!list) return;
  if (_threadsPress) { _threadsPress.pending = true; return; }
  updateAgentThreadsMainButton();
  var byId = new Map(state.sessionThreads.map(function (thread) {
    return [thread.sessionId, thread];
  }));
  var childrenByParent = new Map();
  state.sessionThreads.forEach(function (thread) {
    if (thread.sessionId === state.rootSessionId) return;
    var parentId = byId.has(thread.parentSessionId)
      ? thread.parentSessionId
      : state.rootSessionId;
    var children = childrenByParent.get(parentId) || [];
    children.push(thread);
    childrenByParent.set(parentId, children);
  });

  function connectorHtml(depth, ancestorOpen, isLast) {
    if (!depth) return '';
    var parts = [];
    ancestorOpen.forEach(function (open, index) {
      if (!open) return;
      var left = -((depth - index - 1) * 24) - 12;
      parts.push('<i class="agent-thread-rail" style="left:' + left + 'px"></i>');
    });
    if (depth) {
      parts.push('<i class="agent-thread-rail current'
        + (isLast ? ' last' : '') + '"></i>');
      parts.push('<i class="agent-thread-elbow"></i>');
    }
    return '<span class="agent-thread-connectors" aria-hidden="true">'
      + parts.join('') + '</span>';
  }

  function rowHtml(thread, depth, ancestorOpen, isLast) {
    var isMain = thread.sessionId === state.rootSessionId;
    var nickname = String(thread.agentName || '').trim();
    var role = String(thread.agentRole || '').trim();
    var identity = '';
    if (nickname && role) identity = nickname + ' [' + role + ']';
    else if (nickname) identity = nickname;
    else if (role) identity = '[' + role + ']';
    // A Session `baton agent run` started is named by its runtime; the runtime's own subagent says so.
    var kind = thread.linked || (thread.runtime && thread.runtime !== byId.get(thread.parentSessionId || state.rootSessionId)?.runtime)
      ? runtimeLabel(thread.runtime) : t('session.subagentKind', { runtime: runtimeLabel(thread.runtime || 'claude') });
    if (!identity) identity = kind;
    var pathName = String(thread.agentPath || '').split('/').filter(Boolean).pop() || '';
    pathName = pathName.replace(/[_-]+/g, ' ');
    var name = thread.preview || state.rootSessionPreview || t('session.main');
    if (!isMain) {
      var inheritedPreview = thread.preview === state.rootSessionPreview;
      name = (!inheritedPreview && thread.preview) || pathName || identity;
    }
    var metaParts = [];
    if (!isMain) metaParts.push(kind); // every row says what it is
    if (!isMain && identity !== kind && identity !== name) metaParts.push(identity);
    if (!isMain) {
      metaParts.push(agentThreadShortId(thread));
    }
    if (Number.isFinite(Number(thread.size))) {
      metaParts.push(formatSize(Number(thread.size)));
    } else if (isMain) {
      metaParts.push(shortSessionId(
        thread.sessionId,
        thread.nativeSessionId,
        thread.runtime || state.appState.runtime,
      ));
    }
    // The Session in the side panel is selected too.
    var selected = thread.sessionId === state.activeThreadId || thread.sessionId === document.getElementById('linkedSessionPage')?.dataset.session;
    // A running linked child shows what it is doing instead (its title stays).
    var live = !isMain && thread.linked ? agentActivityHtml(thread.sessionId, true) : '';
    var indent = isMain ? 0 : Math.min(4, Math.max(0, depth));
    var mainRuntime = byId.get(state.rootSessionId)?.runtime;
    // Every child shows whose it is: another runtime's Session or the root runtime's own subagent.
    var icon = isMain ? '' : runtimeIcon(thread.sessionId, thread.runtime || mainRuntime || 'claude');
    return '<button class="agent-thread-row' + (selected ? ' selected' : '') + '"'
      + ' type="button" data-session-id="' + esc(thread.sessionId) + '"'
      + ' style="--agent-indent:' + indent + '"'
      + ' onclick="switchAgentThread(this.dataset.sessionId)">'
      + connectorHtml(indent, ancestorOpen.slice(0, indent - 1), isLast)
      + '<span class="agent-thread-copy"><span class="agent-thread-title">'
      + '<strong>' + icon + esc(name) + '</strong>'
      + '<span class="badge ' + statusClass(thread.status) + '">'
      + esc(statusLabel(thread.status)) + '</span></span>'
      + (live ? '<span class="agent-thread-meta live"><small>' + live + '</small>'
        : '<span class="agent-thread-meta"><small>' + esc(metaParts.join(' · ')) + '</small>')
      + (thread.lastActive ? '<time>' + esc(timeAgo(thread.lastActive)) + '</time>' : '')
      + '</span>'
      + '</span></button>';
  }

  function childHtml(parentId, ancestorOpen, depth) {
    var children = childrenByParent.get(parentId) || [];
    return children.map(function (thread, index) {
      var isLast = index === children.length - 1;
      var grandchildren = childrenByParent.get(thread.sessionId) || [];
      return rowHtml(thread, depth, ancestorOpen, isLast)
        + childHtml(
          thread.sessionId,
          depth === 0 ? [] : ancestorOpen.concat(!isLast),
          depth + 1,
        );
    }).join('');
  }

  var root = byId.get(state.rootSessionId) || state.sessionThreads[0];
  if (!root) {
    list.innerHTML = '';
    return;
  }
  list.innerHTML = childHtml(root.sessionId, [], 0);
}

function renderAgentThreadsSkeleton() {
  var list = document.getElementById('agentThreadsList');
  if (!list) return;
  list.innerHTML = Array.from({ length: 3 }, function () {
    return '<div class="agent-thread-row agent-thread-skeleton">'
      + '<span class="agent-thread-copy">'
      + '<span class="agent-thread-title"><i class="skel agent-thread-skel-name"></i>'
      + '<i class="skel agent-thread-skel-status"></i></span>'
      + '<span class="agent-thread-meta"><i class="skel agent-thread-skel-detail"></i>'
      + '<i class="skel agent-thread-skel-time"></i></span></span></div>';
  }).join('');
}

async function openAgentThreadsModal() {
  var modal = document.getElementById('agentThreadsModal');
  if (!modal) return;
  var rootSessionId = state.rootSessionId;
  updateAgentThreadsMainButton();
  modal.classList.toggle('dock-chat', !!window.sideDockFromChat?.());
  modal.style.display = 'flex';
  modal.classList.remove('open');
  void modal.offsetWidth;
  modal.classList.add('open');
  if (state.sessionThreads.length > 1) renderAgentThreadsModal();
  else renderAgentThreadsSkeleton();
  try {
    await refreshSessionThreads();
  } catch (error) {
    if (rootSessionId !== state.rootSessionId) return;
    var list = document.getElementById('agentThreadsList');
    if (list && state.sessionThreads.length <= 1) {
      list.innerHTML = '<div class="agent-thread-empty">' + esc(t('session.agentsLoadFailed')) + '</div>';
    }
    return;
  }
  if (rootSessionId !== state.rootSessionId
    || !modal.classList.contains('open')) return;
  renderAgentThreadsModal();
}

function closeAgentThreadsModal() {
  var modal = document.getElementById('agentThreadsModal');
  if (!modal) return;
  modal.classList.remove('open');
  var box = modal.querySelector('.agent-threads-box');
  var reduceMotion = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!box || reduceMotion) {
    modal.style.display = 'none';
    return;
  }
  var settled = false;
  var fallbackTimer = 0;
  function finishClose(event) {
    if (settled) return;
    if (event && (event.target !== box || event.propertyName !== 'transform')) return;
    settled = true;
    clearTimeout(fallbackTimer);
    box.removeEventListener('transitionend', finishClose);
    if (!modal.classList.contains('open')) modal.style.display = 'none';
  }
  box.addEventListener('transitionend', finishClose);
  fallbackTimer = setTimeout(finishClose, 320);
}

// Where the side panel docks, another agent opens there (index.html?embed=1; each step replaces the frame's document).
function dockAgentSession(sessionId, thread) {
  // The page's own Session is beside the panel (side-panel.js keeps it as #linkedSessionPage data-root).
  if (EMBED && sessionId === window.frameElement?.parentElement?.dataset.root) {
    closeAgentThreadsModal();
    parent.postMessage({ type: 'baton-embed-close' }, '/');
    return true;
  }
  if (!(EMBED || window.sideDockCanDock?.()) || !state.rootSessionId || !state.appState.project) return false;
  if (!EMBED && sessionId === state.rootSessionId) { window.closeLinkedPanel?.(); return false; }
  if (sessionId === state.activeThreadId) return false;
  // On the page the list stays open beside the panel, so several agents can be looked at in turn.
  if (EMBED) closeAgentThreadsModal();
  else if (window.panelSessions?.()[0] === sessionId) return true; // already in the panel: no reload
  else document.getElementById('agentThreadsModal')?.classList.add('dock-chat');
  var linked = !thread || thread.linked || sessionId === state.rootSessionId;
  var query = new URLSearchParams({ embed: '1' });
  if (!linked) query.set('root', state.rootSessionId);
  var title = thread?.preview || thread?.agentName || (linked ? '' : state.rootSessionPreview);
  if (title) query.set('title', title);
  if (thread?.canSend === false) query.set('ro', '1');
  if (EMBED) query.set('back', JSON.stringify(embedSteps().concat(embedStep()).slice(-3)));
  var url = 'index.html?' + query + '#'
    + [state.appState.device, thread?.projectHash || state.appState.project.hash, sessionId].map(encodeURIComponent).join('/');
  if (EMBED) location.replace(url);
  else window.openLinkedPanel(state.rootSessionId, url);
  return true;
}

// Embed mode: `back` holds the previous steps' URLs; ← reopens the last one, ✕ closes the panel.
function embedSteps() {
  try { return JSON.parse(new URLSearchParams(location.search).get('back')) || []; } catch (e) { return []; }
}
function embedStep() {
  var query = new URLSearchParams(location.search);
  query.delete('back');
  return 'index.html?' + query + location.hash;
}
function embedBack() {
  var steps = embedSteps();
  var url = steps.length && new URL(steps.pop(), location.href);
  if (!url || url.origin !== location.origin) return parent.postMessage({ type: 'baton-embed-close' }, '/');
  if (steps.length) url.searchParams.set('back', JSON.stringify(steps));
  location.replace(url);
}

// The parent's maximize state for the panel (side-panel.js); null while it does not dock. Its insets come along.
var _embedMax = null, _embedNative = false;
if (EMBED) window.addEventListener('message', function (event) {
  if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'baton-embed-max') return;
  _embedNative = !!event.data.native;
  var root = document.documentElement.style;
  ['--sat', '--sab', '--sal', '--sar'].forEach(function (name, i) {
    if (event.data.insets?.[i]) root.setProperty(name, event.data.insets[i]); else root.removeProperty(name);
  });
  if (_embedMax === event.data.maximized) return;
  _embedMax = event.data.maximized;
  updateBreadcrumb();
});
function embedToggleMax() {
  parent.postMessage({ type: 'baton-embed-maximize' }, '/');
}

// A Session a `baton agent run` started (its "Handed to" card): its thread when listed, else opened under this root.
function openLinkedSession(sessionId) {
  if (state.sessionThreads.some(function (thread) { return thread.sessionId === sessionId; })) return switchAgentThread(sessionId);
  if (dockAgentSession(sessionId, null)) return;
  _linkedOpened = sessionId;
  loadMessages(sessionId, '', { rootSessionId: state.rootSessionId, rootSessionPreview: state.rootSessionPreview, preserveThreads: true });
}

function switchAgentThread(sessionId) {
  var thread = state.sessionThreads.find(function (candidate) {
    return candidate.sessionId === sessionId;
  });
  if (thread && dockAgentSession(sessionId, thread)) return;
  if (!thread || sessionId === state.activeThreadId) {
    closeAgentThreadsModal();
    return;
  }
  closeAgentThreadsModal();
  loadMessages(sessionId, thread.preview || thread.agentName || '', {
    rootSessionId: state.rootSessionId,
    rootSessionPreview: state.rootSessionPreview,
    preserveThreads: true,
    canSend: thread.canSend !== false,
  });
}

function showInputBar(visible) {
  document.querySelector('.star-card')?.remove(); // it belongs to the Session it was shown in
  var bar = document.getElementById('input-bar');
  var scrollButton = document.getElementById('scroll-bottom-btn');
  if (!bar) return;
  bar.style.display = visible ? 'flex' : 'none';
  scrollButton.style.display = visible ? '' : 'none';
  if (visible) {
    applyThreadInputState();
    if (typeof initVoiceButton === 'function') initVoiceButton();
  }
  if (!visible) {
    deactivateComposerDraft();
    if (typeof dismissPermissionPrompt === 'function') dismissPermissionPrompt();
    if (typeof window.closeSlashPopup === 'function') window.closeSlashPopup();
    document.getElementById('scroll-bottom-btn').classList.remove('visible');
    document.body.classList.remove('new-session');
    // Restore input-bar to body if it was moved into #content
    if (bar.parentElement !== document.body) document.body.appendChild(bar);
    state.wsRunning = false;
    updateSpinner();
  }
}

function applyThreadInputState() {
  var bar = document.getElementById('input-bar');
  var input = document.getElementById('msg-input');
  if (!bar || !input) return;
  var blocked = !state.activeThreadCanSend;
  bar.toggleAttribute('inert', blocked);
  bar.setAttribute('aria-disabled', String(blocked));
  input.readOnly = blocked;
  input.placeholder = blocked ? t('session.readOnly') : t('chat.inputPlaceholder');
  if (blocked) {
    input.value = '';
    input.style.height = 'auto';
  }
  if (typeof updateSendBtn === 'function') updateSendBtn();
}

function resetSessionThreads() {
  closeAgentThreadsModal();
  state._titleRename = null;
  state.threadRequestVersion++;
  state.rootSessionId = null;
  state.rootSessionPreview = '';
  state.activeThreadId = null;
  state.activeThreadCanSend = true;
  state.sessionThreads = [];
  var list = document.getElementById('agentThreadsList');
  if (list) list.innerHTML = '';
}

function saveNav() {
  if (!EMBED) sessionStorage.setItem('baton-nav', JSON.stringify(state.appState));
}

function navigateUp() {
  if (EMBED) { embedBack(); return true; } // /exit, /resume: there is no list page in the panel
  if (window.closeProjectTerminal?.()) return true;
  if (state.selectMode) { exitSelectMode(); return true; }

  var active = document.activeElement;
  if (active && typeof active.blur === 'function') active.blur();

  var previous = takePreviousNavigation();
  if (previous) {
    if (previous.session && previous.device && previous.project) {
      state.appState = previous;
      loadMessages(previous.session, previous.sessionPreview);
    } else if (previous.project && previous.device) {
      loadSessions(previous.device, previous.project.hash, previous.project.name);
    } else if (previous.device) {
      loadProjects(previous.device);
    } else {
      loadDevices();
    }
    return true;
  }

  var device = state.appState.device;
  var project = state.appState.project;
  if (state.appState.session && device && project) {
    loadSessions(device, project.hash, project.name);
    return true;
  }
  if (project && device) {
    loadProjects(device);
    return true;
  }
  if (device) {
    loadDevices();
    return true;
  }
  return false;
}

function projectListOptions(device) {
  return {
    key: 'projects:' + device,
    itemsKey: 'projects',
    idKey: 'projectHash',
    skeleton: '<div class="list">' + skeletonItems(4, 'project') + '</div>',
    html: function (data) { return projectsHtml(device, data, false); },
    render: function (data) { renderProjects(device, data); },
    fetchPage: function (cursor) {
      var params = { device: device, limit: LIST_PAGE_SIZE };
      if (cursor) params.cursor = cursor;
      return bridgeList('projects', params);
    }
  };
}

function sessionListOptions(device, projectHash) {
  return {
    key: 'sessions:' + device + ':' + projectHash,
    itemsKey: 'sessions',
    idKey: 'sessionId',
    skeleton: '<div class="list">' + skeletonItems(5, 'session') + '</div>',
    html: function (data) { return sessionsHtml(device, projectHash, data, false); },
    render: function (data) { renderSessions(device, projectHash, data); },
    fetchPage: function (cursor) {
      var params = { device: device, project: projectHash, limit: LIST_PAGE_SIZE };
      if (cursor) params.cursor = cursor;
      return bridgeList('sessions', params);
    }
  };
}

function listData(options, items) {
  var data = {};
  data[options.itemsKey] = items;
  return data;
}

function listTarget(targetState) {
  if (!targetState) {
    if (state.appState.session && state.appState.project) {
      targetState = {
        device: state.appState.device,
        project: state.appState.project,
        session: null
      };
    } else if (state.appState.project) {
      targetState = { device: state.appState.device, project: null, session: null };
    }
  }
  if (!targetState || !targetState.device) return null;
  if (!targetState.project) {
    return Object.assign({ state: targetState }, projectListOptions(targetState.device));
  }
  if (!targetState.session) {
    return Object.assign(
      { state: targetState },
      sessionListOptions(targetState.device, targetState.project.hash)
    );
  }
  return null;
}

function preloadListTarget(target) {
  var memory = target && _listPages.peek(target.key);
  if (!target || (memory && memory.loaded) || readListCache(target.key) || _listPrefetches[target.key]) return;
  _listPrefetches[target.key] = target.fetchPage(null).then(function (data) {
    writeListCache(target.key, data);
    return data;
  }).catch(function () {
    return null;
  });
}

function previewBreadcrumb(targetState) {
  var parts = [];
  if (targetState.device) {
    parts.push('<a>' + esc(targetState.device) + '</a>');
  }
  if (targetState.project) {
    parts.push('<a>' + esc(targetState.project.name) + '</a>');
  }
  return '<div class="breadcrumb-nav">'
    + parts.join('<span class="breadcrumb-sep">/</span>')
    + '</div>';
}

function prepareNavigationPreview(targetState) {
  var target = listTarget(targetState);
  if (!target) return null;

  var memory = _listPages.peek(target.key);
  var cached = memory && memory.loaded
    ? listData(target, memory.items)
    : readListCache(target.key);
  preloadListTarget(target);
  var topBar = document.querySelector('body > .top-bar');
  if (!topBar) return null;

  return {
    topBarHtml: topBar.innerHTML,
    breadcrumbHtml: previewBreadcrumb(target.state),
    breadcrumbDisplay: 'flex',
    contentHtml: cached ? target.html(cached) : target.skeleton,
    scrollTop: memory && memory.loaded ? memory.scrollTop : 0
  };
}

if (!EMBED) attachEdgeBackGesture(navigateUp, prepareNavigationPreview);
document.addEventListener('click', function (e) {
  if (e.target.closest('a[href="setup.html"]')) savePagePreview();
}, true);


function captureListAnchor(content) {
  var top = content.getBoundingClientRect().top;
  var items = content.querySelectorAll('.list > .item[data-id]');
  for (var i = 0; i < items.length; i++) {
    var rect = items[i].getBoundingClientRect();
    if (rect.bottom >= top) {
      return { id: items[i].getAttribute('data-id'), offset: rect.top - top };
    }
  }
  return null;
}

function restoreListPosition(content, scrollTop, anchor) {
  content.scrollTop = scrollTop || 0;
  if (!anchor) return;
  var items = content.querySelectorAll('.list > .item[data-id]');
  for (var i = 0; i < items.length; i++) {
    if (items[i].getAttribute('data-id') !== anchor.id) continue;
    var top = content.getBoundingClientRect().top;
    content.scrollTop += layoutPixels(items[i].getBoundingClientRect().top - top - anchor.offset);
    return;
  }
}

function renderListEntry(options, entry, scrollTop, anchor) {
  var content = document.getElementById('content');
  options.render(listData(options, entry.items));
  restoreListPosition(content, scrollTop, anchor);
  entry.scrollTop = content.scrollTop;
}

function setBreadcrumbLoading(loading) {
  setBreadcrumbItemsLoading(
    document.querySelectorAll('#breadcrumb .breadcrumb-nav a'),
    loading,
  );
}

function setListLoading(loading) {
  var content = document.getElementById('content');
  content.classList.toggle('list-loading', loading);
  var existing = content.querySelector('.loading-more');
  if (!loading) {
    if (existing) existing.remove();
    return;
  }
  if (!existing && content.querySelector('.list')) {
    content.insertAdjacentHTML('beforeend', '<div class="loading-more">'
      + loadingSpinner({ size: 'small', label: t('app.loadingMore') }) + '</div>');
  }
}

function rememberActiveListScroll() {
  if (!_activeListKey) return;
  var content = document.getElementById('content');
  _listPages.rememberScroll(_activeListKey, content.scrollTop);
}

function deactivateList() {
  rememberActiveListScroll();
  setListLoading(false);
  detachLongPress(document.getElementById('content'));
  _activeListKey = null;
  _activeListOptions = null;
}

function invalidatePagedList(key) {
  invalidateListCache(key);
  _listPages.invalidate(key);
  delete _listPrefetches[key];
}

function isCurrentList(options, navVersion, requestId) {
  var entry = _listPages.peek(options.key);
  return _navVersion === navVersion
    && _activeListKey === options.key
    && entry
    && entry.requestId === requestId;
}

function isLatestListRequest(options, requestId) {
  var entry = _listPages.peek(options.key);
  return entry && entry.requestId === requestId;
}

async function loadPagedList(options, navVersion) {
  var content = document.getElementById('content');
  var entry = _listPages.get(options.key);
  var hadMemory = entry.loaded;
  var cached = hadMemory ? null : readListCache(options.key);
  var previousOrder = hadMemory
    ? entry.items.slice(0, LIST_PAGE_SIZE).map(function (item) { return item[options.idKey]; })
    : null;
  _activeListKey = options.key;
  _activeListOptions = options;

  setListLoading(false);
  setBreadcrumbLoading(true);
  if (hadMemory) {
    renderListEntry(options, entry, entry.scrollTop, null);
  } else if (cached) {
    entry = _listPages.applyFirst(options.key, cached, options.itemsKey, options.idKey, false);
    renderListEntry(options, entry, 0, null);
  } else {
    detachLongPress(content);
    content.innerHTML = options.skeleton;
    content.scrollTop = 0;
  }

  var requestId = _listPages.begin(options.key, true);
  var refreshed = false;
  try {
    var prefetched = _listPrefetches[options.key];
    delete _listPrefetches[options.key];
    var fresh = prefetched ? await prefetched : await options.fetchPage(null);
    if (!fresh) fresh = await options.fetchPage(null);
    if (isLatestListRequest(options, requestId)) writeListCache(options.key, fresh);
    if (!isCurrentList(options, navVersion, requestId)) return;
    await waitForListPointer();
    if (!isCurrentList(options, navVersion, requestId)) return;

    var anchor = hadMemory ? captureListAnchor(content) : null;
    var keepScroll = content.scrollTop;
    var preserveLoaded = hadMemory && entry.items.length > LIST_PAGE_SIZE;
    entry = _listPages.applyFirst(
      options.key, fresh, options.itemsKey, options.idKey, preserveLoaded
    );
    var orderChanged = previousOrder && previousOrder.some(function (id, index) {
      return !entry.items[index] || entry.items[index][options.idKey] !== id;
    });
    renderListEntry(options, entry, orderChanged ? 0 : keepScroll, orderChanged ? null : anchor);
    refreshed = true;
  } catch (e) {
    if (_navVersion === navVersion && _activeListKey === options.key && !entry.loaded) {
      content.innerHTML = '<div class="empty">' + esc(t('app.errorMessage', { error: e.message })) + '</div>';
    }
  } finally {
    var stillCurrent = isCurrentList(options, navVersion, requestId);
    _listPages.finish(options.key, requestId);
    if (stillCurrent) {
      setBreadcrumbLoading(false);
      if (refreshed) maybeLoadNextListPage();
    }
  }
}

async function loadNextListPage() {
  var options = _activeListOptions;
  if (!options) return;
  var entry = _listPages.peek(options.key);
  if (!entry || !entry.loaded || !entry.hasMore || !entry.nextCursor) return;
  var requestId = _listPages.begin(options.key, false);
  if (requestId === null) return;

  var navVersion = _navVersion;
  var cursor = entry.nextCursor;
  var appended = false;
  setListLoading(true);
  try {
    var page = await options.fetchPage(cursor);
    if (!isCurrentList(options, navVersion, requestId)) return;
    await waitForListPointer();
    if (!isCurrentList(options, navVersion, requestId)) return;
    var content = document.getElementById('content');
    var keepScroll = content.scrollTop;
    entry = _listPages.append(options.key, page, options.itemsKey, options.idKey);
    renderListEntry(options, entry, keepScroll, null);
    appended = true;
  } catch (e) {
    // Keep the loaded pages; the next scroll retries this cursor.
  } finally {
    var stillCurrent = isCurrentList(options, navVersion, requestId);
    _listPages.finish(options.key, requestId);
    if (stillCurrent) {
      setListLoading(false);
      if (appended) maybeLoadNextListPage();
    }
  }
}

function maybeLoadNextListPage() {
  if (!_activeListOptions || state.appState.session) return;
  var content = document.getElementById('content');
  var distance = content.scrollHeight - content.scrollTop - content.clientHeight;
  if (distance < LIST_PRELOAD_PX) loadNextListPage();
}

function toggleActiveSessions() {
  var grid = document.getElementById('active-section');
  var title = grid && grid.previousElementSibling;
  if (!grid) return;
  var show = grid.style.display === 'none';
  grid.style.display = show ? '' : 'none';
  if (title) title.classList.toggle('expanded', show);
  sessionStorage.setItem('apeek_activeCollapsed', show ? '0' : '1');
}

// ---- Active session card click ----
function openActiveSession(el) {
  var d = el.dataset;
  state.appState = {
    device: d.device,
    project: { hash: d.phash, name: d.pname },
    session: null,
    sessionPreview: '',
    isAgent: d.isagent === 'true',
    runtime: sessionRuntime(d.sid, d.runtime)
  };
  loadMessages(d.sid, d.preview);
}

function openSession(el) {
  state.appState.isAgent = el.dataset.isagent === 'true';
  state.appState.runtime = sessionRuntime(el.dataset.sid, el.dataset.runtime);
  loadMessages(el.dataset.sid, el.dataset.preview);
}

async function openNotificationSession(target) {
  window.closeProjectTerminal?.({ keepAlive: false });
  state.appState = {
    device: target.device,
    project: { hash: target.projectHash, name: target.projectName || target.projectHash },
    session: null,
    sessionPreview: '',
    runtime: sessionRuntime(target.sessionId),
  };
  return loadMessages(target.sessionId, target.sessionTitle || '', {
    rootSessionId: target.rootSessionId || target.sessionId,
  });
}

function shortModel(m) {
  return (m || 'unknown').replace(/^claude-/, '');
}

// ---- Devices ----
function rememberDevices(data) {
  (data?.devices || []).forEach(function (device) {
    state.deviceOnlineMap[device.deviceName] = device.online;
  });
  window.__deviceDisplayNames = state.deviceDisplayNameMap;
}

async function loadDevices() {
  window.deactivateProjectTerminal?.();
  window.deactivateProjectFiles?.();
  window.deactivateGitStatus?.();
  resetSessionThreads();
  deactivateList();
  var wasHome = !state.appState.device && !state.appState.project && !state.appState.session;
  var homePreview = prepareNavigation({ device: null, project: null, session: null });
  // Reusing the in-flight home run keeps its generation, so that run still renders and stops the spinner.
  var myNav = wasHome && window.__homeLoadPromise ? _navVersion : ++_navVersion;
  if (state.selectMode) { state.selectMode = false; state.selectType = null; state.selected = new Set(); }
  state.appState = { device: null, project: null, session: null, sessionPreview: '' };
  markCurrentRoute(state.appState);
  disconnectWs();
  showInputBar(false);
  updateBreadcrumb();
  if (window.__homeLoadPromise) document.getElementById('top-right').classList.add('syncing');
  saveNav();
  attachLongPress(document.getElementById('content'), 'device', openDeviceDeleteModal);

  // The inline shell starts the cold-load run before app.js arrives. Reuse it
  // instead of launching a second request/render pipeline.
  if (window.__homeLoadPromise && wasHome) {
    window.__preload = null;
    return window.__homeLoadPromise.then(function (fresh) {
      if (_navVersion !== myNav || !fresh || !fresh[1]) return;
      rememberDevices(fresh[1]);
    });
  }

  var preload = wasHome ? window.__preload : null;
  window.__preload = null;
  var activePromise = (preload && preload.active) || bridgeHome();
  var devicesPromise = (preload && preload.devices) || bridgeDevices();
  return window.__loadHome(activePromise, devicesPromise, {
    resetScroll: !homePreview,
    restoreSnapshot: homePreview,
    isCurrent: function () { return _navVersion === myNav; },
    onFresh: function (_activeData, devData) {
      rememberDevices(devData);
      showStats(devData.devices.length + ' device(s)');
    }
  });
}

function refreshForegroundView() {
  if (document.visibilityState !== 'visible') return Promise.resolve(false);
  if (document.getElementById('projectTerminalPage')) return Promise.resolve(false);
  if (_foregroundRefresh) return _foregroundRefresh;
  _foregroundRefresh = Promise.resolve().then(function () {
    if (state.projectFilesOpen || state.gitStatusOpen) {
      var jobs = [state.projectFilesOpen ? window.refreshProjectFiles?.() : window.refreshGitStatus?.()];
      if (state.appState.session && typeof window.resumeSessionForeground === 'function') {
        jobs.push(window.resumeSessionForeground());
      }
      return Promise.all(jobs);
    }
    if (state.appState.session) {
      return typeof window.resumeSessionForeground === 'function'
        ? window.resumeSessionForeground()
        : false;
    }
    if (state.appState.project && state.appState.device) {
      return loadSessions(
        state.appState.device,
        state.appState.project.hash,
        state.appState.project.name,
      );
    }
    if (state.appState.device) return loadProjects(state.appState.device);
    return loadDevices();
  }).finally(function () {
    _foregroundRefresh = null;
  });
  return _foregroundRefresh;
}

function handleVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    _pageWasHidden = true;
    return;
  }
  if (!_pageWasHidden) return;
  _pageWasHidden = false;
  refreshForegroundView();
}

document.addEventListener('visibilitychange', handleVisibilityChange);

// ---- Projects ----
function projectsHtml(device, data, sel) {
  return '<div class="list' + (sel ? ' select-mode' : '') + '">' + data.projects.map(function (p) {
    var rc = p.runningCount || 0, ic = p.needsInputCount || 0;
    var projHref = '#/' + encodeURIComponent(device) + '/' + encodeURIComponent(p.projectHash);
    // Nav onclick always baked; in select mode the capture click handler intercepts + toggles.
    var onclick = 'loadSessions(\'' + jsArg(device) + '\',\'' + jsArg(p.projectHash) + '\',\'' + jsArg(p.projectName) + '\');return false;';
    return '<a class="item project-item" data-id="' + esc(p.projectHash) + '" href="' + projHref + '" onclick="' + onclick + '">'
      + (sel ? selectBox(p.projectHash) : '')
      + '<div class="item-main"><div class="item-top"><span class="title">' + esc(p.projectName) + '</span><span class="item-time">' + timeAgo(p.lastActive) + '</span></div>'
      + '<div class="subtitle">' + esc(p.projectPath) + '</div>'
      + '<div class="item-bottom"><span class="meta-left">' + esc(t('app.sessionCount', { count: p.sessionCount })) + '</span><span class="item-status">' + esc(t('status.runningCount', { count: rc })) + ' &middot; ' + esc(t('status.needsInputCount', { count: ic })) + '</span></div></div>'
      + '</a>';
  }).join('') + '</div>';
}

function renderProjects(device, data) {
  var content = document.getElementById('content');
  var sel = state.selectMode && state.selectType === 'project';
  detachLongPress(content);
  content.innerHTML = projectsHtml(device, data, sel);
  attachLongPress(content, 'project');
  showStats(data.projects.length + ' project(s)');
}

async function loadProjects(device) {
  var keptTools = closeProjectTools(device, null);
  resetSessionThreads();
  rememberActiveListScroll();
  document.body.classList.add('browse-view');
  var restoreLoadedPages = state.appState.device === device && !!state.appState.project;
  var options = projectListOptions(device);
  if (!restoreLoadedPages) _listPages.invalidate(options.key);
  prepareNavigation({ device: device, project: null, session: null });
  var myNav = ++_navVersion;
  if (state.selectMode) { state.selectMode = false; state.selectType = null; state.selected = new Set(); }
  state.appState = { device: device, project: null, session: null, sessionPreview: '' };
  markCurrentRoute(state.appState);
  disconnectWs();
  showInputBar(false);
  updateBreadcrumb();
  saveNav();
  if (keptTools) saveKeptToolViews();
  return loadPagedList(options, myNav);
}

// ---- Sessions ----
function sessionsHtml(device, projectHash, data, sel) {
  if (!data.sessions.length) {
    return '<div class="empty">' + esc(t('app.noSessions')) + '<br><br>'
      + '<button class="modal-btn cancel" onclick="startNewSession(\'' + jsArg(projectHash) + '\')">' + esc(t('app.startSession')) + '</button></div>';
  }
  return '<div class="list' + (sel ? ' select-mode' : '') + '">'
    + data.sessions.map(function (s) {
    var sessionHref = '#/' + encodeURIComponent(device) + '/' + encodeURIComponent(projectHash) + '/' + s.sessionId;
    var agentCount = Math.max(0, Number(s.agentCount) || 0);
    var agentBadge = s.isAgent && !agentCount ? '<span class="badge agent">' + esc(t('common.agent')) + '</span>' : '';
    var childAgentsBadge = agentCount
      ? '<span class="badge agent">' + esc(t('common.agentCount', { count: agentCount })) + '</span>'
      : '';
    var displayStatus = s.status;
    var sLabel = statusLabel(displayStatus);
    var sClass = statusClass(displayStatus);
    var statusBadge = '<span class="badge ' + sClass + '">' + sLabel + '</span>';
    var runtime = sessionRuntime(s.sessionId);
    var nativeId = nativeSessionId(s.sessionId, '', runtime);
    var shortId = shortSessionId(s.sessionId, '', runtime);
    var title = attachmentPreviewText(s.preview || (s.isAgent && s.agentName) || t('common.noPreview'));
    var resumeCommand = (s.resumable !== false && runtimeInfo(runtime).resume?.(nativeId, s.projectPath)) || nativeId;
    var sidLabel = '<span class="meta-sid-copy" title="' + esc(t('session.copyCommand', { command: resumeCommand })) + '"'
      + ' data-copy="' + esc(resumeCommand) + '">' + esc(shortId) + '</span>';
    var metadata = '<span>' + esc(s.model || t('session.unknownModel')) + '</span>'
      + '<span class="meta-sid" title="' + esc(nativeId) + '"> &middot; ' + sidLabel + '</span>'
      + '<span> &middot; ' + formatSize(s.size) + '</span>';
    var secondary = s.status === 'needs_input' && s.agentDetail
      ? '<span class="session-secondary-toggle" role="button" tabindex="0" aria-label="' + esc(t('session.showMetadata')) + '">'
        + '<span class="session-secondary-view session-detail-view">' + esc(s.agentDetail) + '</span>'
        + '<span class="session-secondary-view session-meta-view">' + metadata + '</span></span>'
      : '<span class="session-secondary-static">' + metadata + '</span>';
    // Nav onclick always baked; in select mode the capture click handler intercepts + toggles.
    var onclick = 'if(window.getSelection().toString())return false;openSession(this);return false;';
    return '<a class="item session-item" data-id="' + esc(s.sessionId) + '" href="' + sessionHref + '" data-sid="' + esc(s.sessionId) + '" data-preview="' + esc(s.preview || '') + '" data-runtime="' + runtime + '" data-isagent="' + (s.isAgent ? 'true' : '') + '" onclick="' + onclick + '">'
      + (sel ? selectBox(s.sessionId) : '')
      + '<div class="item-main"><div class="item-top"><span class="title">' + esc(title) + '</span>'
      + sessionRenameButton()
      + '<span class="session-badges">' + agentBadge + childAgentsBadge + statusBadge + runtimeIcon(s.sessionId, runtime) + '</span></div>'
      + '<div class="item-bottom session-item-bottom"><span class="session-secondary-slot">' + secondary + '</span>'
      + '<span class="item-time">' + timeAgo(s.lastActive) + '</span></div></div>'
      + '</a>';
  }).join('') + '</div>';
}

function attachSessionIdCopy(container) {
  container.querySelectorAll('.meta-sid-copy').forEach(function (target) {
    var label = target.textContent;
    target.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (target.classList.contains('copied') || !navigator.clipboard?.writeText) return;
      navigator.clipboard.writeText(target.dataset.copy).then(function () {
        target.innerHTML = CHECK_ICON_SVG;
        target.classList.add('copied');
        setTimeout(function () {
          target.textContent = label;
          target.classList.remove('copied');
        }, 2000);
      }, function () {});
    });
  });
}

function attachSessionSecondaryToggles(container) {
  container.querySelectorAll('.session-secondary-toggle').forEach(function (target) {
    function toggle(event) {
      event.preventDefault();
      event.stopPropagation();
      var showingMetadata = target.classList.toggle('show-meta');
      target.setAttribute('aria-label', showingMetadata ? t('session.showPendingRequest') : t('session.showMetadata'));
    }

    target.addEventListener('click', toggle);
    target.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') toggle(event);
    });
  });
}

function renderSessions(device, projectHash, data) {
  var content = document.getElementById('content');
  var sel = state.selectMode && state.selectType === 'session';
  detachLongPress(content);
  content.innerHTML = sessionsHtml(device, projectHash, data, sel);
  if (!data.sessions.length) {
    showStats('0 session(s)');
    return;
  }
  var list = content.querySelector('.list');
  attachSessionIdCopy(list);
  attachSessionSecondaryToggles(list);
  attachLongPress(content, 'session');
  showStats(data.sessions.length + ' session(s)');
}

// A docked tool stays open on another page of its device until closed by hand;
// Git shows the page's project, so it closes when the project changes.
function closeProjectTools(device, projectHash) {
  if (window.sideDockKeeps?.(device)) {
    if ((projectHash || null) !== (state.appState.project?.hash || null)) window.deactivateGitStatus?.();
    return true;
  }
  window.deactivateProjectTerminal?.();
  window.deactivateProjectFiles?.();
  window.deactivateGitStatus?.();
  return false;
}

// Saved tool views name the Session they were opened on; a kept tool moves with the page.
function saveKeptToolViews() {
  if (state.gitStatusOpen) {
    saveGitStatusView(state.appState);
    try {
      var diff = JSON.parse(sessionStorage.getItem(GIT_DIFF_VIEW_KEY) || 'null');
      if (diff) saveGitDiffView(state.appState, diff);
    } catch (error) {}
  }
  window.keepProjectFiles?.();
  var terminal = window.projectTerminalFolder?.();
  if (terminal) saveTerminalView(state.appState, undefined, terminal);
}

async function loadSessions(device, projectHash, projectName) {
  var keptTools = closeProjectTools(device, projectHash);
  resetSessionThreads();
  rememberActiveListScroll();
  document.body.classList.add('browse-view');
  var restoreLoadedPages = state.appState.device === device
    && !!state.appState.session
    && !!state.appState.project
    && state.appState.project.hash === projectHash;
  var options = sessionListOptions(device, projectHash);
  if (!restoreLoadedPages) _listPages.invalidate(options.key);
  prepareNavigation({
    device: device,
    project: { hash: projectHash, name: projectName || projectHash },
    session: null
  });
  var myNav = ++_navVersion;
  if (state.selectMode) { state.selectMode = false; state.selectType = null; state.selected = new Set(); }
  state.appState = { device: device, project: { hash: projectHash, name: projectName || projectHash }, session: null, sessionPreview: '' };
  markCurrentRoute(state.appState);
  disconnectWs();
  showInputBar(false);
  updateBreadcrumb();
  saveNav();
  if (keptTools) saveKeptToolViews();
  return loadPagedList(options, myNav);
}

function createNewProject() {
  var modal = document.getElementById('newProjectModal');
  var input = document.getElementById('newProjectInput');
  var err = document.getElementById('newProjectError');
  input.value = '~/';
  err.textContent = '';
  showCenteredModal(modal);
  browseNewProjectPath('');
  setTimeout(function () {
    if (modal.style.display === 'none') return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, 100);
}

function closeNewProjectModal() {
  closeNewProjectDirectoryPicker();
  if (state._pendingCreatePath) {
    state._pendingCreatePath = null;
    disconnectWs();
  }
  var modal = document.getElementById('newProjectModal');
  hideCenteredModal(modal);
  var input = document.getElementById('newProjectInput');
  var btn = modal.querySelector('.modal-btn.confirm');
  if (input) input.disabled = false;
  setButtonLoading(btn);
}

// Enter creates like the button; while a listing loads it browses first and creates once that
// browse succeeds with no typing in between. IME commits are ignored.
async function newProjectEnter(event) {
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  var btn = document.querySelector('#newProjectModal .modal-btn.confirm');
  if (btn.disabled && !(await browseNewProjectPath())) return;
  if (!btn.disabled) submitNewProject();
}

async function submitNewProject() {
  var input = document.getElementById('newProjectInput');
  var err = document.getElementById('newProjectError');
  var btn = document.querySelector('#newProjectModal .modal-btn.confirm');
  if (btn.disabled) return;
  var projectPath = input.value.trim();
  if (!projectPath) { err.textContent = t('app.pathEmpty'); return; }
  err.textContent = '';
  state._pendingCreatePath = projectPath;
  // Loading state: disable inputs, show spinner on button
  input.disabled = true;
  setButtonLoading(btn, t('common.creating'));
  var result;
  try {
    await window.loadViewerLibs();
    if (state._pendingCreatePath !== projectPath) return;
    result = await window.bridgeRequest('create_project', { projectPath: projectPath });
  } catch (error) {
    result = { ok: false, error: error.message === 'offline' ? t('app.deviceIsOffline') : error.message || t('app.createProjectFailed') };
  }
  if (state._pendingCreatePath !== projectPath) return;
  state._pendingCreatePath = null;
  if (result.ok) {
    closeNewProjectModal();
    // An empty project is in no list yet: go straight to its new-session input, named by the
    // reply (else the hash's last segment, …-test3 → test3).
    var name = result.projectName || (result.projectHash || '').split('-').filter(Boolean).pop() || result.projectHash;
    state.appState.project = { hash: result.projectHash, name: name };
    startNewSession(result.projectHash);
    return;
  }
  input.disabled = false;
  setButtonLoading(btn);
  err.textContent = result.error || t('app.createProjectFailed');
}

var _deleteCountdownTimer = null;
var _deviceToDelete = null;

function openDeleteModal() {
  if (!state.selected.size) return;
  _deviceToDelete = null;
  var modal = document.getElementById('deleteModal');
  var n = state.selected.size;
  var isProject = state.selectType === 'project';
  document.getElementById('deleteModalTitle').textContent = t(isProject ? 'app.deleteProjectsTitle' : 'app.deleteSessionsTitle', { count: n });
  document.getElementById('deleteModalDesc').textContent = t(isProject ? 'app.deleteProjectsDesc' : 'app.deleteSessionsDesc', { count: n });
  var err = document.getElementById('deleteError'); if (err) err.textContent = '';
  resetDeleteBtn();
  showCenteredModal(modal);
}

function resetDeleteBtn() {
  if (_deleteCountdownTimer) { clearInterval(_deleteCountdownTimer); _deleteCountdownTimer = null; }
  var btn = document.getElementById('deleteConfirmBtn');
  setButtonLoading(btn);
  btn.textContent = t('common.delete');
}

// Removing a device uninstalls its Bridge: a 5s countdown before the button is clickable (guards misfires).
function armDeleteCountdown(label) {
  var btn = document.getElementById('deleteConfirmBtn');
  var left = 5;
  btn.disabled = true; btn.textContent = t('app.countdownLabel', { label: label, seconds: left });
  _deleteCountdownTimer = setInterval(function () {
    left--;
    if (left <= 0) { clearInterval(_deleteCountdownTimer); _deleteCountdownTimer = null; btn.disabled = false; btn.textContent = label; }
    else btn.textContent = t('app.countdownLabel', { label: label, seconds: left });
  }, 1000);
}

function closeDeleteModal() {
  resetDeleteBtn();
  _deviceToDelete = null;
  hideCenteredModal(document.getElementById('deleteModal'));
}

// Removing a device deletes its records and makes its Bridge uninstall itself; files stay.
function openDeviceDeleteModal(device) {
  _deviceToDelete = device;
  var name = (window.__deviceDisplayNames || {})[device] || device;
  document.getElementById('deleteModalTitle').textContent = t('common.removeName', { name: name });
  document.getElementById('deleteModalDesc').textContent = t('app.removeDeviceDesc');
  var err = document.getElementById('deleteError'); if (err) err.textContent = '';
  resetDeleteBtn();
  armDeleteCountdown(t('common.remove'));
  showCenteredModal(document.getElementById('deleteModal'));
}

async function submitDeviceDelete(btn) {
  var device = _deviceToDelete;
  setButtonLoading(btn, t('app.removing'));
  try {
    await removeDevice('/api/bridge/delete-device', { deviceName: device });
  } catch (e) {
    var err = document.getElementById('deleteError'); if (err) err.textContent = t('app.removeFailed', { error: e.message });
    setButtonLoading(btn);
    btn.textContent = t('common.remove');
    return;
  }
  closeDeleteModal();
  localStorage.removeItem('apeek_home_cache');
  invalidatePagedList('projects:' + device);
  document.querySelectorAll('.device-card[data-name]').forEach(function (card) {
    if (card.dataset.name === device) card.remove();
  });
  loadDevices();
}

// The Bridge deletes the original files; lists follow from them. A failure stays visible for a retry.
async function performDelete(device, isProject, ids) {
  await window.loadViewerLibs();
  // The Bridge reports progress while it deletes; the last frame is the outcome.
  var filesResult;
  try {
    var reply = await window.bridgeRequest('delete_files', isProject ? { projectHashes: ids } : { sessionIds: ids }, device);
    filesResult = (reply.frames || []).at(-1) || { ok: false };
  } catch (error) {
    filesResult = { ok: false, timeout: error.message === 'timeout', error: error.message === 'offline' ? t('app.deviceIsOffline') : error.message };
  }
  if (!filesResult.ok) {
    throw new Error(filesResult.timeout
      ? t('app.deleteTimeout')
      : filesResult.error || t('app.deleteFilesFailed'));
  }
  return { files: filesResult };
}

async function submitDelete() {
  var btn = document.getElementById('deleteConfirmBtn');
  if (btn.disabled) return;
  if (_deviceToDelete) return submitDeviceDelete(btn);
  var ids = Array.from(state.selected);
  if (!ids.length) return;
  var device = state.appState.device || '';
  var isProject = state.selectType === 'project';
  setButtonLoading(btn, t('app.deleting'));
  try {
    await performDelete(device, isProject, ids);
  } catch (e) {
    var err = document.getElementById('deleteError'); if (err) err.textContent = t('app.deleteFailed', { error: e.message });
    setButtonLoading(btn);
    return;
  }
  closeDeleteModal();
  if (isProject) {
    await Promise.all(ids.map(function (projectHash) {
      return deleteProjectDataCache({
        server: state.SERVER,
        device: device,
        projectHash: projectHash,
      });
    }));
    invalidatePagedList('projects:' + device);
    ids.forEach(function (projectHash) {
      invalidatePagedList('sessions:' + device + ':' + projectHash);
    });
    loadProjects(device);
  } else {
    invalidatePagedList('sessions:' + state.appState.device + ':' + state.appState.project.hash);
    loadSessions(state.appState.device, state.appState.project.hash, state.appState.project.name);
  }
}

// New-session hero agent checkbox toggled — reflect in breadcrumb + send button.
function onNewAsAgentToggle(checked) {
  state.appState.isAgent = checked;
  updateBreadcrumb();
  if (typeof updateSendBtn === 'function') updateSendBtn();
}

function applyNewSessionRuntime(runtime, remember) {
  if (!runtime || !state.newSessionRuntimes.includes(runtime)) return;
  state.appState.runtime = runtime;
  if (remember) {
    try {
      localStorage.setItem(
        newSessionRuntimePreferenceKey(state.appState.device),
        runtime,
      );
    } catch (e) {}
  }
  var agent = document.getElementById('newAsAgent');
  var agentToggle = document.getElementById('newAgentToggle');
  var canAgent = runtimeInfo(runtime).features.agentToggle;
  if (!canAgent) {
    state.appState.isAgent = false;
    if (agent) agent.checked = false;
  }
  if (agentToggle) agentToggle.hidden = !canAgent;
  var messages = document.querySelector('.messages');
  if (messages) messages.className = 'messages runtime-' + runtime;
  updateBreadcrumb();
  if (typeof updateSendBtn === 'function') updateSendBtn();
}

function toggleNewSessionRuntime() {
  if (state.appState.session !== '__new__') return;
  applyNewSessionRuntime(
    nextNewSessionRuntime(usableNewSessionRuntimes(), state.appState.runtime),
    true,
  );
}

async function startNewSession(projectHash) {
  window.deactivateProjectTerminal?.();
  window.deactivateProjectFiles?.();
  window.deactivateGitStatus?.();
  resetSessionThreads();
  deactivateList();
  document.body.classList.remove('browse-view');
  // A touch-scroll from the previous session can keep dispatching after the
  // route changes. Mark the new-session route before the async viewer load so
  // those stale events cannot re-show the session-only scroll indicator.
  state.appState.session = '__new__';
  activateComposerDraft('__new__');
  state.stickBottom = true;
  document.getElementById('scroll-bottom-btn').classList.remove('visible');
  var myNav = ++_navVersion;
  prepareNavigation({
    device: state.appState.device,
    project: state.appState.project,
    session: '__new__'
  });
  await window.loadViewerLibs();
  if (_navVersion !== myNav) return;
  var runtimes = virtualProjectRuntimes(projectHash) || knownNewSessionRuntimes() || creatableRuntimes();
  state.newSessionRuntimes = runtimes;
  state.newSessionUnavailable = {};
  var runtime = preferredNewSessionRuntime(runtimes, savedNewSessionRuntime());
  // Clear a prior session's permission prompt so its disabled input doesn't carry over.
  if (typeof dismissPermissionPrompt === 'function') dismissPermissionPrompt();
  state.appState.sessionPreview = t('newSession.title');
  state.appState.runtime = runtime || 'claude';
  markCurrentRoute(state.appState);
  // Reset tier — else a prior session's ai-title tier (3) blocks this session's first-prompt fallback (tier 1).
  state._titleTier = 0;
  state.appState.isAgent = false;
  updateBreadcrumb();
  saveNav();
  // Reset WS message state for new session
  state.wsAllMessages = [];
  state.wsTitleRows = [];
  state.wsMessageUuids = new Set();
  state.wsMessageCount = 0;
  state.wsRenderedCount = 0;
  state.wsHasMore = false;
  state.wsOldestTimestamp = '';
  state.wsLoadingOlder = false;
  disconnectWs();
  state.pendingSentMessages = [];
  var content = document.getElementById('content');
  var bar = document.getElementById('input-bar');
  if (bar && bar.parentElement !== document.body) document.body.appendChild(bar);
  if (!runtime) {
    content.innerHTML = '<div class="empty">' + esc(t('newSession.unavailable')) + '</div>';
    document.body.classList.remove('new-session');
    showInputBar(false);
    return;
  }
  // Agent mode: always starts unchecked; choice is not persisted across sessions.
  content.innerHTML =
    '<div class="new-session-hero">'
      + '<img class="hero-logo" src="assets/baton-logo.svg" alt="">'
      + '<div class="hero-title">Baton</div>'
      + '<label class="agent-toggle" id="newAgentToggle"' + (runtimeInfo(runtime).features.agentToggle ? '' : ' hidden') + '><input type="checkbox" id="newAsAgent" onchange="onNewAsAgentToggle(this.checked)">' + esc(t('newSession.agentToggle')) + '</label>'
    + '</div>'
    + '<div class="messages runtime-' + runtime + '" hidden></div>';
  document.body.classList.add('new-session');
  showInputBar(true);
  // Move input-bar into #content so it sits with the hero in centered flex group.
  // Restored to body on first send (see ws.js doSend) or on showInputBar(false).
  // Moving it drops focus without a blur event; blur first so main.mm hears it.
  if (bar && bar.parentElement !== content) { document.getElementById('msg-input')?.blur(); content.appendChild(bar); }
  // Sync the static #send-btn placeholder to the current composer state
  if (typeof updateSendBtn === 'function') updateSendBtn();
  newSessionRequest(projectHash);
  refreshNewSessionRuntimes(myNav);
}

// A virtual project (`<runtime>:<name>`) has no folder; only its own runtime creates Sessions there.
function virtualProjectRuntimes(projectHash) {
  var prefix = String(projectHash || '').split(':');
  return prefix.length > 1 && RUNTIMES[prefix[0]] ? [prefix[0]] : null;
}

// The Bridge's ping lists the runtimes it can create; older Bridges keep the fallback list.
async function refreshNewSessionRuntimes(nav, recheck) {
  var reply;
  try { reply = await window.bridgeRequest('ping', recheck ? { recheck: true } : {}, state.appState.device); } catch (e) { return; }
  if (_navVersion !== nav || !Array.isArray(reply?.runtimes)) return;
  var runtimes = inMenuOrder(reply.runtimes);
  if (!runtimes.length) return;
  try { localStorage.setItem(newSessionRuntimesKey(), JSON.stringify(runtimes)); } catch (e) {}
  var only = virtualProjectRuntimes(state.appState.project?.hash);
  if (only) runtimes = runtimes.filter(function (runtime) { return only.includes(runtime); });
  var unavailable = reply.unavailable || {};
  if (!runtimes.length || (runtimes.join() === state.newSessionRuntimes.join() && !unavailable[state.appState.runtime])) {
    state.newSessionUnavailable = unavailable;
    return;
  }
  state.newSessionRuntimes = runtimes;
  state.newSessionUnavailable = unavailable;
  // The saved choice may only now be offered (the Bridge reports runtimes after the view opens).
  var saved = savedNewSessionRuntime(), usable = usableNewSessionRuntimes();
  applyNewSessionRuntime(preferredNewSessionRuntime(usable, usable.includes(saved) ? saved : state.appState.runtime), false);
}

// Runtimes whose CLI the Bridge found (all of them when none was found).
function usableNewSessionRuntimes() {
  var usable = state.newSessionRuntimes.filter(function (runtime) { return !state.newSessionUnavailable[runtime]; });
  return usable.length ? usable : state.newSessionRuntimes;
}

function inMenuOrder(runtimes) {
  return Object.keys(RUNTIMES).filter(function (runtime) { return runtimes.includes(runtime); });
}

// The last ping's list, so the view opens on the saved runtime instead of flashing the fallback.
function newSessionRuntimesKey() {
  return 'apeek_new_session_runtimes:' + String(state.appState.device || '');
}

function knownNewSessionRuntimes() {
  try {
    var runtimes = JSON.parse(localStorage.getItem(newSessionRuntimesKey()) || 'null');
    return Array.isArray(runtimes) && runtimes.length && runtimes.every(function (runtime) { return RUNTIMES[runtime]; })
      ? inMenuOrder(runtimes) : null;
  } catch (e) { return null; }
}

function savedNewSessionRuntime() {
  try { return localStorage.getItem(newSessionRuntimePreferenceKey(state.appState.device)) || ''; } catch (e) { return ''; }
}

// ---- Messages ----
async function loadMessages(sessionId, preview, options) {
  var keptTools = closeProjectTools(state.appState.device, state.appState.project?.hash);
  options = options || {};
  var rootSessionId = options.rootSessionId || sessionId;
  var rootSessionPreview = options.rootSessionPreview
    || (rootSessionId === sessionId ? preview : state.rootSessionPreview)
    || '';
  deactivateList();
  document.body.classList.remove('browse-view');
  prepareNavigation({
    device: state.appState.device,
    project: state.appState.project,
    session: rootSessionId
  });
  // Update state + breadcrumb before any await — a fast follow-up nav must not be
  // overwritten when this call resumes.
  document.body.classList.remove('new-session');
  var myNav = ++_navVersion;
  state.rootSessionId = rootSessionId;
  state.rootSessionPreview = rootSessionPreview;
  state.activeThreadId = sessionId;
  state.activeThreadCanSend = options.canSend !== false;
  if (state.activeThreadCanSend) activateComposerDraft(sessionId);
  else deactivateComposerDraft();
  applyThreadInputState();
  if (!options.preserveThreads) {
    state.threadRequestVersion++;
    state.sessionThreads = cachedSessionThreads(rootSessionId);
    var threadList = document.getElementById('agentThreadsList');
    if (threadList) threadList.innerHTML = '';
    closeAgentThreadsModal();
  }
  state.appState.session = rootSessionId;
  state.appState.sessionPreview = rootSessionPreview;
  // A thread's own runtime: an unprefixed (Claude) id would otherwise inherit the previous thread's.
  var thread = state.sessionThreads.find(function (candidate) { return candidate.sessionId === sessionId; });
  state.appState.runtime = sessionRuntime(sessionId, thread?.runtime || (sessionId === rootSessionId ? state.appState.runtime : ''));
  markCurrentRoute(state.appState);
  state.stickBottom = true; // open a session pinned to the latest message
  // List preview = bridge's getPreview (custom > ai > summary > firstUser > lastPrompt); treat as ai-title tier floor.
  state._titleTier = preview ? 3 : 0;
  state.wsRunning = false;
  updateBreadcrumb();
  if (options.restoreGitStatus) openGitStatusPage({ restoring: true });
  // Skeleton before any await — loadViewerLibs can take a while and the old page would linger.
  var content = document.getElementById('content');
  // New Session keeps the bar inside #content: replacing it would delete the bar (a push opened from there).
  var bar = document.getElementById('input-bar');
  if (bar && bar.parentElement !== document.body) { document.getElementById('msg-input')?.blur(); document.body.appendChild(bar); }
  content.innerHTML = skeletonMessages();
  showInputBar(true);
  saveNav(); // before the await: a stale-chunk reload must come back to this Session
  if (keptTools) saveKeptToolViews();
  try {
    await window.loadViewerLibs();
  } catch (e) {
    if (_navVersion === myNav) content.innerHTML = '<div class="empty">' + esc(t('app.errorMessage', { error: e.message })) + '</div>';
    return;
  }
  if (_navVersion !== myNav) return;
  updateSendBtn();

  state.wsAllMessages = [];
  state.wsMessageUuids = new Set();
  state.wsMessageCount = 0;
  state.wsHasMore = false;
  state.wsOldestTimestamp = '';
  state.wsLoadingOlder = false;
  state.wsTitleRows = [];
  state.wsHistoryPhase = '';
  // Switching sessions: drop the prior session's optimistic bubbles + orphan
  // state so they cannot match messages from the newly opened session.
  state.pendingSentMessages = [];
  // The first history reply says whether the root has subagents; `threads` is asked only then.
  if (!options.preserveThreads) state.threadsPendingRoot = rootSessionId;
  startWs(sessionId);

  try {
    var t0 = performance.now();
    var result = await loadLatestMessages(sessionId);
    if (_navVersion !== myNav) return;
    if (result.ok === false && !result.handled && state.wsAllMessages.length === 0
      && !content.querySelector('.messages .assistant-turn, .messages .msg-user')) {
      throw result.error || new Error(t('app.loadMessagesFailed'));
    }
    var latency = Math.round(performance.now() - t0);
    requestAnimationFrame(function () {
      if (_navVersion === myNav) maybeLoadOlderAndPrepend();
    });
    showStats(state.wsMessageCount + ' messages | ' + latency + 'ms');
  } catch (e) {
    if (_navVersion !== myNav) return;
    content.innerHTML = '<div class="empty">' + esc(t('app.errorMessage', { error: e.message })) + '</div>';
  }
  saveNav();
}

// ---- Scroll-to-bottom ----
function scrollToBottom() {
  var el = document.getElementById('content');
  state.stickBottom = true; // tapping the button re-enables follow-new-content
  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
}

// Keep scroll-to-bottom button 12px above #input-bar regardless of platform/keyboard/safe-area.
function positionScrollBtn() {
  var bar = document.getElementById('input-bar');
  var btn = document.getElementById('scroll-bottom-btn');
  if (!bar || !btn) return;
  if (bar.offsetHeight === 0 || bar.style.display === 'none') { btn.style.bottom = ''; return; }
  btn.style.bottom = (bar.offsetHeight + 12) + 'px';
}
var _scrollBtnPositionTimer = 0;
function scheduleScrollBtnPosition() {
  positionScrollBtn();
  requestAnimationFrame(function () {
    requestAnimationFrame(positionScrollBtn);
  });
  clearTimeout(_scrollBtnPositionTimer);
  _scrollBtnPositionTimer = setTimeout(positionScrollBtn, 420);
}
(function () {
  var bar = document.getElementById('input-bar');
  if (bar && window.ResizeObserver) {
    new ResizeObserver(positionScrollBtn).observe(bar);
  }
  window.addEventListener('resize', scheduleScrollBtnPosition);
  window.addEventListener('orientationchange', scheduleScrollBtnPosition);
  positionScrollBtn();
})();

(function () {
  var btn = document.getElementById('scroll-bottom-btn');
  var content = document.getElementById('content');
  var pointerId = null;
  var pointerStartY = 0;
  var userScrollActive = false;
  var userScrollSettleTimer = 0;
  var resumeBottomWhenSettled = false;

  function bottomDistance() {
    return content.scrollHeight - content.scrollTop - content.clientHeight;
  }

  function updateScrollButton() {
    if (!state.appState.session || state.appState.session === '__new__') {
      btn.classList.remove('visible');
      return false;
    }
    var buttonWasVisible = btn.classList.contains('visible');
    var nearBottom = bottomDistance() < 100;
    btn.classList.toggle('visible', !nearBottom);
    if (!state.stickBottom && buttonWasVisible && nearBottom) {
      state.stickBottom = true;
    }
    return !nearBottom;
  }

  function settleUserScrollSoon() {
    clearTimeout(userScrollSettleTimer);
    userScrollSettleTimer = setTimeout(function () {
      if (pointerId !== null) return;
      userScrollActive = false;
      if (state.stickBottom) {
        resumeBottomWhenSettled = false;
      } else if (resumeBottomWhenSettled || bottomDistance() <= 1) {
        // Also a gesture that ends at the very bottom (e.g. wheel down while already there).
        resumeBottomWhenSettled = false;
        state.stickBottom = true;
      }
      updateScrollButton();
    }, 140);
  }

  function interruptBottomFollow() {
    if (!state.appState.session || state.appState.session === '__new__') return;
    var wasUserScrollActive = userScrollActive;
    if (!wasUserScrollActive) {
      resumeBottomWhenSettled = false;
      state.stickBottom = false;
    }
    userScrollActive = true;
    var buttonIsVisible = updateScrollButton();
    if (wasUserScrollActive && state.stickBottom && buttonIsVisible) {
      state.stickBottom = false;
    }
    settleUserScrollSoon();
  }

  content.addEventListener('pointerdown', function (event) {
    if (event.isPrimary === false || (event.button != null && event.button !== 0)) return;
    resumeBottomWhenSettled = false;
    pointerId = event.pointerId;
    pointerStartY = event.clientY;
  }, { passive: true });

  content.addEventListener('pointermove', function (event) {
    if (pointerId === null || event.pointerId !== pointerId) return;
    if (Math.abs(event.clientY - pointerStartY) < 4) return;
    interruptBottomFollow();
  }, { passive: true });

  function finishPointer(event) {
    if (pointerId === null || event.pointerId !== pointerId) return;
    pointerId = null;
    if (userScrollActive) settleUserScrollSoon();
  }
  content.addEventListener('pointerup', finishPointer, { passive: true });
  content.addEventListener('pointercancel', finishPointer, { passive: true });
  content.addEventListener('wheel', function (event) {
    if (event.deltaX || event.deltaY) interruptBottomFollow();
  }, { passive: true });

  content.addEventListener('scroll', function () {
    if (!state.appState.session) {
      rememberActiveListScroll();
      maybeLoadNextListPage();
      return;
    }
    if (state.appState.session === '__new__') {
      btn.classList.remove('visible');
      state.stickBottom = true;
      return;
    }
    var buttonWasVisible = btn.classList.contains('visible');
    var buttonIsVisible = updateScrollButton();
    if (userScrollActive) {
      if (buttonIsVisible) resumeBottomWhenSettled = false;
      else if (buttonWasVisible) resumeBottomWhenSettled = true;
      settleUserScrollSoon();
    }

    if (_scrollingToTop) { settleSoon(120); return; }

    // Load older messages when scrolling near top
    maybeLoadOlderAndPrepend();
  });

  function settleSoon(ms) {
    clearTimeout(_scrollToTopTimer);
    _scrollToTopTimer = setTimeout(function () {
      _scrollingToTop = false;
      maybeLoadOlderAndPrepend();
    }, ms);
  }

  // Tap top bar to scroll to top (skip Setup/Logout links)
  document.querySelector('.top-bar').addEventListener('click', function (e) {
    if (e.target.closest('.top-action')) return;
    if (!state.appState.session) return;
    state.stickBottom = false;
    _scrollingToTop = true;
    settleSoon(400);
    content.scrollTo({ top: 0, behavior: 'smooth' });
  });
})();

var _scrollingToTop = false, _scrollToTopTimer = null, _pinRo = null, _pinRoTimer = null;

var _hasScrollAnchoring = window.CSS && CSS.supports && CSS.supports('overflow-anchor', 'auto');

async function maybeLoadOlderAndPrepend() {
  var content = document.getElementById('content');
  if (!content
    || content.scrollTop >= 1200
    || !state.wsHasMore
    || state.wsLoadingOlder) {
    return false;
  }
  await loadOlderAndPrepend();
  return true;
}

async function loadOlderAndPrepend() {
  if (!state.appState.session || state.appState.session === '__new__') return;
  var content = document.getElementById('content');
  var container = content.querySelector('.messages:not(.skeleton-messages)');
  if (!container) return;

  if (state.wsLoadingOlder) return;
  var msgs = await loadOlderMessages(state.activeThreadId || state.appState.session);

  var viewportTop = content.getBoundingClientRect().top;
  var candidates = Array.from(container.querySelectorAll(
    '[data-tool-id], [data-message-id], [data-anchor], [data-native-id]'
  )).map(function (node) {
    var rect = node.getBoundingClientRect();
    return { node: node, top: rect.top, bottom: rect.bottom, height: rect.height };
  }).filter(function (item) { return item.height > 0 && item.bottom > viewportTop; });
  var loader = container.querySelector(':scope > .loading-older');
  if (loader && !state.wsHasMore) loader.classList.add('exhausted'); // no more history: reclaim its space
  if (!msgs || !msgs.length) return;

  // Prepend after the loader so it stays the first child. Pagination updates
  // message state without reconciling the existing DOM, keeping this atomic.
  var html = renderMessages(msgs, state.appState.runtime);
  if (loader) loader.insertAdjacentHTML('afterend', html);
  else container.insertAdjacentHTML('afterbegin', html);
  if (window.markTurnAdjacency) markTurnAdjacency(container); // reconnect the pagination seam
  loadImages(container);
  clampOverflow(container);
  if (window.renderMermaidBlocks) renderMermaidBlocks(container);
  if (window.renderKatexBlocks) renderKatexBlocks(container);

  // Cross-page grouping can hide the old group head or shrink its parent row.
  var saved = candidates.find(function (item) {
    return item.node.isConnected && item.node.getBoundingClientRect().height > 0;
  });
  var anchor = saved && saved.node;
  if (anchor) content.scrollTop += layoutPixels(anchor.getBoundingClientRect().top - saved.top);

  if (_pinRo) { _pinRo.disconnect(); _pinRo = null; }
  clearTimeout(_pinRoTimer);
  if (anchor && window.ResizeObserver && !_hasScrollAnchoring) {
    var pinTop = anchor.getBoundingClientRect().top;
    var lastSet = content.scrollTop;
    _pinRo = new ResizeObserver(function () {
      if (Math.abs(content.scrollTop - lastSet) > 2) { _pinRo.disconnect(); _pinRo = null; return; }
      var delta = anchor.getBoundingClientRect().top - pinTop;
      if (delta) {
        content.scrollTop += layoutPixels(delta);
        lastSet = content.scrollTop;
        pinTop = anchor.getBoundingClientRect().top;
      }
    });
    _pinRo.observe(container);
    _pinRoTimer = setTimeout(function () { if (_pinRo) { _pinRo.disconnect(); _pinRo = null; } }, 800);
  }
}

// The inline shell may already show home; other lists replace this with their own long-press.
attachLongPress(document.getElementById('content'), 'device', openDeviceDeleteModal);

// Auto-connect + restore last session
(function () {
  if (!state.KEY) return; // auth guard in index.html handles redirect
  // Names come from /devices (direct-transport.js devices()); until it answers, the ones last known here.
  Object.assign(state.deviceDisplayNameMap, knownDeviceNames());
  window.__deviceDisplayNames = state.deviceDisplayNameMap;
  // Inline shell already painted + replayed navigation — skip to avoid clearing its state.
  if (window.__inlineRendered) return;

  if (window.__preload?.devices) {
    Promise.resolve(window.__preload.devices).then(function (data) {
      if (!data) return;
      rememberDevices(data);
      if (state.appState.device) updateBreadcrumb();
    });
  }

  // Route immediately so skeleton shows without waiting for any network call
  var nav = sessionStorage.getItem('baton-nav');
  var hash = location.hash.replace(/^#\/?/, '');
  if (hash) {
    if (!EMBED) history.replaceState(null, '', location.pathname + location.search);
    var seg = hash.split('/').map(decodeURIComponent);
    var hashProjectName = seg[1] ? seg[1].split('-').pop() || seg[1] : '';
    if (seg.length >= 3 && seg[2] && seg[2] !== '__new__') {
      state.appState = { device: seg[0], project: { hash: seg[1], name: hashProjectName }, session: null, sessionPreview: '' };
      var embed = new URLSearchParams(location.search);
      var embedRoot = embed.get('root') || '', embedTitle = embed.get('title') || '';
      loadMessages(seg[2], '', EMBED ? { rootSessionId: embedRoot, rootSessionPreview: embedTitle, canSend: embed.get('ro') !== '1' } : {
        restoreGitStatus: shouldRestoreGitStatus({
          device: seg[0],
          project: { hash: seg[1] },
          session: seg[2],
        }),
      });
    } else if (seg.length >= 2 && seg[1]) { loadSessions(seg[0], seg[1], hashProjectName); }
    else if (seg.length >= 1 && seg[0]) { loadProjects(seg[0]); }
    else { loadDevices(); }
  } else if (nav) {
    try {
      var s = JSON.parse(nav);
      if (s.session && s.session !== '__new__') {
        state.appState = { device: s.device, project: s.project, session: null, sessionPreview: '' };
        loadMessages(s.session, s.sessionPreview, {
          restoreGitStatus: shouldRestoreGitStatus({
            device: s.device,
            project: s.project,
            session: s.session,
          }),
        });
      } else if (s.project) {
        loadSessions(s.device, s.project.hash, s.project.name);
      } else if (s.device) {
        loadProjects(s.device);
      } else {
        loadDevices();
      }
    } catch(e) { loadDevices(); }
  } else {
    loadDevices();
  }
  if (EMBED) return; // tool views saved in sessionStorage are the parent page's
  if (!state.appState.session && shouldRestoreGitStatus(state.appState)) {
    openGitStatusPage({ restoring: true });
  }
  var terminalFolder = savedTerminalFolder(state.appState);
  if (terminalFolder) openProjectTerminal({ device: state.appState.device, projectHash: terminalFolder.hash, projectName: terminalFolder.name });
})();

// In a native shell (WKWebView/WebView2/ArkWeb) target=_blank can't open a tab,
// so external links would navigate the webview itself. Intercept and hand off to
// the system browser (plugin-opener, scoped to http/https in capabilities, or the
// HarmonyOS bridge). Real browsers keep target=_blank and open a tab natively.
// The agent panel has no Tauri globals: a native parent (baton-embed-max `native`) opens its links.
document.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a.ext-link');
  if (!a || !a.href) return;
  if (EMBED ? !_embedNative : !previewNativeAvailable()) return;
  e.preventDefault();
  if (EMBED) parent.postMessage({ type: 'baton-embed-open', href: a.href }, '/');
  else openNativeLink(a.href);
});
function openNativeLink(href) {
  if (state.appState.device && parsePreviewTarget(href)) {
    void import('./preview.js').then(module => module.openPreviewLink(href, state.appState.device))
      .catch(error => showStats(`Preview unavailable: ${error.message}`));
    return;
  }
  openExternalLink(href).catch(function () {});
}

// Function bridges for inline HTML handlers + legacy IIFE consumers.
// All shared state lives in state.js, not on window.
Object.assign(window, {
  displayDeviceName,
  osName, timeAgo, formatSize, esc, statusLabel,
  showStats, navHref, updateBreadcrumb, toggleBreadcrumbExpand,
  openSessionRename, applySessionTitle,
  openPreviewPortPrompt,
  showInputBar, saveNav, navigateUp, openActiveSession, openSession, openNotificationSession, shortModel,
  loadDevices, loadProjects, loadSessions,
  refreshForegroundView,
  createNewProject, closeNewProjectModal, submitNewProject, newProjectEnter,
  browseNewProjectPath, newProjectParentDirectory, onNewProjectPathInput,
  exitSelectMode, toggleSelected, openDeleteModal, closeDeleteModal, submitDelete,
  startNewSession, onNewAsAgentToggle, toggleNewSessionRuntime, openRuntimePicker, closeRuntimePicker, pickNewSessionRuntime, loadMessages, toggleActiveSessions,
  refreshSessionThreads, applyThreadInputState, openAgentThreadsModal, closeAgentThreadsModal, switchAgentThread, openLinkedSession, runtimeIcon,
  embedBack, embedToggleMax, openNativeLink,
  watchLinkedChildren, setLinkedChildState, setLinkedChildActivity, linkedChildState: linkedChildText,
  agentCallSession, agentActivityHtml, watchAgentCall, agentThreadTitle,
  openGitStatusPage,
  openProjectTerminalPage,
  openHomeFilesPage,
  openHomeTerminalPage,
  scrollToBottom, positionScrollBtn, loadOlderAndPrepend,
  maybeLoadOlderAndPrepend,
});

if (window.__APEEK_TEST__) {
  window.__listTest = {
    get: function (key) { return _listPages.peek(key); },
    loadNext: loadNextListPage,
    invalidate: invalidatePagedList,
    activeKey: function () { return _activeListKey; },
    pageSize: LIST_PAGE_SIZE,
    select: enterSelectMode,
    refreshForeground: refreshForegroundView,
    agentStatus: agentThreadStatus,
  };
}
