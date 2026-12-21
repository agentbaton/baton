import { EMBED, state } from './state.js';
import { previewNativeAvailable } from './native-shell.js';
import { nativeTabsPlatform } from './macos-tabs.js';
import { layoutPixels } from './page-zoom.js';
import { t } from './i18n/index.js';
import '../css/side-panel.css';

// Large windows dock the full-screen tool pages to the right of a device's pages
// instead of covering them: wide pointer screens, and touch windows that are not
// phone-sized (iPhone landscape and the Duo outer display stay full screen).
const PANELS = {
  projectTerminalPage: () => window.closeProjectTerminal?.(),
  gitStatusPage: () => window.deactivateGitStatus?.(),
  projectFilesPage: () => window.deactivateProjectFiles?.(),
  internalBrowserPage: el => el.querySelector('[data-browser-action="close"]')?.click(),
  fileOverlay: () => window.closeFileViewer?.({ refresh: false }),
  linkedSessionPage: () => closeLinkedPanel(),
};
const ENTRY_PANELS = [
  ['.project-terminal-entry', 'projectTerminalPage'],
  ['.git-status-entry', 'gitStatusPage'],
  ['.project-files-entry[data-files-entry]', 'projectFilesPage'],
];
const RATIO_KEY = 'baton-side-panel-ratio';
const LAST_TOOL_KEY = 'baton-side-panel-tool:';
const OPENERS = { projectFilesPage: 'openProjectFiles', projectTerminalPage: 'openProjectTerminalPage', gitStatusPage: 'openGitStatusPage' };
let auto = null;
let autoHeld = false;
const wide = window.matchMedia('(min-width: 768px) and (hover: hover) and (pointer: fine)');
const touch = window.matchMedia('(pointer: coarse) and (min-width: 620px)');
// Touch windows also need 500px of height without the keyboard (native-mobile.js), so typing never undocks.
const large = () => wide.matches || (touch.matches && (window.__batonBaseHeight?.() ?? innerHeight) >= 500);
// Below 800px: smaller minimums and an even split (Duo inner portrait, small iPad windows).
const limits = width => width < 800 ? { panel: 300, chat: 320 } : { panel: 320, chat: 380 };
const MAX_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
const RESTORE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>';

let visible = new Set();
let maximized = false;
let active = false;
// Device of the page the docked tool was opened on.
let owner = null;
const handle = document.createElement('div');
handle.className = 'side-dock-handle';
handle.setAttribute('role', 'separator');
handle.setAttribute('aria-orientation', 'vertical');

let lastPanel = null;

function isVisible(el) {
  if (!el || el.hidden) return false;
  return el.id === 'fileOverlay' ? el.style.display === 'flex' : true;
}

// Book pose (vertical fold, from main.mm): [x, width] in CSS px.
function foldX() {
  const root = document.documentElement;
  if (root.dataset.fold !== 'book') return null;
  const style = getComputedStyle(root);
  return ['--fold-x', '--fold-w'].map(name => layoutPixels(parseFloat(style.getPropertyValue(name)) || 0));
}

function panelWidth() {
  const width = layoutPixels(window.innerWidth);
  const fold = foldX();
  if (fold) return Math.round(width - fold[0] - fold[1]);
  const { panel, chat } = limits(width);
  const ratio = Number(localStorage.getItem(RATIO_KEY));
  const preferred = ratio > 0 && ratio < 1 ? ratio * width
    : width < 800 ? width / 2 : Math.min(720, Math.max(400, width * 0.4));
  return Math.round(Math.max(panel, Math.min(preferred, width - chat)));
}

function canDock() {
  return !EMBED && large() && !!state.appState.device;
}

// Another agent of the page's Session (`root`): index.html in embed mode, in an iframe.
function openLinkedPanel(root, url) {
  let page = document.getElementById('linkedSessionPage');
  if (!page) {
    page = document.createElement('section');
    page.id = 'linkedSessionPage';
    page.setAttribute('aria-label', t('sidePanel.agentSession'));
  }
  page.dataset.root = root;
  // A new frame each time: changing only the hash would not reload it, and a navigation would add history entries.
  const frame = document.createElement('iframe');
  frame.title = t('sidePanel.agentSession');
  frame.allow = 'clipboard-read; clipboard-write; fullscreen; microphone';
  frame.src = url;
  // Each document in the frame (it replaces itself per step) learns the maximize state and the insets.
  frame.addEventListener('load', () => {
    delete frame.dataset.embed;
    postEmbed(active);
    if (panelSessions().includes(window.permissionPromptSession?.())) window.dismissChildPermissionPrompt?.(); // asked in the panel
    markPanelRow(panelSessions()[0]); // also after a step inside the panel
  });
  page.querySelector('iframe')?.remove();
  page.prepend(frame);
  if (!page.isConnected) document.body.appendChild(page);
  markPanelRow(decodeURIComponent(url.split('#')[1]?.split('/')[2] || ''));
}

