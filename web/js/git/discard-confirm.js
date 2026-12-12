import { showCenteredModal, hideCenteredModal } from '../components/modal-viewport.js';
import { setButtonLoading } from '../components/loading.js';
import { t } from '../i18n/index.js';

export function confirmDiscard(options) {
  options = options || {};
  return new Promise(function (resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay git-discard-overlay';
    var count = options.count || 1;
    var all = !!options.all;
    overlay.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true">'
      + '<div class="modal-title">' + escapeHtml(t(all ? 'git.discardAllTitle' : 'git.discardTitle')) + '</div>'
      + '<div class="modal-desc">'
      + (all ? escapeHtml(t('git.discardAllDesc', { count })) : escapeHtml(t('git.discardDesc', { path: options.path })))
      + (options.untracked ? '<br><br>' + escapeHtml(t('git.untrackedDeleted')) : '')
      + '</div><div class="modal-error" role="alert"></div><div class="modal-actions">'
      + '<button class="modal-btn cancel" type="button">' + escapeHtml(t('common.cancel')) + '</button>'
      + '<button class="modal-btn confirm danger" type="button">' + escapeHtml(t('git.discard')) + '</button>'
      + '</div></div>';
    const confirm = overlay.querySelector('.confirm');
    const cancel = overlay.querySelector('.cancel');
    const error = overlay.querySelector('.modal-error');
    let busy = false;
    function finish(value) {
      if (busy) return;
      document.removeEventListener('keydown', onKey);
      hideCenteredModal(overlay);
      overlay.remove();
      resolve(value);
    }
    function onKey(event) {
      if (event.key === 'Escape') finish(false);
    }
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay || event.target.closest('.cancel')) finish(false);
    });
    confirm.addEventListener('click', async function () {
      if (busy) return;
      busy = true;
      error.textContent = '';
      cancel.disabled = true;
      setButtonLoading(confirm, t('git.discarding'));
      try {
        await options.onConfirm();
        busy = false;
        finish(true);
      } catch (failure) {
        error.textContent = failure.message || t('git.discardFailed');
      } finally {
        busy = false;
        cancel.disabled = false;
        setButtonLoading(confirm);
      }
    });
    showCenteredModal(overlay);
    document.addEventListener('keydown', onKey);
    overlay.querySelector('.cancel').focus({ preventScroll: true });
  });
}

function escapeHtml(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
