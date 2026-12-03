import { createBreadcrumb } from '../components/breadcrumb.js';

var page = null;
var content = null;
var breadcrumb = null;
var breadcrumbComponent = null;
var onBack = null;
var onNavigate = null;
var onUpload = null;
var picker = null;
var returnFocus = null;

function ensurePage() {
  if (page) return page;
  page = document.createElement('section');
  page.id = 'projectFilesPage';
  page.className = 'project-files-page';
  page.hidden = true;
  page.setAttribute('aria-label', 'Project files');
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
    button.className = 'workspace-switch project-files-upload';
    button.setAttribute('aria-label', 'Upload files to this folder');
    button.title = 'Upload files';
    button.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
    button.addEventListener('click', function () { picker.click(); });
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
