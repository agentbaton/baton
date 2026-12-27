// Project file viewer: text up to 300 KB arrives over WS; larger content uses S3.
import { state } from '../state.js';
import { registerEdgeBackLayer } from '../edge-back.js';
import { mountBackButton } from '../components/back-button.js';
import { loadingSpinner } from '../components/loading.js';
import { setDownloadButtonState } from '../components/download-button.js';
import { showToast } from '../components/toast.js';
import { currentProjectHash, relativeProjectImagePath } from './project-hash.js';
import { requestProjectFiles } from './rpc.js';
import { renderSourceView } from './source-view.js';
import { escapeAttachment, isTextAttachment, readAttachmentText } from '../components/attachment.js';
import { cancelNativeDownload, downloadFailure, downloadFile, nativeDownloadsStopOnClose } from './download.js';
import { loadOfficeViewer, mountOfficePreview, officeKind } from '../components/office-preview.js';
import { cacheAttachment, cachedAttachment, cachedAttachmentBlob } from '../components/attachment-cache.js';
import { toolDetailsSource } from '../tool-details.js';
import { resolveEditLocation } from './edit-location.js';
import { imageMimeType } from '../components/image-type.js';
import { previewType, transfer } from '../../../bridge/transfer-store.mjs';
import { mediaUrl, releasePlayback } from '../media/serve.js';
import '../components/path-links.js';
import { t } from '../i18n/index.js';

var FILE_REQ_TIMEOUT = 20000;
// Code view draws at most this much; previews always get the whole file.
var SOURCE_LIMIT = 1024 * 1024;
var CSV_WHOLE_LIMIT = 20 * 1024 * 1024;

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

var _current = null;
var _view = null;
var _downloadTarget = null;
var _pdfPreview = null;
var _pdfLoadController = null;
var _officePreview = null;
var _objectUrl = '';
var _documentObjectUrls = [];
var _themedSvgDocuments = new Map();
var _documentImages = new Map(); // path → URL promise for the open file; survives Source/Preview toggles
var _clearPdfRanges = null;
var _clearHtmlPreview = null;

function clearAttachmentPreviewCache(key) {
  if (!key) return;
  _clearPdfRanges?.(state.SERVER + '|' + state.KEY + '|' + key + '|');
}

// A finished check/failure icon stays until its own timer, so unrelated body updates keep it.
function updateDownloadButtons(result) {
  const button = document.getElementById('file-download-btn');
  if (!button) return;
  const busy = !!_downloadTarget?.busy;
  if (result || busy || button.classList.contains('is-downloading')) {
    setDownloadButtonState(button, result || (busy ? 'busy' : 'idle'), _downloadTarget?.progress);
  }
  button.disabled = !_downloadTarget || busy;
}

// Downloads keep running after their viewer closes (except on iOS); reopening the file shows the same progress.
var _activeDownloads = new Map();

function downloadId(target) {
  return [target.device, target.projectHash, target.path].join('\0');
}

function uploadedKey(target) {
  if (!target.keyPromise) {
    target.keyPromise = target.key ? Promise.resolve(target.key) : requestProjectFiles('download', {
      projectHash: target.projectHash, path: target.path, device: target.device,
    }, { timeout: 30 * 60_000 }).then(result => {
      if (result.sealed && result.stored) target.known = { size: result.stored, sealed: true };
      return (target.key = result.key);
    });
    target.keyPromise.catch(() => { target.keyPromise = null; });
  }
  return target.keyPromise;
}

// What the Bridge's reply said about the file it just stored.
function knownFile(key) {
  return _downloadTarget?.key === key ? _downloadTarget.known : null;
}

// The viewer library downloads while the file is still on its way.
function preloadViewer(path) {
  const office = officeKind(path);
  if (office) loadOfficeViewer(office).catch(() => {});
  else if (/\.pdf$/i.test(path)) import('../components/pdf-preview.js').then(m => m.loadPdfModules()).catch(() => {});
}

// A stored copy expires: the Bridge uploads the project file, or its copy of an attachment, again.
function uploadAgain(target, local) {
  if (target && !target.path.startsWith('baton-file:')) {
    target.key = '';
    target.keyPromise = null;
    return uploadedKey(target);
  }
  return local ? requestProjectFiles('download', { ...fileContext(), path: local }, { timeout: 30 * 60_000 }).then(m => m.key) : null;
}

// An attachment's file info once its stored copy is uploaded again (playback and PDF ranges).
function attachmentAgain(key) {
  return async () => transfer.fileInfo(await uploadAgain(_downloadTarget, _view?.options.local) || key, _view?.name);
}

// Identical content shares one stored file, so the name it was opened under wins over the stored one.
async function prepareViewedDownload(target) {
  return transfer.fileInfo(await uploadedKey(target), target.name).catch(error => {
    const again = error.message === 'File not found' && uploadAgain(target, _view?.options.local);
    if (!again) throw error;
    return again.then(key => transfer.fileInfo(key, target.name));
  });
}

async function showUploadedProjectFile(target) {
  const token = ++_fileRequestToken;
  try {
    const key = await uploadedKey(target);
    if (token === _fileRequestToken) { showAttachment(key); prefetchSiblings(); }
  } catch (error) {
    if (token === _fileRequestToken) setBody('<div class="file-error">' + esc(String(error.message || error)) + '</div>');
  }
}

// The ring fills while bytes reach this device; Bridge preparation only spins it.
async function downloadViewedFile() {
  const target = _downloadTarget;
  if (!target || target.busy) return;
  const id = downloadId(target);
  target.busy = true;
  _activeDownloads.set(id, target);
  const onSaveProgress = progress => {
    target.progress = progress;
    if (_downloadTarget === target) updateDownloadButtons();
  };
  updateDownloadButtons();
  let outcome = 'failed';
  let result;
  try {
    const file = await prepareViewedDownload(target);
    if (target.stopped) return;
    result = await downloadFile(file, onSaveProgress);
    outcome = result.status === 'cancelled' ? 'idle' : 'done';
  } catch (error) {
    showToast(_downloadTarget === target ? downloadFailure(error)
      : t('viewer.fileMessage', { name: target.name, message: downloadFailure(error) }));
  } finally {
    target.busy = false;
    target.progress = null;
    if (_activeDownloads.get(id) === target) _activeDownloads.delete(id);
    if (_downloadTarget === target) updateDownloadButtons(outcome);
    else if (result?.status === 'saved') showToast(t('viewer.downloaded', { name: target.name }));
  }
}

function stopDownloadOnClose(target) {
  if (!target?.busy || !nativeDownloadsStopOnClose()) return;
  target.stopped = true;
  _activeDownloads.delete(downloadId(target));
  cancelNativeDownload();
}
var _previewToken = 0;
var _fileRequestToken = 0;
var _edgeBack = registerEdgeBackLayer({
  navigateBack: closeFileViewer,
  foregroundSelectors: ['#fileOverlay'],
  guardZIndex: 1001,
});

