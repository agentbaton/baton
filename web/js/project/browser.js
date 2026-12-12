import { EMBED, state } from '../state.js';
import {
  readProjectDataCache,
  writeProjectDataCache,
  deleteProjectDataCacheRecord,
} from '../cache/project-data-cache.js';
import { registerEdgeBackLayer } from '../edge-back.js';
import { fileIconHtml } from '../components/file-icon.js';
import { FOLDER_ICON_SVG } from '../components/icons.js';
import { FILE_MAX_BYTES, uploadAttachment } from '../components/attachment.js';
import { contentHash } from '../components/content-hash.js';
import { confirmDialog } from '../components/confirm-dialog.js';
import { progressRingHtml, setProgressRingPercent } from '../components/progress-ring.js';
import { transfer } from '../../../bridge/transfer-store.mjs';
import { t } from '../i18n/index.js';
import { requestProjectFiles } from './rpc.js';
import { openNewFolderDialog } from './new-folder.js';
import {
  canonicalFilesPath,
  filesBreadcrumbItems,
  joinFilesPath,
} from './paths.js';
import {
  closeProjectFilesPage,
  openProjectFilesPage,
  projectFilesContent,
  projectFilesPageElement,
  renderProjectFilesBreadcrumb,
  setProjectFilesLoading,
} from './page.js';

var currentPath = '';
var navigationVersion = 0;
var PROJECT_FILES_VIEW_KEY = 'baton-project-files-view';
var savedProjectFilesView = null;
var serializedProjectFilesView = '';
var directoryCache = new Map();
var pendingDirectories = new Map();
var preloads = { queue: new Map(), active: 0 };
var visibilityObserver = null;
// The project (or the device's home folder, `home: true`) the browser opened in;
// it stays when the page moves to another project.
var filesContext = null;
// Absolute project folders, from the Bridge's file listings.
var filesRoots = new Map();
// A directory fetched this recently (usually by a visible-row preload) opens without another request.
var FRESH_DIRECTORY_MS = 30000;
var edgeBack = registerEdgeBackLayer({
  navigateBack: closeProjectFiles,
  foregroundSelectors: ['#projectFilesPage'],
  guardZIndex: 902,
  foregroundZIndex: 900,
});

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function filesProject() {
  return filesContext || state.appState.project;
}

function rootKey(projectHash) {
  return JSON.stringify([state.SERVER, state.appState.device || '', projectHash]);
}

function filesRoot() {
  var hash = filesProject()?.hash || '';
  var saved = readProjectFilesView(true);
  return filesRoots.get(rootKey(hash)) || (saved?.projectHash === hash && saved.root) || '';
}

function pageKey() {
  return JSON.stringify([state.appState.project?.hash || null, state.appState.session || null]);
}

function projectName() {
  return filesProject()?.name || t('project.defaultName');
}

function directoryCacheKey(projectHash, path, device) {
  return JSON.stringify([
    state.SERVER,
    device ?? (state.appState.device || ''),
    projectHash,
    path,
  ]);
}

function cachedDirectory(projectHash, path) {
  return directoryCache.get(directoryCacheKey(projectHash, path)) || null;
}

function persistentDirectoryFields(projectHash, path) {
  return {
    server: state.SERVER,
    device: state.appState.device || '',
    projectHash: projectHash,
    type: 'files',
    path: path,
  };
}

function cacheDirectory(projectHash, path, entries, scrollTop, options) {
  options = options || {};
  var key = directoryCacheKey(projectHash, path);
  directoryCache.set(key, {
    entries: entries.slice(),
    scrollTop: Math.max(0, scrollTop || 0),
    fetchedAt: directoryCache.get(key)?.fetchedAt || 0,
    persisted: true,
  });
  if (options.persist !== false) {
    writeProjectDataCache(
      persistentDirectoryFields(projectHash, path),
      { entries: entries },
      { scrollTop: scrollTop },
    );
  }
}

