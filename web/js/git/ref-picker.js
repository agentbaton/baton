import { hideCenteredModal, showCenteredModal } from '../components/modal-viewport.js';
import { CHECK_ICON_SVG, CLOSE_ICON_SVG } from '../components/icons.js';
import { loadingSpinner } from '../components/loading.js';
import { t } from '../i18n/index.js';

const FILTER_THRESHOLD = 10;

function esc(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function optionHtml(value, label, detail, selected) {
  return '<button class="git-ref-option' + (selected ? ' selected' : '') + '" type="button" data-value="' + esc(value) + '">'
    + '<span class="git-ref-option-check">' + (selected ? CHECK_ICON_SVG : '') + '</span>'
    + '<span class="git-ref-option-label">' + esc(label) + '</span>'
    + (detail ? '<span class="git-ref-option-detail">' + esc(detail) + '</span>' : '') + '</button>';
}

function listHtml(refs, repository, selected, filter) {
  var query = filter.trim().toLowerCase();
  var matches = refs.filter(function (ref) { return !query || ref.name.toLowerCase().includes(query); });
  var current = repository?.branch || 'HEAD';
  var html = query ? '' : optionHtml('auto', t('git.scopeAuto'), current + (repository?.upstream ? ' + ' + repository.upstream : ''), selected === 'auto')
    + optionHtml('all', t('git.allBranches'), '', selected === 'all');
  [['local', t('git.localBranches')], ['remote', t('git.remoteBranches')]].forEach(function (group) {
    var items = matches.filter(function (ref) { return ref.kind === group[0]; });
    if (!items.length) return;
    html += '<div class="git-ref-group">' + esc(group[1]) + '</div>' + items.map(function (ref) {
      return optionHtml(ref.ref, ref.name, ref.kind === 'local' && ref.name === repository?.branch ? t('git.currentBranch') : '', selected === ref.ref);
    }).join('');
  });
  return html || '<div class="git-history-note">' + esc(t('git.noMatchingBranches')) + '</div>';
}

// Resolves to 'auto' | 'all' | full ref name, or null; cached refs render at once and refresh in the background.
export function pickGitRef(options) {
  return new Promise(function (resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay agent-threads-overlay git-ref-overlay';
    overlay.innerHTML = '<div class="modal-box agent-threads-box git-ref-box" role="dialog" aria-modal="true">'
      + '<div class="git-ref-dialog-head"><div class="modal-title">' + esc(t('git.showHistory'))
      + '<span class="git-ref-refreshing" hidden>' + loadingSpinner({ size: 'small', label: t('git.refreshingBranches') }) + '</span></div>'
      + '<button class="file-modal-close git-ref-close" type="button" aria-label="' + esc(t('common.close')) + '" title="' + esc(t('common.close')) + '">'
      + CLOSE_ICON_SVG + '</button></div>'
      + '<input class="git-ref-filter" type="search" placeholder="' + esc(t('git.filterBranches')) + '" hidden>'
      + '<div class="git-ref-list"><div class="git-history-loading">' + loadingSpinner({ label: t('git.loadingBranches') }) + '</div></div></div>';
    var list = overlay.querySelector('.git-ref-list');
    var filter = overlay.querySelector('.git-ref-filter');
    var refs = options.cachedRefs || null;
    var closed = false;
    // Same sheet motion as the agent threads modal: slide out, then detach.
    function finish(value) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      resolve(value);
      var box = overlay.querySelector('.git-ref-box');
      var detached = false;
      function detach(event) {
        if (detached || (event && (event.target !== box || event.propertyName !== 'transform'))) return;
        detached = true;
        hideCenteredModal(overlay);
        overlay.remove();
      }
      overlay.classList.remove('open');
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return detach();
      box.addEventListener('transitionend', detach);
      setTimeout(detach, 320);
    }
    function onKey(event) { if (event.key === 'Escape') finish(null); }
    function draw() { list.innerHTML = listHtml(refs, options.repository, options.selected, filter.value); }
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay || event.target.closest('.git-ref-close')) return finish(null);
      var option = event.target.closest('.git-ref-option');
      if (option) finish(option.dataset.value);
    });
    filter.addEventListener('input', draw);
    showCenteredModal(overlay);
    void overlay.offsetWidth;
    overlay.classList.add('open');
    document.addEventListener('keydown', onKey);
    function apply(result) {
      refs = result;
      filter.hidden = refs.length <= FILTER_THRESHOLD;
      draw();
    }
    var refreshing = overlay.querySelector('.git-ref-refreshing');
    if (refs) {
      apply(refs);
      refreshing.hidden = false;
    }
    options.loadRefs().then(function (result) {
      refreshing.hidden = true;
      if (overlay.isConnected && JSON.stringify(result) !== JSON.stringify(refs)) apply(result);
    }, function (error) {
      refreshing.hidden = true;
      if (!refs && overlay.isConnected) list.innerHTML = '<div class="git-error">' + esc(error.message) + '</div>';
    });
  });
}