function fileContext() {
  return {
    projectHash: _view?.options.projectHash || currentProjectHash(),
    device: _view?.options.device ?? state.appState.device ?? '',
  };
}

function requestFileAsync(absPath, context = fileContext()) {
  return requestProjectFiles('read', { ...context, path: absPath }).catch(function () { return null; });
}

function overlay() { return document.getElementById('fileOverlay'); }

function clearFileBody() {
  const body = document.getElementById('fileOverlayBody');
  if (!body) return;
  _clearHtmlPreview?.();
  _clearHtmlPreview = null;
  _pdfLoadController?.abort();
  _pdfLoadController = null;
  _pdfPreview?.destroy();
  _pdfPreview = null;
  _officePreview?.destroy();
  _officePreview = null;
  if (_objectUrl) URL.revokeObjectURL(_objectUrl);
  _objectUrl = '';
  body.querySelectorAll('video, audio').forEach(media => {
    media.pause();
    media.removeAttribute('src');
    media.querySelectorAll('source').forEach(source => source.removeAttribute('src'));
    media.load();
  });
  body.replaceChildren();
}

function setBody(html) {
  clearFileBody();
  var b = document.getElementById('fileOverlayBody');
  if (b) b.innerHTML = html;
  updateDownloadButtons();
}

function updateTabs() {
  var tabs = document.getElementById('fileOverlayTabs');
  if (!tabs) return;
  var hasDiff = !!_view?.options.loadDiff;
  var previewable = isPreviewable(_current?.path || _view?.path);
  tabs.style.display = !_view?.options.diffOnly && (hasDiff || (_current && previewable)) ? '' : 'none';
  tabs.querySelectorAll('.file-tab').forEach(function (button) {
    var mode = button.dataset.mode;
    button.style.display = (mode === 'diff' && !hasDiff) || (mode === 'preview' && !previewable) ? 'none' : '';
    button.disabled = mode !== 'diff' && _view?.options.canRead === false;
  });
  setActiveTab(_view?.mode || 'source');
}

// Files opened from the Files list step through the other files of that folder.
function siblingIndex() {
  return _view?.options.siblings ? _view.options.siblings.indexOf(_view.path) : -1;
}

function updateSiblingNav() {
  var nav = document.getElementById('fileSiblingNav');
  if (!nav) return;
  var list = _view?.options.siblings || [];
  var index = siblingIndex();
  nav.style.display = list.length > 1 && index >= 0 ? '' : 'none';
  nav.parentElement.classList.toggle('has-siblings', !nav.style.display);
  if (nav.style.display) return;
  nav.querySelector('.file-sibling-count').textContent = t('viewer.siblingCount', { index: index + 1, total: list.length });
  var buttons = nav.querySelectorAll('button');
  buttons[0].disabled = index === 0;
  buttons[1].disabled = index === list.length - 1;
}

function stepFile(delta) {
  var index = siblingIndex();
  var next = index < 0 ? null : _view.options.siblings[index + delta];
  if (next) openFile(next, next.split(/[\\/]/).pop(), '', null, _view.options);
}