function rememberDirectoryScroll() {
  if (!state.projectFilesOpen || !filesProject()) return;
  var cached = cachedDirectory(filesProject().hash, currentPath);
  if (!cached) return;
  cached.scrollTop = projectFilesContent().scrollTop;
}

// One record owns both the last location and whether to restore the open page.
function saveProjectFilesView(scrollTop = projectFilesContent().scrollTop) {
  savedProjectFilesView = {
    server: state.SERVER,
    device: state.appState.device,
    projectHash: filesProject()?.hash || '',
    name: filesProject()?.name || '',
    root: filesRoot(),
    home: !!filesContext?.home,
    page: pageKey(),
    path: currentPath,
    scrollTop: Math.max(0, scrollTop || 0),
    open: state.projectFilesOpen,
  };
  var serialized = JSON.stringify(savedProjectFilesView);
  if (serialized === serializedProjectFilesView || EMBED) return; // embed: sessionStorage is the parent page's
  serializedProjectFilesView = serialized;
  try {
    sessionStorage.setItem(PROJECT_FILES_VIEW_KEY, serialized);
  } catch (error) {}
}

function readProjectFilesView(anyProject) {
  var saved = savedProjectFilesView;
  if (!saved) {
    try {
      saved = JSON.parse(sessionStorage.getItem(PROJECT_FILES_VIEW_KEY) || 'null');
    } catch (error) {}
  }
  if (!saved
    || saved.server !== state.SERVER
    || saved.device !== state.appState.device
    || (!anyProject && saved.projectHash !== filesProject()?.hash)
    || typeof saved.path !== 'string'
    || !Number.isFinite(saved.scrollTop)
    || saved.scrollTop < 0) return null;
  return saved;
}

function restoreProjectFilesView() {
  var saved = readProjectFilesView(true);
  if (!saved?.open || saved.page !== pageKey() || state.appState.session === '__new__') return false;
  filesContext = { hash: saved.projectHash, name: saved.home ? '~' : saved.name || saved.projectHash, home: !!saved.home };
  openProjectFilesPath(saved.path || '');
  return true;
}

function rowHtml(entry) {
  var iconHtml = entry.type === 'directory'
    ? FOLDER_ICON_SVG
    : fileIconHtml(entry.name);
  return '<button class="project-file-row" type="button" data-name="'
    + escapeHtml(entry.name) + '" data-type="' + escapeHtml(entry.type) + '">'
    + '<span class="project-file-icon ' + escapeHtml(entry.type) + '">'
    + iconHtml + '</span>'
    + '<span class="project-file-name">' + escapeHtml(entry.name) + '</span>'
    + (entry.type === 'directory'
      ? '<span class="project-file-chevron" aria-hidden="true">›</span>'
      : '')
    + '</button>';
}

function renderEntries(entries) {
  var content = projectFilesContent();
  var scrollTop = content.scrollTop;
  shownEntries = entries;
  shownDirectory = directoryCacheKey(filesProject()?.hash || '', currentPath);
  var uploading = uploads.filter(shownUpload);
  if (!entries.length && !uploading.length) {
    stopVisiblePreloads();
    content.innerHTML = '<div class="empty">' + t('files.emptyFolder') + '</div>';
    return;
  }
  content.innerHTML = '<div class="project-file-list">'
    + uploading.map(uploadRowHtml).join('') + entries.map(rowHtml).join('') + '</div>';
  content.querySelectorAll('.project-upload-row').forEach(function (row, index) {
    var upload = uploading[index];
    updateUploadRow(upload, row);
    // Tapping cancels an upload (until the Bridge is saving it), or dismisses a failed one.
    row.addEventListener('click', function () {
      if (upload.saving && !upload.error) return;
      upload.controller.abort();
      removeUpload(upload);
    });
  });
  content.querySelectorAll('.project-file-row:not(.project-upload-row)').forEach(function (row) {
    row.addEventListener('click', function () {
      var nextPath = joinFilesPath(filesRoot(), currentPath, row.dataset.name || '');
      if (row.dataset.type === 'directory') {
        openProjectFilesPath(nextPath);
      } else if (window.openFile) {
        var siblings = shownEntries.filter(function (entry) { return entry.type !== 'directory'; })
          .map(function (entry) { return joinFilesPath(filesRoot(), currentPath, entry.name); });
        window.openFile(nextPath, row.dataset.name || nextPath, '', null,
          { projectHash: filesProject().hash, siblings: siblings });
      }
    });
  });
  observeVisibleDirectories(content);
  content.scrollTop = scrollTop;
}

