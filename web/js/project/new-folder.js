import { showCenteredModal, hideCenteredModal } from '../components/modal-viewport.js';
import { setButtonLoading } from '../components/loading.js';
import { t } from '../i18n/index.js';

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Asks for a folder name; `create(name)` makes it and throws to show its error in the dialog.
export function openNewFolderDialog(create) {
  if (document.getElementById('newFolderModal')) return;
  const previousFocus = document.activeElement;
  const overlay = document.createElement('div');
  overlay.id = 'newFolderModal';
  overlay.className = 'modal-overlay';
  overlay.style.zIndex = '1500';
  overlay.innerHTML = '<form class="modal-box" role="dialog" aria-modal="true" aria-labelledby="newFolderTitle">'
    + '<h2 class="modal-title" id="newFolderTitle">' + escapeHtml(t('files.newFolder')) + '</h2>'
    + '<input class="modal-input" type="text" maxlength="255" autocomplete="off" autocapitalize="off" spellcheck="false"'
    + ' aria-label="' + escapeHtml(t('files.folderName')) + '" value="' + escapeHtml(t('files.untitledFolder')) + '">'
    + '<div class="modal-error" role="alert"></div>'
    + '<div class="modal-actions"><button type="button" class="modal-btn cancel">' + escapeHtml(t('common.cancel')) + '</button>'
    + '<button type="submit" class="modal-btn confirm">' + escapeHtml(t('common.create')) + '</button></div></form>';
  const input = overlay.querySelector('input');
  const confirm = overlay.querySelector('.confirm');
  const cancel = overlay.querySelector('.cancel');
  const error = overlay.querySelector('.modal-error');
  let busy = false;
  function close() {
    if (busy) return;
    hideCenteredModal(overlay);
    overlay.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }
  input.addEventListener('input', function () {
    confirm.disabled = !input.value.trim();
    error.textContent = '';
  });
  cancel.addEventListener('click', close);
  overlay.addEventListener('click', function (event) { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  });
  overlay.querySelector('form').addEventListener('submit', async function (event) {
    event.preventDefault();
    const name = input.value.trim();
    if (busy || !name) return;
    busy = true;
    input.disabled = cancel.disabled = confirm.disabled = true;
    setButtonLoading(confirm, t('common.creating'));
    try {
      await create(name);
      busy = false;
      close();
    } catch (failure) {
      error.textContent = failure.message || t('files.createFolderFailed');
    } finally {
      busy = false;
      input.disabled = cancel.disabled = false;
      confirm.disabled = !input.value.trim();
      setButtonLoading(confirm);
      if (overlay.isConnected) input.focus({ preventScroll: true });
    }
  });
  showCenteredModal(overlay);
  input.focus({ preventScroll: true });
  input.select();
}