function setActiveTab(mode) {
  var tabs = document.getElementById('fileOverlayTabs');
  if (!tabs) return;
  tabs.querySelectorAll('.file-tab').forEach(function (b) {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
}

function isHtml(path) { return /\.html?$/i.test(path || ''); }
function isMarkdown(path) { return /\.(md|markdown)$/i.test(path || ''); }
function isImage(path) { return !!imageMimeType(path); }
function isCsv(path) { return /\.(csv|tsv)$/i.test(path || ''); }
function isPreviewable(path) { return isHtml(path) || isMarkdown(path) || isCsv(path); }
// Larger tables preview their first 1 MB instead of downloading the whole file.
function wholeForPreview(path, size) { return isPreviewable(path) && !(isCsv(path) && size > CSV_WHOLE_LIMIT); }

// Like SwiftChat's generated apps: a virtual https origin per file keeps its site storage across reopening.
function nativeHtmlPreview() {
  return !!window.__TAURI_INTERNALS__ && !!window.__BATON_NATIVE_MOBILE__ && !/Android/i.test(navigator.userAgent);
}

async function htmlPreviewUrl(path) {
  var context = fileContext();
  var bytes = new TextEncoder().encode([context.device, context.projectHash, path].join('\n'));
  var digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  var host = Array.from(digest.slice(0, 16), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  return 'https://' + host + '.baton.local/' + encodeURIComponent(path.split('/').pop());
}

function showPreview(html, path, token) {
  if (!nativeHtmlPreview()) return showFramePreview(html);
  var fallback = function () { if (token === _previewToken) showFramePreview(html); };
  Promise.all([import('../browser/native-view.js'), htmlPreviewUrl(path)]).then(function (loaded) {
    if (token !== _previewToken) return;
    setBody('');
    var view = loaded[0].createNativePreview({
      root: overlay(),
      area: document.getElementById('fileOverlayBody'),
      onState: function (data) { if (data.closeRequested) closeFileViewer(); },
      onError: fallback,
    });
    _clearHtmlPreview = view.destroy;
    view.loadHTML(loaded[1], html);
  }).catch(fallback);
}

function showFramePreview(html) {
  setBody('');
  var body = document.getElementById('fileOverlayBody');
  if (!body) return;
  var f = document.createElement('iframe');
  f.className = 'file-preview';
  f.setAttribute('sandbox', 'allow-scripts allow-forms allow-popups allow-modals');
  var token = crypto.randomUUID();
  var sendHtml = function (event) {
    if (event.source === f.contentWindow && event.data === token) {
      f.contentWindow.postMessage({ token, html }, '*');
    }
  };
  window.addEventListener('message', sendHtml);
  _clearHtmlPreview = function () { window.removeEventListener('message', sendHtml); };
  // Keep the native-compatible URL small, even when the document has large inlined assets.
  f.src = 'data:text/html;charset=utf-8,' + encodeURIComponent(
    '<script>(()=>{const token=' + JSON.stringify(token) + ';'
    + 'addEventListener("message",function load(e){'
    + 'if(e.source!==parent||e.data?.token!==token)return;'
    + 'removeEventListener("message",load);document.open();document.write(e.data.html);document.close();'
    + '});parent.postMessage(token,"*");})();</script>',
  );
  body.appendChild(f);
}

function setFileViewMode(mode) {
  if (!_view || !['diff', 'source', 'preview'].includes(mode)) return;
  if (mode === 'diff' ? !_view.options.loadDiff : _view.options.canRead === false) return;
  if (mode === 'preview' && !isPreviewable(_current?.path || _view.path)) return;
  if (_view.mode !== mode) _view.options.onModeChange?.(mode);
  _view.mode = mode;
  _fileRequestToken++;
  var token = ++_previewToken;
  var body = document.getElementById('fileOverlayBody');
  if (body) {
    body.scrollLeft = 0;
    body.scrollTop = 0;
  }
  setActiveTab(mode);
  if (mode === 'diff') return showDiff(_view.options.loadDiff, token);
  if (!_current) {
    const attachment = _view.path.startsWith('baton-file:');
    // PDFs and Office documents cannot be read as text: upload them as for a download, then preview the attachment.
    const uploaded = !attachment && !!_downloadTarget && (officeKind(_view.path) || /\.pdf$/i.test(_view.path));
    const viaAttachment = attachment || uploaded;
    setBody('<div class="file-loading' + (viaAttachment ? ' file-loading-delayed' : '') + '">'
      + (viaAttachment ? '<span class="file-loading-content">' : '')
      + loadingSpinner({ label: t('viewer.loadingFile') })
      + (viaAttachment ? '</span>' : '') + '</div>');
    preloadViewer(_view.path);
    if (attachment) return showAttachment(_view.path.slice('baton-file:'.length));
    if (uploaded) return showUploadedProjectFile(_downloadTarget);
    return sendFileRequest(_view.path, _view.line, _view.snippet, 1);
  }
  if (mode !== 'preview') {
    return renderSource(_current.path, _current.text, _current.truncated, _current.line, _current.snippet);
  }
  setBody('<div class="file-loading">'
    + loadingSpinner({ label: t('viewer.loadingPreview') }) + '</div>');
  // An attachment has no folder beside it, so its relative images, CSS and scripts are not loaded.
  var attachment = _view.path.startsWith('baton-file:');
  if (isCsv(_current.path)) {
    var csv = _current;
    import('../components/csv-preview.js').then(function (module) {
      if (token !== _previewToken) return;
      var parsed = module.parseCsv(csv.text, csv.path, csv.truncated);
      // Like GitHub: the reason above the raw text.
      if (parsed.error) {
        return setBody('<div class="git-diff-warning">' + esc(parsed.error) + '</div><pre class="csv-raw">'
          + esc(csv.text.slice(0, SOURCE_LIMIT)) + '</pre>');
      }
      setBody('<div class="csv-preview"></div>');
      var body = document.getElementById('fileOverlayBody');
      module.renderCsv(body.firstChild, body, parsed.rows,
        csv.truncated ? t('viewer.csvTruncated') : '');
    }).catch(function (error) {
      if (token === _previewToken) setBody('<div class="file-error">' + esc(error.message) + '</div>');
    });
    return;
  }
  if (isMarkdown(_current.path)) {
    var current = _current;
    var documentModule;
    import('../components/markdown-document.js').then(function (module) {
      documentModule = module;
      return module.renderMarkdownDocument(current.text);
    }).then(function (html) {
      if (token !== _previewToken) return;
      setBody('<div class="assistant-text md-preview">' + html + '</div>');
      var mdDir = current.path.slice(0, current.path.lastIndexOf('/') + 1);
      var mdBody = document.querySelector('#fileOverlayBody .md-preview');
      if (!mdBody) return;
      window.renderKatexBlocks?.(mdBody);
      window.renderMermaidBlocks?.(mdBody);
      var hasRootPaths = /(?:src|srcset|href)\s*=\s*["']?\/(?!\/)|\]\(\s*<?\/(?!\/)/.test(current.text);
      var mdRoot = attachment ? null
        : hasRootPaths ? repositoryRoot(current.path, mdDir) : Promise.resolve(documentRoot(current.path));
      bindDocumentLinks(mdBody, mdDir, mdRoot);
      if (attachment) {
        mdBody.querySelectorAll('.img-placeholder[data-path]').forEach(function (el) { el.replaceWith(el.dataset.alt || ''); });
        window.loadImages?.(mdBody);
        return;
      }
      return mdRoot.then(function (root) {
        if (token !== _previewToken) return;
        inlineImages(mdBody, mdDir, root, documentModule.darkColorScheme); // mutates this node; harmless if view later changes
      });
    }).catch(function (error) {
      if (token === _previewToken) setBody('<div class="file-error">' + esc(error.message) + '</div>');
    });
    return;
  }
  (attachment ? Promise.resolve(_current.text) : buildPreviewHtml(_current.text, _current.path)).then(function (html) {
    // An attachment's content key, not its file name, gives it its own native preview origin.
    if (token === _previewToken) showPreview(html, attachment ? _view.path : _current.path, token);
  });
}

async function showDiff(loadDiff, token) {
  setBody('<div class="file-loading">'
    + loadingSpinner({ label: t('viewer.loadingDiff') }) + '</div>');
  try {
    var results = await Promise.all([loadDiff(), window.loadDiffViewer?.()]);
    if (token !== _previewToken) return;
    var result = results[0];
    var diffPath = /^\+\+\+ b\/(.+)$/m.exec(result.content || '') || /^--- a\/(.+)$/m.exec(result.content || '');
    await window.loadHljsLanguage?.(window.detectLang?.(diffPath?.[1]));
    if (token !== _previewToken) return;
    setBody(result.truncated ? '<div class="git-diff-warning">' + esc(t('viewer.diffTruncated')) + '</div>' : '');
    var host = document.createElement('div');
    host.className = 'git-diff-render';
    document.getElementById('fileOverlayBody').appendChild(host);
    var ui = new window.Diff2HtmlUI(host, result.content || '', {
      drawFileList: false,
      outputFormat: 'line-by-line',
      matching: 'lines',
      colorScheme: document.documentElement.dataset.theme || 'dark',
      highlight: true,
    });
    ui.draw();
  } catch (error) {
    if (token === _previewToken) setBody('<div class="file-error">' + esc(error.message) + '</div>');
  }
}

function isRelativeUrl(u) { return u && !/^(https?:|data:|blob:|#|\/\/|mailto:)/i.test(u); }

// Resolve a relative URL against a directory, collapsing ./ and ../ segments.
function resolvePath(dir, u) {
  var parts = (dir + u.replace(/[?#].*$/, '')).split('/');
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === '' && out.length) continue;
    if (parts[i] === '.') continue;
    if (parts[i] === '..') { if (out.length > 1) out.pop(); continue; }
    out.push(parts[i]);
  }
  return out.join('/');
}

// Project root of a document path ('' for project-relative paths); null outside the project.
function documentRoot(path) {
  if (!/^(?:\/|[a-z]:[\\/])/i.test(path)) return '';
  var relative = relativeProjectImagePath(path, fileContext().projectHash);
  return relative == null ? null : path.slice(0, path.length - relative.length);
}

// GitHub's "/" is the repository root: the nearest folder (document folder upward, within the project) holding .git.
// Only definite answers are cached; a failed probe (timeout, reconnect) is retried on the next open.
var _repositoryRoots = new Map();
function repositoryRoot(path, dir) {
  var projectRoot = documentRoot(path);
  if (projectRoot == null || !dir.startsWith(projectRoot)) return Promise.resolve(projectRoot);
  var context = fileContext();
  var key = JSON.stringify([context.device, context.projectHash, dir]);
  if (!_repositoryRoots.has(key)) {
    var failed = false;
    var probe = function (candidate) {
      return requestProjectFiles('read', { ...context, path: candidate + '.git' })
        .then(function () { return 'found'; }, function (error) {
          if (error.message === 'is a directory') return 'found';
          return /^(?:ENOENT|ENOTDIR)\b/.test(error.message) ? 'missing' : 'failed';
        })
        .then(function (result) {
          if (result === 'found') return candidate;
          if (result === 'failed') failed = true;
          if (failed || candidate.length <= projectRoot.length) return projectRoot;
          return probe(candidate.slice(0, candidate.slice(0, -1).lastIndexOf('/') + 1));
        });
    };
    _repositoryRoots.set(key, probe(dir).then(function (root) {
      if (failed) _repositoryRoots.delete(key);
      return root;
    }));
  }
  return _repositoryRoots.get(key);
}

// Real absolute paths (common in agent-written documents) stay as they are; other "/x" follow GitHub's
// repository-root rule.
var FILESYSTEM_ROOTS = /^\/(?:Users|home|tmp|private|var|opt|Volumes|mnt|usr|root|Applications|Library|System|nix)\//;
function resolveDocumentPath(dir, root, url) {
  if (/^[a-z]:[\\/]/i.test(url)) return url;
  if (!/^\/(?!\/)/.test(url)) return resolvePath(dir, url);
  if (root == null || FILESYSTEM_ROOTS.test(url) || (root[0] === '/' && url.startsWith(root))) return resolvePath('', url);
  return resolvePath(root, url.slice(1));
}

// A link to a file; like chat links, `file.md:12` and `#L12` carry a line. Other schemes (tel:, ftp:) are left to the browser.
function documentLinkTarget(href) {
  if (!href || href[0] === '#') return null;
  var withLine = /^([^:?#]*[./][^:?#]*):(\d+(?:-\d+)?)$/.exec(href);
  if (!withLine && !/^[a-z]:[\\/]/i.test(href) && /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return null;
  var path = withLine ? withLine[1] : href;
  try { path = decodeURIComponent(path); } catch (e) {}
  var line = withLine ? withLine[2] : ((/#L(\d+(?:-L?\d+)?)/.exec(href) || [])[1] || '').replace(/L/g, '');
  return { path: path, line: line };
}

// Like GitHub: #heading scrolls inside the preview, relative links open beside this document.
// `rootPromise` may still be probing for the repository root when a link is clicked.
function bindDocumentLinks(container, dir, rootPromise) {
  container.querySelectorAll('a[href]').forEach(function (link) {
    if (!/^https?:/i.test(link.getAttribute('href'))) return;
    link.classList.add('ext-link');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  });
  container.addEventListener('click', function (event) {
    var link = event.target.closest('a[href]');
    var href = link?.getAttribute('href') || '';
    var target = documentLinkTarget(href);
    if (href[0] === '#') {
      event.preventDefault();
      var id = href.slice(1);
      try { id = decodeURIComponent(id); } catch (e) {}
      container.querySelector('#' + CSS.escape('user-content-' + id.replace(/^user-content-/, '')))
        ?.scrollIntoView({ block: 'start' });
    } else if (target) {
      event.preventDefault();
      if (!rootPromise) return; // attachments have no folder to resolve against
      var view = _view;
      rootPromise.then(function (root) {
        if (_view !== view) return;
        var path = resolveDocumentPath(dir, root, target.path);
        if (/\/(?:[?#].*)?$/.test(href) && openProjectDirectory(path, fileContext().projectHash)) return;
        openFile(path, path.split('/').pop(), target.line, null,
          { projectHash: view.options.projectHash, device: view.options.device, fromDocument: true });
      });
    }
  });
}

// A document link to a folder opens the project file browser there, like GitHub's tree view.
function openProjectDirectory(path, projectHash) {
  if (!window.openProjectFolder) return false;
  var relative = /^(?:\/|[a-z]:[\\/])/i.test(path)
    ? relativeProjectImagePath(path.replace(/\/?$/, '/'), projectHash) ?? path
    : path;
  if (!window.openProjectFolder(projectHash, relative)) return false;
  closeFileViewer({ refresh: false });
  return true;
}

// A path in chat text (its kind from the Bridge's stat): a folder opens in the Files browser, whose list resolves "~".
export async function openLocalPath(path, line, kind) {
  if (kind === 'dir') {
    try {
      var listed = await requestProjectFiles('list', { ...fileContext(), path: path });
      if (openProjectDirectory(listed.path || path, fileContext().projectHash)) return;
    } catch (error) {}
  }
  var clean = path.replace(/[\\/]+$/, '') || path;
  openFile(clean, clean.split(/[\\/]/).pop() || clean, line || '');
}

function syncedImageUrl(path, context, cache, svgScheme) {
  if (!cache.has(path)) {
    cache.set(path, requestFileAsync(path, context).then(function (m) {
      if (!m || m.ok === false || !m.image) return null;
      var url = window.getImageUrl(m.key, m.attachment);
      return svgScheme && /\.svg$/i.test(path) ? url.then(function (src) { return schemedSvgUrl(src, svgScheme); }) : url;
    }).catch(function () { return null; }));
  }
  return cache.get(path);
}

// An SVG's own prefers-color-scheme rules are rewritten so its text follows Baton's theme.
function schemedSvgUrl(url, svgScheme) {
  // no-store: the <img> preload cached this URL without CORS headers, which a plain fetch would reuse.
  return fetch(url, { cache: 'no-store' }).then(function (response) { return response.ok ? response.text() : null; }).then(function (svg) {
    if (!svg || !/prefers-color-scheme/i.test(svg)) return url;
    var objectUrl = URL.createObjectURL(new Blob([svgScheme(svg)], { type: 'image/svg+xml' }));
    _themedSvgDocuments.set(objectUrl, { source: svg, scheme: svgScheme });
    _documentObjectUrls.push(objectUrl);
    return objectUrl;
  }).catch(function () { return url; });
}

window.addEventListener('themechange', function () {
  const updated = new Map();
  for (const [url, value] of Array.from(_themedSvgDocuments)) {
    if (!document.querySelector('img[src="' + url + '"]')) continue;
    const next = URL.createObjectURL(new Blob([value.scheme(value.source)], { type: 'image/svg+xml' }));
    document.querySelectorAll('img[src="' + url + '"]').forEach(image => { image.src = next; });
    _documentObjectUrls.push(next);
    updated.set(url, next);
    _themedSvgDocuments.delete(url);
    _themedSvgDocuments.set(next, value);
  }
  for (const [path, pending] of _documentImages) {
    _documentImages.set(path, pending.then(url => updated.get(url) || url));
  }
});

// Document images use the per-file cache; failures fall back to the chat loader's retry UI.
function showDocumentImage(el, path, context, cache, svgScheme) {
  el.dataset.loaded = '1';
  return syncedImageUrl(path, context, cache, svgScheme).then(function (url) {
    if (!url) {
      delete el.dataset.loaded;
      window.loadImages?.(el.parentNode, context);
      return;
    }
    var image = document.createElement('img');
    image.src = url;
    image.alt = el.dataset.alt || '';
    image.onclick = function (event) {
      event.preventDefault();
      event.stopPropagation();
      window.viewImage?.(image.src);
    };
    el.classList.add('loaded');
    el.replaceChildren(image);
  });
}

// Replace relative <img src> in a live container with synced data URLs.
function inlineImages(container, dir, root, svgScheme) {
  var jobs = [];
  var context = fileContext();
  var cache = svgScheme ? _documentImages : new Map();
  container.querySelectorAll('img[data-md-src]').forEach(function (el) {
    jobs.push(syncedImageUrl(resolveDocumentPath(dir, root, el.dataset.mdSrc), context, cache, svgScheme).then(function (url) {
      if (url) el.setAttribute('src', url);
    }));
  });
  container.querySelectorAll('source[data-md-srcset]').forEach(function (el) {
    var parts = el.dataset.mdSrcset.split(',').map(function (part) { return part.trim().split(/\s+/); });
    jobs.push(Promise.all(parts.map(function (part) {
      return isRelativeUrl(part[0]) ? syncedImageUrl(resolveDocumentPath(dir, root, part[0]), context, cache, svgScheme) : part[0];
    })).then(function (urls) {
      if (urls.every(Boolean)) {
        el.setAttribute('srcset', urls.map(function (url, i) { return [url].concat(parts[i].slice(1)).join(' '); }).join(', '));
      }
    }));
  });
  container.querySelectorAll('.img-placeholder[data-path]').forEach(function (el) {
    if (root != null && /^\/(?!\/)/.test(el.dataset.path)) {
      el.dataset.path = resolveDocumentPath(dir, root, el.dataset.path);
    } else if (!/^(?:\/|[a-z]:[\\/])/i.test(el.dataset.path)) {
      el.dataset.path = resolvePath(dir, el.dataset.path);
    }
    if (svgScheme) jobs.push(showDocumentImage(el, el.dataset.path, context, cache, svgScheme));
  });
  window.loadImages?.(container, context);
  container.querySelectorAll('img[src]').forEach(function (el) {
    var src = el.getAttribute('src');
    if (!isRelativeUrl(src)) return;
    jobs.push(requestFileAsync(resolvePath(dir, src), context).then(function (m) {
      if (m && m.ok !== false && m.image) {
        return window.getImageUrl(m.key, m.attachment).then(portableImageUrl).then(function (url) {
          el.setAttribute('src', url);
        });
      }
    }));
  });
  return Promise.all(jobs);
}

// A failed or truncated asset inlines as empty instead of blocking the preview.
function previewAssetText(m) {
  if (m.content != null) return Promise.resolve(m.content);
  if (m.truncated) return Promise.resolve('');
  return transfer.text(m.key).catch(function () { return ''; });
}

// HTML previews run in an opaque-origin iframe, which cannot read this page's blob: URLs.
function portableImageUrl(url) {
  if (!url.startsWith('blob:')) return url;
  return fetch(url).then(function (response) { return response.blob(); }).then(function (blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(reader.error); };
      reader.readAsDataURL(blob);
    });
  });
}

// Inline same-directory relative assets (link/script/img) so the iframe renders complete.
// Remote (http/https/protocol-relative/data:) refs are left untouched. Top-level refs only.
function buildPreviewHtml(html, basePath) {
  var doc;
  try { doc = new DOMParser().parseFromString(html, 'text/html'); }
  catch (e) { return Promise.resolve(html); }
  var dir = basePath.slice(0, basePath.lastIndexOf('/') + 1);
  var resolve = function (u) { return resolvePath(dir, u); };
  var jobs = [inlineImages(doc.body, dir)];

  doc.querySelectorAll('link[rel="stylesheet"][href]').forEach(function (el) {
    var href = el.getAttribute('href');
    if (!isRelativeUrl(href)) return;
    jobs.push(requestFileAsync(resolve(href)).then(function (m) {
      if (m && m.ok !== false && !m.image) {
        return previewAssetText(m).then(function (css) {
        var style = doc.createElement('style'); style.textContent = css; el.replaceWith(style);
        });
      }
    }));
  });
  doc.querySelectorAll('script[src]').forEach(function (el) {
    var src = el.getAttribute('src');
    if (!isRelativeUrl(src)) return;
    jobs.push(requestFileAsync(resolve(src)).then(function (m) {
      if (m && m.ok !== false && !m.image) {
        return previewAssetText(m).then(function (js) {
        el.removeAttribute('src'); el.textContent = js;
        });
      }
    }));
  });

  return Promise.all(jobs).then(function () { return '<!DOCTYPE html>' + doc.documentElement.outerHTML; });
}

export function closeFileViewer(options) {
  options = options || {};
  var wasOpen = overlay()?.style.display === 'flex';
  var onClose = _view?.options.onClose;
  _edgeBack.deactivate();
  var o = overlay();
  if (o) o.style.display = 'none';
  _current = null;
  _view = null;
  stopDownloadOnClose(_downloadTarget);
  _downloadTarget = null;
  _fileRequestToken++;
  _previewToken++;
  setBody('');
  releasePlayback();
  _documentObjectUrls.forEach(function (url) { URL.revokeObjectURL(url); });
  _documentObjectUrls = [];
  _themedSvgDocuments.clear();
  _documentImages = new Map();
  updateTabs();
  updateSiblingNav();
  if (wasOpen && onClose) onClose(options);
  else if (wasOpen && options.refresh !== false) window.refreshProjectFiles?.();
  return wasOpen;
}

// The last read reply per file: reopening shows it at once while the Bridge is asked again.
var _readReplies = new Map();
var _prefetching = new Set();
function sameRead(a, b) {
  return a.key === b.key && a.content === b.content && a.size === b.size && a.truncated === b.truncated;
}
function rememberRead(replyKey, message) {
  _readReplies.delete(replyKey);
  _readReplies.set(replyKey, message);
  if (_readReplies.size > 50) _readReplies.delete(_readReplies.keys().next().value);
}

// The previous and next file of the folder are read ahead (images and uploaded text into the local cache).
// Video/audio (uploaded whole) and PDF/Office (another path) are not.
function prefetchSiblings() {
  var index = siblingIndex();
  if (index < 0) return;
  var context = fileContext();
  [index + 1, index - 1].forEach(function (i) {
    var path = _view.options.siblings[i];
    if (!path || officeKind(path) || /\.pdf$/i.test(path) || /^(video|audio)\//.test(previewType(path))) return;
    var replyKey = downloadId({ ...context, path });
    if (_readReplies.has(replyKey) || _prefetching.has(replyKey)) return;
    _prefetching.add(replyKey);
    requestProjectFiles('read', { ...context, path }, { timeout: FILE_REQ_TIMEOUT }).then(function (m) {
      if (m.video) return;
      rememberRead(replyKey, m);
      if (m.image) return window.getImageUrl(m.key, m.attachment);
      if (m.content == null && m.key) return attachmentText(m.key, { name: path.split(/[\\/]/).pop() });
    }).catch(function () {}).finally(function () { _prefetching.delete(replyKey); });
  });
}

async function sendFileRequest(absPath, line, snippet, retriesLeft) {
  var token = ++_fileRequestToken;
  var replyKey = downloadId({ ...fileContext(), path: absPath });
  var cached = _readReplies.get(replyKey);
  var view = _view;
  // A cached text render (or a tab switch) moves the token on, so it checks the file instead.
  var stillShown = function () { return cached ? _view === view : token === _fileRequestToken; };
  if (cached) handleFileResponse(cached, line, snippet, token);
  try {
    var message = await requestProjectFiles('read', {
      ...fileContext(),
      path: absPath,
    }, {
      timeout: FILE_REQ_TIMEOUT,
      onProgress: function (progress) {
        if (token !== _fileRequestToken || cached) return;
        if (progress.video) {
          setBody('<div class="file-loading">'
            + loadingSpinner({ label: t('viewer.uploadingVideo') }) + '</div>');
        }
      },
    });
    rememberRead(replyKey, message);
    if (!stillShown()) return;
    prefetchSiblings();
    // An expired stored copy fails the cached render; the Bridge has uploaded it again by now.
    if (cached && sameRead(cached, message) && !document.querySelector('#fileOverlayBody > .file-error')) return;
    handleFileResponse(message, line, snippet, cached ? ++_fileRequestToken : token);
  } catch (error) {
    // A deleted or changed file shows its error, not the remembered reply.
    _readReplies.delete(replyKey);
    if (!stillShown()) return;
    if (error.message === 'is a directory' && _view?.options.fromDocument
      && openProjectDirectory(absPath, fileContext().projectHash)) return;
    if (retriesLeft > 0) {
      sendFileRequest(absPath, line, snippet, retriesLeft - 1);
      return;
    }
    var messages = {
      'binary file': t('viewer.binaryFile'),
      'is a directory': t('viewer.isDirectory'),
      'image too large': t('viewer.imageTooLarge'),
    };
    var detail = error.response?.path || absPath;
    // Nothing of a remembered reply (its content, a Preview still building) may replace the error.
    _current = null;
    _previewToken++;
    updateTabs();
    setBody('<div class="file-error">' + esc(messages[error.message] || error.message)
      + (detail ? '<div class="file-error-path">' + esc(detail) + '</div>' : '')
      + '</div>');
  }
}

export function openFile(absPath, displayName, lineHint, matchId, options) {
  if (!absPath) return;
  var o = overlay();
  if (!o) return;
  closeFileViewer({ refresh: false });
  options = options || {};
  // Attachment links carry the real file name; project views may label a file differently (e.g. "a.pdf @ 1a2b3c4").
  var fileName = absPath.startsWith('baton-file:') ? displayName : absPath.split(/[\\/]/).pop();
  _view = { path: absPath, name: fileName, line: lineHint || '', snippet: matchId ? snippetForTool(matchId) : '', matchId, options: options };
  var target = options.canRead === false ? null : { path: absPath, ...fileContext(),
    key: absPath.startsWith('baton-file:') ? absPath.slice('baton-file:'.length) : '', name: fileName };
  _downloadTarget = target && (_activeDownloads.get(downloadId(target)) || target);
  updateDownloadButtons(_downloadTarget?.busy ? undefined : 'idle');
  var titleEl = document.getElementById('fileOverlayTitle');
  titleEl.textContent = displayName || absPath;
  titleEl.title = absPath;
  _current = null;
  _previewToken++;
  updateTabs();
  updateSiblingNav();
  o.style.display = 'flex';
  _edgeBack.activate();
  if (window.attachScrollIndicator) window.attachScrollIndicator(document.getElementById('fileOverlayBody'));
  var previewImage = isImage(absPath) && options.canRead !== false && !options.diffOnly;
  // HTML opens rendered even from edit/line links; Markdown keeps source positioning for those links.
  var previewDocument = isPreviewable(absPath) && (isHtml(absPath) || (!lineHint && !matchId))
    && options.mode !== 'source' && options.canRead !== false && !options.diffOnly;
  setFileViewMode(options.loadDiff && options.mode !== 'source' && !previewImage ? 'diff'
    : previewDocument ? 'preview' : 'source');
  return true;
}

async function showAttachment(key, again, uncached) {
  const token = ++_fileRequestToken;
  let pdfFallbackUrl = '';
  let cachedPdf = false;
  let usedCache = false;
  try {
    if (!/^[0-9a-f]{32}(?:\.[a-z0-9]{1,16})?$/.test(key)) throw new Error(t('viewer.invalidFileKey'));
    const office = officeKind(key);
    if (office) return await showOfficeAttachment(key, office, token);
    // Media plays from the stored copy as before.
    const blob = !uncached && !/^(video|audio)\//.test(previewType(key)) && await cachedAttachmentBlob(key);
    if (token !== _fileRequestToken) return;
    usedCache = !!blob;
    const file = blob
      ? { name: _view?.name || key, size: blob.size, contentType: blob.type, previewType: previewType(key), blob }
      : await transfer.fileInfo(key, _view?.name, knownFile(key));
    if (token !== _fileRequestToken) return;
    document.getElementById('fileOverlayTitle').textContent = file.name;
    if (isTextAttachment(file)) {
      // Documents are read whole for their preview; other text only as far as the code view shows it.
      const shown = Math.min(file.size, SOURCE_LIMIT);
      const content = file.blob ? { text: await file.blob.text(), truncated: false }
        : wholeForPreview(file.name, file.size) ? { text: await attachmentText(key, file), truncated: false }
        : file.url ? await readAttachmentText(file.url, SOURCE_LIMIT) : { truncated: file.size > shown,
          text: shown ? new TextDecoder().decode(await transfer.range(key, 0, shown, file.stored)) : '' };
      if (token !== _fileRequestToken) return;
      if (!content.text.includes('\0')) {
        render(file.name, content.text, content.truncated, '', '');
        return;
      }
    }
    let preview = '<div class="attachment-preview-note">' + esc(t('viewer.noPreview')) + '</div>';
    const url = escapeAttachment(file.previewUrl || '');
    if (file.previewType === 'application/pdf') {
      pdfFallbackUrl = url;
      cachedPdf = !!file.blob || !!file.sealed; // no URL yet for the browser's own viewer
      // Without PDF.js support, the fallback below opens the browser's own viewer.
      if (!window.ResizeObserver || !window.requestAnimationFrame) throw new Error(t('viewer.previewFailed'));
      const { mountPdfPreview, clearPdfRangeCache } = await import('../components/pdf-preview.js');
      if (token !== _fileRequestToken) return;
      _clearPdfRanges = clearPdfRangeCache;
      const cacheKey = state.SERVER + '|' + state.KEY + '|' + key + '|' + file.size;
      const body = document.getElementById('fileOverlayBody');
      if (!body.querySelector('.file-loading')) {
        setBody('<div class="file-loading file-loading-delayed"><span class="file-loading-content">'
          + loadingSpinner({ label: t('common.loading') }) + '</span></div>');
      }
      const controller = new AbortController();
      _pdfLoadController = controller;
      // The newest stored copy; ranges that miss together share one upload of the next.
      let current = file;
      let fresh = null;
      const source = file.sealed ? async function range(begin, end, signal, retry = true) {
        try {
          return await transfer.range(current.key, begin, end, current.stored, signal);
        } catch (error) {
          if (!error.missing || !retry) throw error;
          current = await (fresh ??= attachmentAgain(key)().finally(() => { fresh = null; }));
          return range(begin, end, signal, false);
        }
      } : file.previewUrl;
      const data = file.blob && await file.blob.arrayBuffer();
      const pdfPreview = await mountPdfPreview(body, source, file.size, controller.signal, cacheKey, {
        data, onFile: !data && (bytes => cacheAttachment(key, file.name, bytes)),
      });
      if (_pdfLoadController === controller) _pdfLoadController = null;
      if (token !== _fileRequestToken) { pdfPreview.destroy(); return; }
      _pdfPreview = pdfPreview;
      await pdfPreview.ready;
      return;
    } else if (file.previewType?.startsWith('image/')) {
      const data = file.blob || await downloadAttachment(key, file);
      if (token !== _fileRequestToken) return;
      const objectUrl = URL.createObjectURL(new Blob([data], { type: file.previewType }));
      setBody('<img class="file-image" alt="" src="' + objectUrl + '">');
      _objectUrl = objectUrl;
      return;
    } else if (/^(video|audio)\//.test(file.previewType)) {
      const src = escapeAttachment(await mediaUrl(file, { refresh: attachmentAgain(key) }));
      if (token !== _fileRequestToken) return;
      if (file.previewType.startsWith('video/')) return showVideoBody(src);
      preview = '<audio controls preload="metadata" src="' + src + '"></audio>';
    }
    setBody(preview);
  } catch (error) {
    if (token !== _fileRequestToken) return;
    // A cached copy that no longer reads is a miss.
    if (usedCache) return showAttachment(key, again, true);
    const next = !again && error.message === 'File not found' && uploadAgain(_downloadTarget, _view?.options.local);
    if (next) {
      return next.then(key => token === _fileRequestToken && showAttachment(key, true), retry => {
        if (token === _fileRequestToken) setBody('<div class="file-error">' + escapeAttachment(retry.message) + '</div>');
      });
    }
    if (cachedPdf) {
      // A cache hit has no URL; the browser's own viewer needs a fresh one.
      pdfFallbackUrl = await transfer.fileInfo(key, _view?.name)
        .then(file => (file.sealed ? transfer.url(key, { sealed: true }) : file.previewUrl || ''))
        .then(escapeAttachment, () => '');
      if (token !== _fileRequestToken) return;
    }
    if (pdfFallbackUrl) {
      setBody('<iframe class="attachment-pdf" title="' + escapeAttachment(t('viewer.pdfPreview')) + '" src="' + pdfFallbackUrl + '"></iframe>');
    } else {
      setBody('<div class="file-error">' + escapeAttachment(error.message) + '</div>');
    }
  }
}

async function downloadAttachment(key, file) {
  if (!file.previewUrl) throw new Error(t('viewer.tooLargeToPreview'));
  const response = await fetch(file.previewUrl);
  if (!response.ok) throw new Error(t('viewer.downloadFailedStatus', { status: response.status }));
  const buffer = await response.arrayBuffer();
  cacheAttachment(key, file.name, buffer);
  return buffer;
}

// A stored file's whole text: a readable cached copy (this device's own upload included), else one download.
async function attachmentText(key, file) {
  const text = await cachedAttachmentBlob(key).then(blob => blob?.text()).catch(() => null);
  if (text != null) return text;
  const bytes = await transfer.bytes(key, file?.sealed);
  cacheAttachment(key, file?.name || _view?.name || key, bytes);
  return new TextDecoder().decode(bytes);
}

// Office files are parsed in the page: a cached copy opens without any request.
async function showOfficeAttachment(key, kind, token) {
  const cached = await cachedAttachment(key);
  if (token !== _fileRequestToken) return;
  let source = cached?.data;
  let name = _view?.name || cached?.name;
  if (!cached) {
    const file = await transfer.fileInfo(key, _view?.name, knownFile(key));
    if (token !== _fileRequestToken) return;
    name = file.name;
    source = downloadAttachment(key, file);
    source.catch(() => {});
  }
  document.getElementById('fileOverlayTitle').textContent = name;
  const officePreview = await mountOfficePreview(document.getElementById('fileOverlayBody'), source, kind);
  if (token !== _fileRequestToken) { officePreview.destroy(); return; }
  _officePreview = officePreview;
  await officePreview.ready;
}

// Find the Edit/Write tool_use by id and return the text it wrote (new_string / content).
function snippetForTool(toolId) {
  // Loaded Edit uses explicit ranges in renderSource; Write still needs its full text.
  var loadedTool = toolDetailsSource(toolId)?.full?.toolUse;
  if (loadedTool?.name === 'Write') return loadedTool.input?.content || '';
  var msgs = state.wsAllMessages || [];
  for (var i = 0; i < msgs.length; i++) {
    var c = msgs[i].content;
    if (!Array.isArray(c)) continue;
    for (var j = 0; j < c.length; j++) {
      if (c[j].type === 'tool_use' && c[j].id === toolId) {
        var inp = c[j].input || {};
        return inp.new_string || inp.content || '';
      }
    }
  }
  return '';
}

function render(absPath, text, truncated, lineHint, snippet, contentVersion) {
  _current = { path: absPath, text: text, truncated: truncated, line: lineHint, snippet: snippet, contentVersion };
  updateTabs();
  setFileViewMode(_view.mode);
}

async function renderSource(absPath, text, truncated, lineHint, snippet) {
  var body = document.getElementById('fileOverlayBody');
  if (!body) return;
  const view = _view;
  const current = _current;
  const token = _previewToken;
  const entry = view.matchId && toolDetailsSource(view.matchId);
  let ranges;
  if (entry?.full?.toolUse.name === 'Edit') {
    try {
      const previous = entry.fileLocation?.path === absPath ? entry.fileLocation : null;
      const location = await resolveEditLocation(text, entry.full.toolUse.input, current.contentVersion, previous);
      ranges = location.ranges;
      if (_view === view && _current === current) {
        entry.fileLocation = location === previous ? previous : { ...location, path: absPath };
      }
    } catch { ranges = []; }
  }
  if (_view !== view || _current !== current || token !== _previewToken || view.mode !== 'source') return;
  if (text.length > SOURCE_LIMIT) {
    const end = text.lastIndexOf('\n', SOURCE_LIMIT);
    text = text.slice(0, end > 0 ? end : SOURCE_LIMIT);
    truncated = true;
  }
  clearFileBody();
  renderSourceView(body, {
    path: absPath,
    text: text,
    truncated: truncated,
    lineHint: lineHint,
    snippet: snippet,
    ranges,
  });
}

// WebKitGTK's decoder can fail after a seek; loading again once at the same point recovers.
function showVideoBody(src) {
  setBody('<video class="file-video" controls playsinline preload="metadata" src="' + src + '"></video>');
  const video = document.querySelector('#fileOverlayBody .file-video');
  video.addEventListener('error', () => {
    if (video.error?.code !== MediaError.MEDIA_ERR_DECODE || video.dataset.reloaded) return;
    video.dataset.reloaded = '1';
    const at = video.currentTime;
    video.addEventListener('loadedmetadata', () => { video.currentTime = at; video.play().catch(() => {}); }, { once: true });
    video.load();
  });
}

// A project video: the Bridge uploaded it whole; it plays by range from the stored copy.
async function showVideo(msg, token) {
  const file = { key: msg.key, name: msg.name, size: msg.size, stored: msg.stored ?? msg.size, sealed: !!msg.sealed, previewType: previewType(msg.key) };
  try {
    const url = await mediaUrl(file, { refresh: () => requestProjectFiles('read', { ...fileContext(), path: msg.path })
      .then(next => ({ ...file, key: next.key, stored: next.stored ?? next.size, sealed: !!next.sealed })) });
    if (token !== _fileRequestToken) return;
    showVideoBody(esc(url));
  } catch (error) {
    if (token === _fileRequestToken) setBody('<div class="file-error">' + esc(error.message || t('viewer.videoFailed')) + '</div>');
  }
}

function handleFileResponse(msg, line, snippet, token) {
  if (msg.video) return showVideo(msg, token);

  if (msg.image) {
    return window.getImageUrl(msg.key, msg.attachment).then(function (url) {
      if (token !== _fileRequestToken) return;
      // The image shows in the viewer (docked or full page) and opens the full viewer on click.
      setBody('<img class="file-image-preview" alt="" src="' + esc(url) + '" onclick="viewImage(this.src)">');
    }).catch(function () {
      if (token === _fileRequestToken) setBody('<div class="file-error">' + esc(t('viewer.imageDownloadFailed')) + '</div>');
    });
  }

  // Inline text already arrived over WS. Uploaded text has a content-derived key, so the shared
  // attachment cache never goes stale. A document over 1 MB is uploaded whole for its preview.
  var whole = msg.truncated && wholeForPreview(msg.path, msg.size) && _downloadTarget;
  var version = msg.contentVersion;
  var contentPromise = msg.content != null ? Promise.resolve(msg.content)
    : whole ? uploadedKey(_downloadTarget).then(function (key) { version = key; return attachmentText(key); })
      : attachmentText(msg.key);
  contentPromise.then(function (text) {
    if (token !== _fileRequestToken) return;
    render(msg.path, text, msg.truncated && !whole, line, snippet, version);
  }).catch(function () {
    if (token === _fileRequestToken) setBody('<div class="file-error">' + esc(t('attachment.downloadFailed')) + '</div>');
  });
}

var backSlot = document.getElementById('fileBackButton');
if (backSlot) mountBackButton(backSlot, function () { closeFileViewer(); });

// The image viewer, a dialog or a fullscreen diagram above the viewer keeps its keys (Esc closes it, not the viewer).
function layerAbove(e) {
  if (document.getElementById('imgOverlay')?.style.display === 'flex' || document.querySelector('.mermaid-fs-overlay')) return true;
  if (e.target.closest?.('.modal-overlay')) return true;
  return [...document.querySelectorAll('.modal-overlay')].some(function (m) {
    return !overlay().contains(m) && getComputedStyle(m).display !== 'none';
  });
}

document.addEventListener('keydown', function (e) {
  var o = overlay();
  if (!o || o.style.display !== 'flex' || e.key !== 'Escape' || window.sideDockOutside?.(e)) return;
  if (layerAbove(e)) return;
  closeFileViewer();
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

document.addEventListener('keydown', function (e) {
  var o = overlay();
  if (!o || o.style.display !== 'flex' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  if (e.repeat || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || window.sideDockOutside?.(e)) return;
  // composedPath: PDF form fields sit inside the PDF viewer's shadow root.
  var target = e.composedPath?.()[0] || e.target;
  if (layerAbove(e) || target.closest?.('input, textarea, select, [contenteditable], video, audio')) return;
  if (siblingIndex() < 0 || scrollsFurther(e.key === 'ArrowLeft' ? -1 : 1)) return;
  e.preventDefault();
  stepFile(e.key === 'ArrowLeft' ? -1 : 1);
});

// Only image and video previews swipe; other previews keep horizontal gestures for themselves.
var _swipeStart = null;
var fileBody = document.getElementById('fileOverlayBody');

// Wide code, tables or a zoomed PDF the user clicked into scroll with ←/→ first; at the edge the keys step files.
// The PDF viewer scrolls inside a shadow root, so targets are followed through it.
var _scrollTarget = null;
function lightHost(el) {
  while (el && el.getRootNode?.() instanceof ShadowRoot) el = el.getRootNode().host;
  return el;
}
document.addEventListener('pointerdown', function (e) {
  var target = e.composedPath?.()[0] || e.target;
  _scrollTarget = fileBody?.contains(lightHost(target)) ? target : null;
}, true);
function scrollsFurther(direction) {
  var el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body) el = _scrollTarget;
  if (!el || !fileBody.contains(lightHost(el))) return false;
  for (; el && el !== fileBody.parentElement; el = el.parentElement || el.getRootNode?.().host) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
      var offset = Math.abs(el.scrollLeft);
      var towardStart = (direction < 0) !== (getComputedStyle(el).direction === 'rtl');
      return towardStart ? offset > 0.5 : offset + el.clientWidth < el.scrollWidth - 1;
    }
  }
  return false;
}
fileBody?.addEventListener('touchstart', function (e) {
  var target = e.target.closest?.('.file-image-preview, .file-video');
  var touch = e.touches[0];
  // The bottom of a video holds its seek bar.
  _swipeStart = e.touches.length === 1 && target && siblingIndex() >= 0
    && !(target.matches('.file-video') && touch.clientY > target.getBoundingClientRect().bottom - 60)
    ? { x: touch.clientX, y: touch.clientY } : null;
}, { passive: true });
fileBody?.addEventListener('touchend', function (e) {
  var start = _swipeStart;
  _swipeStart = null;
  if (!start || e.touches.length) return;
  var dx = e.changedTouches[0].clientX - start.x;
  var dy = e.changedTouches[0].clientY - start.y;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) stepFile(dx < 0 ? 1 : -1);
});

Object.assign(window, {
  stepFile,
  openFile: openFile,
  openLocalPath,
  closeFileViewer: closeFileViewer,
  clearAttachmentPreviewCache,
  setFileViewMode: setFileViewMode,
  downloadViewedFile,
});