// Uploads into a folder of the browser, shown above its entries while they run or after they fail.
var uploads = [];
var uploadSeq = 0;
// However many files are picked, three upload at once; the rest wait in their rows.
var uploadSlots = { free: 3, waiting: [] };
var shownEntries = [];
var shownDirectory = '';

function shownUpload(upload) {
  return state.projectFilesOpen && upload.device === (state.appState.device || '')
    && upload.projectHash === filesProject()?.hash && upload.view === currentPath;
}

function uploadRowHtml(upload) {
  return '<button class="project-file-row project-upload-row" type="button" data-upload="' + upload.id + '">'
    + '<span class="project-file-icon file">' + fileIconHtml(upload.name) + '</span>'
    + '<span class="project-file-name">' + escapeHtml(upload.label)
    + '<span class="project-upload-error"></span></span>'
    + '<span class="project-upload-progress">' + progressRingHtml() + '</span></button>';
}

function updateUploadRow(upload, row) {
  row = row || projectFilesContent().querySelector('.project-upload-row[data-upload="' + upload.id + '"]');
  if (!row) return;
  var progress = row.querySelector('.project-upload-progress');
  progress.hidden = !!upload.error;
  progress.classList.toggle('has-progress', upload.progress >= 0);
  if (upload.progress >= 0) setProgressRingPercent(progress, upload.progress);
  row.querySelector('.project-upload-error').textContent = upload.error;
  row.setAttribute('aria-label', upload.error ? t('files.uploadFailedLabel', { name: upload.label, error: upload.error })
    : t(upload.saving ? 'attachment.uploadingName' : 'files.uploadingCancelLabel', { name: upload.label }));
}

// Many uploads starting or ending together redraw the listing once.
var uploadsRender = false;
function renderUploads() {
  if (uploadsRender) return;
  uploadsRender = true;
  queueMicrotask(function () {
    uploadsRender = false;
    if (state.projectFilesOpen && shownDirectory === directoryCacheKey(filesProject()?.hash || '', currentPath)) {
      renderEntries(shownEntries);
    }
  });
}

// One listing request at a time however many uploads end; one more follows if any ended meanwhile.
var listingRefresh = { running: false, again: false };
function refreshAfterUpload() {
  if (listingRefresh.running) { listingRefresh.again = true; return; }
  listingRefresh.running = true;
  refreshProjectFiles().finally(function () {
    listingRefresh.running = false;
    if (listingRefresh.again) { listingRefresh.again = false; refreshAfterUpload(); }
  });
}

function removeUpload(upload) {
  var index = uploads.indexOf(upload);
  if (index < 0) return;
  uploads.splice(index, 1);
  renderUploads();
}

// As Finder: one question for every name that is taken.
function askConflict(names) {
  var title = names.length === 1
    ? t('files.conflictOne', { name: names[0] })
    : t('files.conflictMany', { count: names.length });
  return confirmDialog(title, [['stop', t('files.conflictStop')], ['keep', t('files.conflictKeepBoth')],
    ['replace', t('files.conflictReplace'), true]], 'stop',
    names.length > 1 ? names.join(', ') : '');
}

var UPLOAD_MAX_FILES = 100;