// The Session in the agent panel (side-panel.js openLinkedPanel: index.html?embed=1[&root=…]#device/project/session).
export function panelSessions() {
  try {
    const loc = document.querySelector('#linkedSessionPage > iframe')?.contentWindow?.location;
    return loc ? [decodeURIComponent(loc.hash.split('/')[2] || ''), new URLSearchParams(loc.search).get('root')].filter(Boolean) : [];
  } catch { return []; }
}
window.panelSessions = panelSessions;

// Closes the panel unless it belongs to `keep`; the page asks again for the prompts the panel was showing.
function closeLinkedPanel(keep) {
  const page = document.getElementById('linkedSessionPage');
  if (page && (!keep || page.dataset.root !== keep)) { page.remove(); window.reannounceChildren?.(); markPanelRow(); }
}

// The Agents list marks the Session the panel shows (rows keep their focus).
function markPanelRow(sessionId) {
  const page = document.getElementById('linkedSessionPage'); if (page) page.dataset.session = sessionId || '';
  document.querySelectorAll('.agent-thread-row').forEach(row => {
    row.classList.toggle('selected', row.dataset.sessionId === sessionId || row.dataset.sessionId === state.activeThreadId);
  });
}

window.addEventListener('message', event => {
  const frame = document.querySelector('#linkedSessionPage > iframe');
  if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return;
  if (event.data?.type === 'baton-embed-close') closeLinkedPanel();
  else if (event.data?.type === 'baton-embed-maximize' && active) {
    maximized = !maximized; sync();
    if (maximized) window.closeAgentThreadsModal?.(); // it would cover the panel now
  }
  else if (event.data?.type === 'baton-embed-open' && typeof event.data.href === 'string' && previewNativeAvailable()) window.openNativeLink?.(event.data.href);
});

// What the frame cannot learn itself: the maximize state, the native insets (main.mm sets them on the top document only)
// and whether the shell is native (Tauri injects its globals into the top document only).
function postEmbed(dock) {
  const frame = document.querySelector('#linkedSessionPage > iframe');
  if (!frame) return;
  const style = document.documentElement.style;
  const insets = ['--sat', '--sab', '--sal', '--sar'].map(name => dock && !maximized && name === '--sal' ? '0px' : style.getPropertyValue(name));
  const native = previewNativeAvailable(), tabs = nativeTabsPlatform(window);
  const value = [dock ? maximized : null, native, tabs, ...insets].join();
  if (frame.dataset.embed === value) return;
  frame.dataset.embed = value;
  frame.contentWindow?.postMessage({ type: 'baton-embed-max', maximized: dock ? maximized : null, insets, native, tabs }, location.origin);
}

function ensureToggle(el) {
  const header = el.id === 'fileOverlay' ? el.querySelector('.file-modal-header')
    : el.id === 'internalBrowserPage' ? el.querySelector('.browser-window-actions')
      : el.querySelector('.path-breadcrumb');
  if (!header) return;
  let button = header.querySelector(':scope > .side-dock-toggle');
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    // Same button classes as its neighbours, so hover feedback matches them.
    button.className = 'workspace-switch side-dock-toggle'
      + (el.id === 'internalBrowserPage' ? ' browser-button' : '');
    button.addEventListener('click', () => { maximized = !maximized; sync(); });
    const close = header.querySelector('[data-browser-action="close"]');
    header.insertBefore(button, close || null);
  }
  const label = maximized ? t('sidePanel.restore') : t('sidePanel.expand');
  if (button.title !== label) {
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = maximized ? RESTORE_ICON : MAX_ICON;
  }
}

// Book pose fills the half right of the fold with the device's last-used tool. `auto` is a tool
// opened that way and not touched since: it closes when the fold ends; a touch makes it a normal tool.
function bookPose(now) {
  const device = state.appState.device;
  for (const el of now) {
    if (OPENERS[el.id] && !visible.has(el) && el.id !== auto) localStorage.setItem(LAST_TOOL_KEY + device, el.id);
  }
  const autoEl = auto && document.getElementById(auto);
  if (autoEl && visible.has(autoEl) && !now.has(autoEl)) {
    // Closed by the user (or by leaving the Session): not reopened during this fold.
    if (state.appState.session) autoHeld = true;
    auto = null;
  }
  if (!foldX()) {
    autoHeld = false;
    if (auto) {
      if (autoEl && now.delete(autoEl)) PANELS[auto](autoEl);
      auto = null;
    }
    return;
  }
  if (now.size || auto || autoHeld || !canDock() || !state.appState.project || !state.appState.session
    || state.appState.session === '__new__') return;
  auto = localStorage.getItem(LAST_TOOL_KEY + device) || 'projectFilesPage';
  window[OPENERS[auto]]?.();
}

