import { createBreadcrumb } from '../components/breadcrumb.js';
import { t } from '../i18n/index.js';

var page = null;
var content = null;
var breadcrumb = null;
var breadcrumbComponent = null;
var onBack = null;
var onNavigate = null;
var onUpload = null;
var onNewFolder = null;
var picker = null;
var menu = null;
var UPLOAD_ICON_SVG = '<svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>';
var NEW_FOLDER_ICON_SVG = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10.5v5M9.5 13h5"/></svg>';

function closeMenu() {
  if (!menu) return false;
  menu.remove();
  menu = null;
  document.removeEventListener('pointerdown', closeMenuOutside, true);
  return true;
}

function closeMenuOutside(event) {
  if (!menu?.contains(event.target) && !event.target.closest?.('.project-files-add')) closeMenu();
}

// The + menu, as Finder's File menu: upload into this folder or make a folder in it.
function toggleMenu(button) {
  if (closeMenu()) return;
  menu = document.createElement('div');
  menu.className = 'project-files-menu';
  menu.setAttribute('role', 'menu');
  [[t('files.uploadFiles'), UPLOAD_ICON_SVG, function () { picker.click(); }],
    [t('files.newFolder'), NEW_FOLDER_ICON_SVG, function () { onNewFolder?.(); }]].forEach(function ([label, icon, run]) {
    var item = document.createElement('button');
    item.type = 'button';
    item.className = 'project-files-menu-item';
    item.setAttribute('role', 'menuitem');
    item.innerHTML = icon + '<span></span>';
    item.lastChild.textContent = label;
    item.addEventListener('click', function () { closeMenu(); run(); });
    menu.appendChild(item);
  });
  var box = button.getBoundingClientRect();
  var pageBox = page.getBoundingClientRect();
  menu.style.top = (box.bottom - pageBox.top + 4) + 'px';
  menu.style.right = (pageBox.right - box.right) + 'px';
  page.appendChild(menu);
  document.addEventListener('pointerdown', closeMenuOutside, true);
  menu.firstChild.focus({ preventScroll: true });
}
var returnFocus = null;

function ensurePage() {
  if (page) return page;
  page = document.createElement('section');
  page.id = 'projectFilesPage';
  page.className = 'project-files-page';
  page.hidden = true;
  page.setAttribute('aria-label', t('app.projectFiles'));
  page.innerHTML = '<div class="path-breadcrumb project-files-page-breadcrumb"></div>'
    + '<div class="project-files-page-content"></div>';
  document.body.appendChild(page);
  breadcrumb = page.querySelector('.project-files-page-breadcrumb');
  content = page.querySelector('.project-files-page-content');
  picker = document.createElement('input');
  picker.type = 'file';
  picker.multiple = true;
  picker.hidden = true;
  picker.addEventListener('change', function () {
    var files = Array.from(picker.files || []);
    picker.value = '';
    if (files.length && typeof onUpload === 'function') onUpload(files);
  });
  page.appendChild(picker);
  breadcrumbComponent = createBreadcrumb(breadcrumb, {
    onBack: function () {
      if (typeof onBack === 'function') onBack();
    },
    onNavigate: function (value) {
      if (typeof onNavigate === 'function') onNavigate(value);
    },
  });
  document.addEventListener('keydown', function (event) {
    // A dialog over the page handles its own Escape.
    if (event.target.closest?.('.modal-overlay')) return;
    if (!page.hidden && event.key === 'Escape' && closeMenu()) return;
    if (!page.hidden && event.key === 'Escape' && typeof onBack === 'function'
      && document.getElementById('fileOverlay')?.style.display !== 'flex'
      && !window.sideDockOutside?.(event)) {
      onBack();
    }
  });
  return page;
}

export function openProjectFilesPage(options) {
  options = options || {};
  ensurePage();
  if (page.hidden) returnFocus = document.activeElement;
  onBack = options.onBack;
  onNavigate = options.onNavigate;
  onUpload = options.onUpload;
  onNewFolder = options.onNewFolder;
  page.hidden = false;
  if (window.attachScrollIndicator) window.attachScrollIndicator(content);
}

export function closeProjectFilesPage() {
  if (!page) return;
  breadcrumbComponent.setLoading(false);
  if (page.contains(document.activeElement)) document.activeElement.blur();
  page.hidden = true;
  onBack = null;
  onNavigate = null;
  onUpload = null;
  onNewFolder = null;
  closeMenu();
  if (returnFocus && returnFocus.isConnected) {
    returnFocus.focus({ preventScroll: true });
  }
  returnFocus = null;
}

export function renderProjectFilesBreadcrumb(items) {
  ensurePage();
  breadcrumbComponent.render(items);
  if (onUpload) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'workspace-switch project-files-add';
    button.setAttribute('aria-label', t('files.addToFolder'));
    button.setAttribute('aria-haspopup', 'menu');
    button.title = t('files.addToFolderTitle');
    button.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
    button.addEventListener('click', function () { toggleMenu(button); });
    breadcrumb.appendChild(button);
  }
  window.syncSidePanel?.();
}

export function setProjectFilesLoading(loading) {
  ensurePage();
  breadcrumbComponent.setLoading(loading);
}

export function projectFilesContent() {
  ensurePage();
  return content;
}

export function projectFilesPageElement() {
  return ensurePage();
}