// `files` are `{ file, dir }`, `dir` relative to the folder shown ('' for its own files); `folders` are the
// dropped folders' paths, parents first. Names taken there are asked about once: a folder kept both becomes
// "name 2", one replaced is merged into, replacing the files it already has. `into` is a folder shown to drop them in.
async function uploadFiles(files, folders, into) {
  folders = folders || [];
  var projectHash = filesProject()?.hash;
  var device = state.appState.device || '';
  if (!projectHash) return;
  if (files.length > UPLOAD_MAX_FILES) {
    await confirmDialog(t('files.uploadLimit', { count: UPLOAD_MAX_FILES }), [[true, t('common.ok'), true]], true,
      t('files.uploadLimitDetail'));
    return;
  }
  var view = currentPath;
  var path = into ? joinFilesPath(filesRoot(), view, into) : view;
  // Case-insensitive, as the macOS and Windows disks are.
  var key = function (name) { return name.toLowerCase(); };
  var taken = new Set((cachedDirectory(projectHash, path)?.entries || []).map(function (entry) { return key(entry.name); }));
  var tops = files.filter(function (item) { return !item.dir; }).map(function (item) { return item.file.name; })
    .concat(folders.filter(function (folder) { return !folder.includes('/'); }));
  var clashes = new Set(tops.filter(function (name) { return taken.has(key(name)); }));
  var conflict = clashes.size ? await askConflict(Array.from(clashes)) : '';
  if (conflict === 'stop') return;
  var renamed = new Map();
  if (conflict === 'keep') {
    folders.filter(function (folder) { return clashes.has(folder); }).forEach(function (folder) {
      for (var n = 2; taken.has(key(folder + ' ' + n)); n++);
      taken.add(key(folder + ' ' + n));
      renamed.set(folder, folder + ' ' + n);
    });
  }
  var relative = function (dir) {
    var parts = dir.split('/');
    parts[0] = renamed.get(parts[0]) || parts[0];
    return parts.join('/');
  };
  var target = function (dir) {
    return dir ? dir.split('/').reduce(function (parent, part) { return joinFilesPath(filesRoot(), parent, part); }, path) : path;
  };
  for (var folder of folders) {
    var parts = relative(folder).split('/');
    var name = parts.pop();
    // An existing folder is merged into; another failure shows on the files that go in it.
    await requestProjectFiles('mkdir', { device: device, projectHash: projectHash, path: target(parts.join('/')), upload: { name: name } })
      .catch(function () {});
  }
  if (folders.length) directoryCache.delete(directoryCacheKey(projectHash, path, device));
  files.forEach(function (item) {
    var top = item.dir ? item.dir.split('/')[0] : item.file.name;
    var own = !clashes.has(top) ? '' : item.dir ? (conflict === 'replace' ? 'replace' : '') : conflict;
    uploadFile(item.file, device, projectHash, target(relative(item.dir)), own, view,
      (into ? into + '/' : '') + (item.dir ? relative(item.dir) + '/' : ''));
  });
}

// Reads what was dropped: files, and folders with everything in them (up to one file past the limit).
async function droppedItems(entries) {
  var files = [];
  var folders = [];
  async function walk(entry, dir) {
    if (files.length > UPLOAD_MAX_FILES) return;
    if (entry.isFile) {
      files.push({ file: await new Promise(function (resolve, reject) { entry.file(resolve, reject); }), dir: dir });
      return;
    }
    var path = dir ? dir + '/' + entry.name : entry.name;
    folders.push(path);
    var reader = entry.createReader();
    for (;;) {
      var batch = await new Promise(function (resolve, reject) { reader.readEntries(resolve, reject); });
      if (!batch.length) break;
      for (var child of batch) await walk(child, path);
    }
  }
  for (var entry of entries) await walk(entry, '');
  return { files: files, folders: folders };
}