// The chat column changes width: keep the text line at the bottom of the chat where it was
// (WebKit has no scroll anchoring), so rewrapped content moves up, as when following the bottom.
// Found by walking the text, not by hit-testing: a tool page still covers the chat when it opens.
function charRect(node, offset) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  return range.getClientRects()[0] || null;
}
function bottomAnchor(content, bottom) {
  // Backwards from the end: the bottom line is usually among the last text nodes.
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let last = content;
  while (last.lastChild) last = last.lastChild;
  walker.currentNode = last;
  const range = document.createRange();
  for (let node = last.nodeType === Node.TEXT_NODE ? last : walker.previousNode(); node; node = walker.previousNode()) {
    if (!node.textContent.trim()) continue;
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (!box.height || box.top >= bottom) continue;
    // A collapsed message clips its text: its box is what shows.
    const clamp = node.parentElement.closest('.clamped');
    if (clamp) return { rect: () => clamp.getBoundingClientRect() };
    // Last character whose line ends above the bottom edge (lines grow downward with the offset).
    let lo = 0, hi = node.textContent.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const r = charRect(node, mid);
      if (r && r.bottom > bottom) hi = mid - 1; else lo = mid;
    }
    return { rect: () => node.isConnected ? charRect(node, lo) : null };
  }
  return null;
}
let anchorRestore = 0;
function keepChatPlace(change) {
  const content = document.getElementById('content');
  const bottom = content && state.appState.session && state.appState.session !== '__new__' && content.getBoundingClientRect().bottom;
  const anchor = bottom && bottomAnchor(content, bottom);
  const before = anchor?.rect();
  if (!before) { change(); return; }
  // The browser's own scroll anchoring would move the view a second time.
  content.style.overflowAnchor = 'none';
  cancelAnimationFrame(anchorRestore);
  anchorRestore = requestAnimationFrame(() => { anchorRestore = requestAnimationFrame(() => { content.style.overflowAnchor = ''; }); });
  change();
  const after = anchor.rect();
  const shift = after && after.bottom - before.bottom - (content.getBoundingClientRect().bottom - bottom);
  if (Math.abs(shift) >= 1) content.scrollTop += layoutPixels(shift);
}

let chatWidth = '';
function sync() {
  const now = new Set(Object.keys(PANELS).map(id => document.getElementById(id)).filter(isVisible));
  bookPose(now);
  const dock = canDock() && now.size > 0;
  if (dock) {
    const browser = document.getElementById('internalBrowserPage');
    // One tool at a time; a file viewer may stack on the tool that opened it,
    // but not on the browser, whose native view would cover it.
    const opened = [...now].filter(el => !visible.has(el) && (el.id !== 'fileOverlay' || now.has(browser)));
    if (opened.length || !active) {
      owner = { device: state.appState.device };
    }
    if (opened.length) {
      for (const el of now) {
        if (!opened.includes(el)) { now.delete(el); PANELS[el.id](el); }
      }
    }
    now.forEach(el => { if (el.id !== 'linkedSessionPage') ensureToggle(el); });
  }
  if (!canDock()) maximized = false;
  postEmbed(dock);
  visible = now;
  if (dock) {
    // Stack the handle just above the front panel, below anything opened over it.
    const top = front();
    if (top.nextSibling !== handle) top.after(handle);
    handle.style.zIndex = getComputedStyle(top).zIndex;
  } else handle.remove();
  const toggled = dock !== active;
  if (toggled) {
    active = dock;
    queueMicrotask(() => window.dispatchEvent(new Event('resize')));
  }
  const fold = dock && !!foldX();
  const width = dock ? panelWidth() : 0;
  const apply = () => {
    document.body.classList.toggle('side-dock', dock);
    document.body.classList.toggle('side-dock-max', dock && maximized);
    document.body.classList.toggle('side-dock-fold', fold);
    if (dock) document.documentElement.style.setProperty('--side-w', width + 'px');
  };
  const nextWidth = [dock, dock && maximized, fold, width].join();
  if (nextWidth === chatWidth) apply();
  else {
    const previous = chatWidth;
    chatWidth = nextWidth;
    keepChatPlace(apply);
    // Open centered dialogs (modal-viewport.js) follow a maximize or width change too.
    if (!toggled && previous) queueMicrotask(() => window.dispatchEvent(new Event('resize')));
  }
  // CSS marks the matching header button; #top-right is re-rendered too often to hold a class.
  const tool = dock && [...now].find(el => el.id !== 'fileOverlay');
  if (tool) document.body.dataset.sidePanel = tool.id;
  else delete document.body.dataset.sidePanel;
}

