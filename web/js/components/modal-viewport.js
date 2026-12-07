import { layoutPixels } from '../page-zoom.js';

const centeredModals = new WeakMap();

export function showCenteredModal(modal) {
  if (!modal) return;
  modal.style.display = 'flex';
  if (centeredModals.has(modal)) return;
  modal.classList.toggle('dock-chat', !!window.sideDockFromChat?.());
  const parent = modal.parentNode;
  const nextSibling = modal.nextSibling;
  const viewport = window.visualViewport;
  const originalStyles = Object.fromEntries(
    ['top', 'left', 'width', 'height', 'right', 'bottom', 'fontFamily']
      .map(property => [property, modal.style[property]]),
  );
  let viewportFrame = null;
  function syncViewport() {
    viewportFrame = null;
    const body = document.body.classList;
    // Not while pinch-zoomed: the dialog then follows the visible part of the page, as before.
    const chat = modal.classList.contains('dock-chat') && body.contains('side-dock') && !body.contains('side-dock-max')
      && (viewport?.scale ?? 1) === 1;
    Object.assign(modal.style, {
      top: layoutPixels(viewport?.offsetTop || 0) + 'px',
      left: layoutPixels(viewport?.offsetLeft || 0) + 'px',
      width: chat ? getComputedStyle(document.body).width : layoutPixels(viewport?.width || window.innerWidth) + 'px',
      height: layoutPixels(viewport?.height || window.innerHeight) + 'px',
      right: 'auto',
      bottom: 'auto',
    });
  }
  function scheduleViewportSync() {
    if (viewportFrame === null) viewportFrame = requestAnimationFrame(syncViewport);
  }
  modal.style.fontFamily = window.getComputedStyle(modal.parentElement || document.body).fontFamily;
  modal.classList.add('viewport-centered-modal');
  document.documentElement.appendChild(modal);
  viewport?.addEventListener('resize', scheduleViewportSync);
  viewport?.addEventListener('scroll', scheduleViewportSync);
  window.addEventListener('resize', scheduleViewportSync);
  centeredModals.set(modal, function () {
    viewport?.removeEventListener('resize', scheduleViewportSync);
    viewport?.removeEventListener('scroll', scheduleViewportSync);
    window.removeEventListener('resize', scheduleViewportSync);
    if (viewportFrame !== null) cancelAnimationFrame(viewportFrame);
    Object.assign(modal.style, originalStyles);
    modal.classList.remove('viewport-centered-modal');
    if (parent) parent.insertBefore(modal, nextSibling?.parentNode === parent ? nextSibling : null);
    else modal.remove();
  });
  syncViewport();
}

export function hideCenteredModal(modal) {
  if (!modal) return;
  modal.style.display = 'none';
  centeredModals.get(modal)?.();
  centeredModals.delete(modal);
}