// Files dropped on the browser go into the folder it shows; the chat's own drop handler never sees them.
var dropReady = false;
function acceptDrops() {
  if (dropReady) return;
  dropReady = true;
  var page = projectFilesPageElement();
  var isFileDrag = function (event) { return Array.from(event.dataTransfer?.types || []).includes('Files'); };
  var active = function (on) { page.classList.toggle('file-drop-active', on); if (!on) { hoverOn(null); opened = null; } };
  // As Finder's spring-loaded folders: resting 1 s on a folder row or a breadcrumb level opens it.
  // Only rows take drops, so only rows are highlighted; after a folder opens, the pointer must move before the next.
  var hover = null;
  var timer;
  var pointer = null;
  var opened = null;
  var hoverOn = function (el) {
    if (el === hover) return;
    hover?.classList.remove('file-drop-target');
    clearTimeout(timer);
    hover = el;
    if (!el) return;
    if (el.dataset.name) el.classList.add('file-drop-target');
    timer = setTimeout(function () {
      hoverOn(null);
      opened = pointer;
      openProjectFilesPath(el.dataset.value ?? joinFilesPath(filesRoot(), currentPath, el.dataset.name));
    }, 1000);
  };
  var folderRow = function (event) { return event.target.closest?.('.project-file-row[data-type="directory"]'); };
  page.addEventListener('dragover', function (event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    active(true);
    pointer = event.clientX + ',' + event.clientY;
    if (opened === pointer) return;
    opened = null;
    var crumb = event.target.closest?.('.path-breadcrumb-item');
    hoverOn(folderRow(event) || (crumb && crumb.dataset.value !== currentPath ? crumb : null));
  });
  page.addEventListener('dragleave', function (event) {
    if (!page.contains(event.relatedTarget)) active(false);
  });
  page.addEventListener('drop', function (event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    // Not moved since a folder opened: the drop goes into that folder, not the unhighlighted row under the pointer.
    var into = opened ? '' : folderRow(event)?.dataset.name || '';
    active(false);
    document.dispatchEvent(new Event('dragend'));
    // Entries must be taken while the drop event runs.
    var entries = Array.from(event.dataTransfer.items).map(function (item) { return item.webkitGetAsEntry(); }).filter(Boolean);
    droppedItems(entries).then(function (dropped) { return uploadFiles(dropped.files, dropped.folders, into); });
  });
}

// As Finder: the new folder appears in the folder shown, which stays open.
function newFolder() {
  var projectHash = filesProject()?.hash;
  if (!projectHash) return;
  var path = currentPath;
  var device = state.appState.device || '';
  openNewFolderDialog(async function (name) {
    var result = await requestProjectFiles('mkdir', { device: device, projectHash: projectHash, path: path, upload: { name: name } });
    directoryCache.delete(directoryCacheKey(projectHash, path, device));
    if (!state.projectFilesOpen || (state.appState.device || '') !== device
      || filesProject()?.hash !== projectHash || currentPath !== path) return;
    await refreshProjectFiles();
    var row = Array.from(projectFilesContent().querySelectorAll('.project-file-row[data-type="directory"]'))
      .find(function (item) { return item.dataset.name === result.name; });
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    row.classList.add('project-file-created');
    setTimeout(function () { row.classList.remove('project-file-created'); }, 1600);
  });
}