function front() {
  const list = [...visible];
  return list.find(el => el.id === 'fileOverlay') || list[list.length - 1];
}

handle.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  event.preventDefault();
  handle.setPointerCapture(event.pointerId);
  document.body.classList.add('side-dock-resizing');
  const move = e => {
    const pageWidth = layoutPixels(window.innerWidth);
    const { panel, chat } = limits(pageWidth);
    const width = Math.max(panel, Math.min(layoutPixels(window.innerWidth - e.clientX), pageWidth - chat));
    keepChatPlace(() => document.documentElement.style.setProperty('--side-w', Math.round(width) + 'px'));
  };
  const end = e => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    document.body.classList.remove('side-dock-resizing');
    const width = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--side-w'));
    if (width) localStorage.setItem(RATIO_KEY, String(width / layoutPixels(window.innerWidth)));
    sync();  // dispatches resize for the new width
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
});

// Clicking the header button of a docked tool brings it forward, then closes it.
document.addEventListener('click', event => {
  if (!active) return;
  const entry = ENTRY_PANELS.find(([selector]) => event.target.closest?.(selector));
  const panel = entry && [...visible].find(el => el.id === entry[1]);
  if (!panel) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const current = front();
  PANELS[current.id](current);
}, true);

const observed = new WeakSet();
const attributes = new MutationObserver(sync);
function watchPanels() {
  for (const id of Object.keys(PANELS)) {
    const el = document.getElementById(id);
    if (el && !observed.has(el)) {
      observed.add(el);
      attributes.observe(el, { attributes: true, attributeFilter: ['hidden', 'style'] });
    }
  }
  sync();
}
new MutationObserver(watchPanels).observe(document.body, { childList: true, attributes: true, attributeFilter: ['class'] });
new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['data-fold'] });
new MutationObserver(() => postEmbed(active)).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
wide.addEventListener('change', sync);
touch.addEventListener('change', sync);
window.addEventListener('resize', () => { if (active || touch.matches) sync(); });
watchPanels();

// Docked tools own Esc only when the key comes from inside them. Clicking a
// non-focusable or re-rendered spot leaves focus on body, so fall back to the
// panel last used (clicked, focused or dropped on; not the element, which may have been replaced).
function noteInteraction(event) {
  // The image viewer and dialogs are layers above both: closing them hands the keys back to where they were.
  if (event.target.closest?.('#imgOverlay, .modal-overlay, .mermaid-fs-overlay')) return null;
  return lastPanel = [...visible].find(el => el.contains(event.target)) || null;
}
document.addEventListener('pointerdown', event => {
  const panel = noteInteraction(event);
  if (panel && panel.id === auto) auto = null;
}, true);
document.addEventListener('focusin', noteInteraction, true);
document.addEventListener('drop', noteInteraction, true);
function keyInPanel(event) {
  if (event.target === document.body) return visible.has(lastPanel);
  return [...visible].some(el => el.contains(event.target));
}
// Navigation within the device keeps the docked tool open.
window.sideDockKeeps = device => active && owner.device === device;
window.sideDockOutside = event => active && !keyInPanel(event);
// A dialog opened now from the chat (the side last used) covers the chat column only; one opened
// from inside a dialog takes its placement.
window.sideDockFromChat = () => {
  if (!active || maximized) return false;
  const host = document.activeElement?.closest?.('.modal-overlay');
  return host ? host.classList.contains('dock-chat') : !visible.has(lastPanel);
};
window.sideDockInside = event => active && keyInPanel(event);
window.sideDockPanel = selector => active && [...visible].some(el => el.matches(selector));
window.syncSidePanel = sync;
// app.js reaches the dock through these, so it does not load this module (and its listeners) by itself.
window.sideDockCanDock = canDock;
window.sideDockIcon = max => max ? RESTORE_ICON : MAX_ICON;
window.openLinkedPanel = openLinkedPanel;
window.closeLinkedPanel = closeLinkedPanel;
