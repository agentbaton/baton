import { state, threadProject } from '../state.js';
import { requestWsRpc } from '../ws-rpc.js';
import { showCenteredModal, hideCenteredModal } from './modal-viewport.js';
import { setButtonLoading } from './loading.js';
import { t } from '../i18n/index.js';

export function openSessionRename(sessionId) {
  sessionId = sessionId || state.rootSessionId || state.appState.session;
  if (!sessionId || sessionId === '__new__' || !state.appState.project) return;
  if (document.getElementById('sessionRenameModal')) return;
  const target = {
    device: state.appState.device,
    projectHash: threadProject(sessionId),
    sessionId,
  };
  const previousFocus = document.activeElement;
  const overlay = document.createElement('div');
  overlay.id = 'sessionRenameModal';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = '<form class="modal-box" role="dialog" aria-modal="true" aria-labelledby="sessionRenameTitle">'
    + '<h2 class="modal-title" id="sessionRenameTitle">' + t('session.rename') + '</h2>'
    + '<input id="sessionRenameInput" class="modal-input" type="text" maxlength="200" autocomplete="off" aria-label="' + t('rename.inputLabel') + '" placeholder="' + t('rename.placeholder') + '">'
    + '<div class="modal-error" role="alert"></div>'
    + '<div class="modal-actions"><button type="button" class="modal-btn cancel">' + t('common.cancel') + '</button>'
    + '<button type="submit" class="modal-btn confirm" disabled>' + t('rename.save') + '</button></div></form>';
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
    else document.querySelector('.session-rename-button')?.focus({ preventScroll: true });
  }
  input.addEventListener('input', function () {
    confirm.disabled = !input.value.trim();
    error.textContent = '';
  });
  cancel.addEventListener('click', close);
  overlay.addEventListener('click', function (event) {
    if (event.target === overlay) close();
  });
  overlay.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key !== 'Tab') return;
    const controls = [...overlay.querySelectorAll('input, button')].filter(control => !control.disabled);
    if (!controls.length) { event.preventDefault(); return; }
    const next = event.shiftKey ? controls.at(-1) : controls[0];
    const edge = event.shiftKey ? controls[0] : controls.at(-1);
    if (document.activeElement === edge) { event.preventDefault(); next.focus(); }
  });
  overlay.querySelector('form').addEventListener('submit', async function (event) {
    event.preventDefault();
    const name = input.value.trim();
    if (busy || !name) return;
    if (/[\r\n\x00-\x1f\x7f]/.test(name)) {
      error.textContent = t('rename.oneLine');
      return;
    }
    busy = true;
    input.disabled = cancel.disabled = confirm.disabled = true;
    setButtonLoading(confirm, t('rename.saving'));
    try {
      if (typeof window.bridgeRequest !== 'function') await window.loadViewerLibs();
      const result = await requestWsRpc({ action: 'rename_session', ...target, name }, { timeout: 30000 });
      window.applySessionTitle({ ...target, name: result.name });
      busy = false;
      close();
    } catch (failure) {
      error.textContent = failure.message || t('rename.failed');
    } finally {
      busy = false;
      input.disabled = cancel.disabled = confirm.disabled = false;
      setButtonLoading(confirm);
      if (overlay.isConnected) input.focus({ preventScroll: true });
    }
  });
  showCenteredModal(overlay);
  input.focus({ preventScroll: true });
}