// The row shows in `view` (the folder the files were put in) as `prefix` + the file's name.
async function uploadFile(file, device, projectHash, path, conflict, view, prefix) {
  var upload = { id: ++uploadSeq, device: device, projectHash: projectHash, path: path, view: view, label: prefix + file.name,
    progress: -1, error: '', controller: new AbortController() };
  var signal = upload.controller.signal;
  uploads.push(upload);
  renderUploads();
  if (!uploadSlots.free) await new Promise(function (resolve) { uploadSlots.waiting.push(resolve); });
  else uploadSlots.free--;
  try {
    if (signal.aborted) return;
    if (file.size > FILE_MAX_BYTES) throw new Error(t('attachment.tooLarge'));
    var hash = await contentHash(file, signal);
    var prepared = await transfer.prepareUpload({
      name: file.name, size: file.size, contentType: file.type || 'application/octet-stream', contentHash: hash,
    });
    if (signal.aborted) return;
    // The same content is already stored: nothing to upload.
    if (!prepared.exists) {
      await uploadAttachment(file, prepared, function (progress) {
        upload.progress = progress;
        updateUploadRow(upload);
      }, signal);
    }
    upload.progress = 100;
    upload.saving = true;
    updateUploadRow(upload);
    // A name taken since the listing was read fails with "already exists".
    await requestProjectFiles('upload', {
      device: device, projectHash: projectHash, path: path, upload: { name: file.name, key: prepared.key, conflict: conflict },
    });
    removeUpload(upload);
    directoryCache.delete(directoryCacheKey(projectHash, path, device));
    directoryCache.delete(directoryCacheKey(projectHash, view, device));
    if (shownUpload(upload) || shownUpload({ ...upload, view: path })) refreshAfterUpload();
  } catch (error) {
    if (signal.aborted || !uploads.includes(upload)) return;
    upload.error = error.message || t('attachment.uploadFailed');
    renderUploads();
  } finally {
    var next = uploadSlots.waiting.shift();
    if (next) next(); else uploadSlots.free++;
  }
}

// Concurrent callers share one request; the result lands in the memory cache only.
function fetchDirectory(projectHash, path, onPage) {
  var key = directoryCacheKey(projectHash, path);
  if (pendingDirectories.has(key)) return pendingDirectories.get(key);
  var promise = (async function () {
    await window.loadViewerLibs();
    var entries = [];
    var cursor = '';
    do {
      var response = await requestProjectFiles('list', {
        projectHash: projectHash,
        path: path,
        cursor: cursor,
      });
      if (response.root) filesRoots.set(rootKey(projectHash), response.root);
      entries = entries.concat(response.entries || []);
      cursor = response.nextCursor || '';
      onPage?.(entries);
    } while (cursor);
    directoryCache.set(key, {
      entries: entries.slice(),
      scrollTop: directoryCache.get(key)?.scrollTop || 0,
      fetchedAt: Date.now(),
      persisted: false,
    });
    return entries;
  })().finally(function () {
    pendingDirectories.delete(key);
  });
  pendingDirectories.set(key, promise);
  return promise;
}

function stopVisiblePreloads() {
  visibilityObserver?.disconnect();
  visibilityObserver = null;
  preloads.queue.clear();
}

function runPreloads() {
  while (preloads.active < 4 && preloads.queue.size) {
    var [key, path] = preloads.queue.entries().next().value;
    preloads.queue.delete(key);
    if (directoryCache.has(key) || pendingDirectories.has(key)) continue;
    preloads.active++;
    fetchDirectory(filesProject()?.hash || '', path).catch(function () {}).finally(function () {
      preloads.active--;
      runPreloads();
    });
  }
}

function observeVisibleDirectories(content) {
  stopVisiblePreloads();
  if (!window.IntersectionObserver) return;
  var projectHash = filesProject()?.hash || '';
  var directory = currentPath;
  var observer = new window.IntersectionObserver(function (entries) {
    if (visibilityObserver !== observer) return;
    for (var entry of entries) {
      var path = joinFilesPath(filesRoot(), directory, entry.target.dataset.name || '');
      var key = directoryCacheKey(projectHash, path);
      if (!entry.isIntersecting) preloads.queue.delete(key);
      else if (!directoryCache.has(key) && !pendingDirectories.has(key)) preloads.queue.set(key, path);
    }
    runPreloads();
  }, { root: content });
  visibilityObserver = observer;
  content.querySelectorAll('.project-file-row[data-type="directory"]').forEach(function (row) {
    observer.observe(row);
  });
}

async function loadDirectory(version, options) {
  options = options || {};
  var projectHash = filesProject()?.hash || '';
  var path = options.path == null ? currentPath : options.path;
  var current = function () {
    return state.projectFilesOpen && version === navigationVersion;
  };
  var rendered = null;
  var entries = await fetchDirectory(projectHash, path, options.deferRender ? null : function (page) {
    if (!current()) return;
    rendered = page;
    renderEntries(page);
  });
  if (!current()) return;
  if (rendered !== entries) renderEntries(entries);
  cacheDirectory(projectHash, path, entries, projectFilesContent().scrollTop);
  return entries;
}

function renderHeader() {
  openProjectFilesPage({
    onBack: closeProjectFiles,
    onNavigate: openProjectFilesPath,
    onUpload: function (files) {
      uploadFiles(files.map(function (file) { return { file: file, dir: '' }; }));
    },
    onNewFolder: newFolder,
  });
  renderProjectFilesBreadcrumb(filesBreadcrumbItems(projectName(), filesRoot(), currentPath));
}

export async function openProjectFilesPath(path) {
  if (!filesProject()) return;
  rememberDirectoryScroll();
  currentPath = canonicalFilesPath(filesRoot(), path);
  stopVisiblePreloads();
  var projectHash = filesProject().hash;
  var cached = cachedDirectory(projectHash, currentPath);
  var recent = readProjectFilesView();
  var scrollTop = cached?.scrollTop
    ?? (recent?.path === currentPath ? recent.scrollTop : 0);
  state.projectFilesOpen = true;
  saveProjectFilesView(scrollTop);
  edgeBack.activate();
  acceptDrops();
  navigationVersion++;
  var version = navigationVersion;
  var knownRoot = filesRoot();
  renderHeader();
  var content = projectFilesContent();
  if (cached && Date.now() - cached.fetchedAt < FRESH_DIRECTORY_MS) {
    setProjectFilesLoading(false);
    renderEntries(cached.entries);
    content.scrollTop = cached.scrollTop;
    if (!cached.persisted) cacheDirectory(projectHash, currentPath, cached.entries, cached.scrollTop);
    return;
  }
  setProjectFilesLoading(true);
  if (cached) {
    renderEntries(cached.entries);
    content.scrollTop = cached.scrollTop;
  } else {
    content.innerHTML = '';
    content.scrollTop = 0;
  }
  var viewerPromise = window.loadViewerLibs();
  if (!cached) {
    var persisted = await readProjectDataCache(
      persistentDirectoryFields(projectHash, currentPath),
    );
    if (!state.projectFilesOpen || version !== navigationVersion) return;
    if (persisted?.data?.entries) {
      cached = {
        entries: persisted.data.entries,
        scrollTop: recent?.path === currentPath ? scrollTop : persisted.scrollTop || 0,
      };
      scrollTop = cached.scrollTop;
      cacheDirectory(
        projectHash,
        currentPath,
        cached.entries,
        cached.scrollTop,
        { persist: false },
      );
      renderEntries(cached.entries);
      content.scrollTop = cached.scrollTop;
    }
  }
  await viewerPromise;
  if (!state.projectFilesOpen || version !== navigationVersion) return;
  try {
    var entries = await loadDirectory(version, {
      path: currentPath,
      deferRender: !!cached,
    });
    if (entries && state.projectFilesOpen && version === navigationVersion) {
      if (filesRoot() !== knownRoot) renderHeader();
      // A saved offset is needed only when no cached listing was available.
      // Preserve any scrolling the user has already done during pagination.
      if (!cached && scrollTop > 0 && content.scrollTop === 0) {
        content.scrollTop = Math.min(scrollTop, Math.max(0, content.scrollHeight - content.clientHeight));
      }
      rememberDirectoryScroll();
      saveProjectFilesView();
    }
  } catch (error) {
    if (!state.projectFilesOpen || version !== navigationVersion) return;
    if (currentPath && /\bENOENT\b|\bENOTDIR\b|^not a directory$/i.test(error.message)) {
      directoryCache.delete(directoryCacheKey(projectHash, currentPath));
      void deleteProjectDataCacheRecord(persistentDirectoryFields(projectHash, currentPath));
      return openProjectFilesPath('');
    }
    if (!cached) {
      content.innerHTML = '<div class="empty">' + t('files.loadFailed') + '<br><br>'
        + '<span class="project-files-error">' + escapeHtml(error.message) + '</span></div>';
    }
  } finally {
    if (state.projectFilesOpen && version === navigationVersion) {
      setProjectFilesLoading(false);
    }
  }
}

export async function refreshProjectFiles() {
  if (!state.projectFilesOpen) return false;
  var path = currentPath;
  var version = ++navigationVersion;
  setProjectFilesLoading(true);
  try {
    await window.loadViewerLibs();
    if (!state.projectFilesOpen || version !== navigationVersion) return false;
    var entries = await loadDirectory(version, {
      path: path,
      deferRender: true,
    });
    if (!entries || !state.projectFilesOpen || version !== navigationVersion) return false;
    rememberDirectoryScroll();
    saveProjectFilesView();
    return true;
  } catch (error) {
    return false;
  } finally {
    if (state.projectFilesOpen && version === navigationVersion) {
      setProjectFilesLoading(false);
    }
  }
}

function usePageProject() {
  filesContext = state.appState.project;
}

export function openProjectFiles() {
  usePageProject();
  return openProjectFilesPath(readProjectFilesView()?.path || '');
}

export function openHomeFiles(project) {
  filesContext = { ...project, home: true };
  return openProjectFilesPath(readProjectFilesView()?.path || '');
}

export function closeProjectFiles() {
  return deactivateProjectFiles(false);
}

export function deactivateProjectFiles(keepWs) {
  if (!state.projectFilesOpen) return false;
  rememberDirectoryScroll();
  state.projectFilesOpen = false;
  saveProjectFilesView();
  filesContext = null;
  stopVisiblePreloads();
  navigationVersion++;
  edgeBack.deactivate();
  closeProjectFilesPage();
  if (!keepWs && !state.wsSessionId) window.disconnectWs?.();
  return true;
}

// A document's folder link opens in the browser of that project, switching a kept browser back to the page's project.
export function openProjectFolder(projectHash, path) {
  if (projectHash !== filesContext?.hash) {
    if (projectHash !== state.appState.project?.hash) return false;
    usePageProject();
  }
  openProjectFilesPath(path);
  return true;
}

export function projectFilesBack() {
  return closeProjectFiles();
}

Object.assign(window, {
  openProjectFiles: openProjectFiles,
  openHomeFiles: openHomeFiles,
  openProjectFilesPath: openProjectFilesPath,
  openProjectFolder: openProjectFolder,
  refreshProjectFiles: refreshProjectFiles,
  closeProjectFiles: closeProjectFiles,
  deactivateProjectFiles: deactivateProjectFiles,
  projectFilesBack: projectFilesBack,
  keepProjectFiles: keepProjectFiles,
});

queueMicrotask(function () {
  if (state.appState.project) window.updateBreadcrumb?.();
  if (state.appState.device && !EMBED) restoreProjectFilesView();
});

// A kept browser follows the page: its saved view.
function keepProjectFiles() {
  if (!state.projectFilesOpen) return;
  renderHeader();
  rememberOpenProjectFiles();
}

function rememberOpenProjectFiles() {
  if (!state.projectFilesOpen) return;
  rememberDirectoryScroll();
  saveProjectFilesView();
}
window.addEventListener('pagehide', rememberOpenProjectFiles);
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'hidden') rememberOpenProjectFiles();
});
