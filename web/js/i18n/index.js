import en from './locales/en.js';

// A new language = its dictionary + one line here (named in its own script). A system language
// without a dictionary gets English. Only the dictionary in use is downloaded.
export const LOCALES = [
  { id: 'en', name: 'English', match: /^en\b/i, load: async () => ({ default: en }) },
  { id: 'zh-Hans', name: '简体中文', match: /^zh\b/i, load: () => import('./locales/zh-Hans.js') },
  { id: 'zh-Hant', name: '繁體中文', match: /^zh-(?:hant|tw|hk|mo)\b/i, load: () => import('./locales/zh-Hant.js') },
  { id: 'ja', name: '日本語', match: /^ja\b/i, load: () => import('./locales/ja.js') },
  { id: 'ko', name: '한국어', match: /^ko\b/i, load: () => import('./locales/ko.js') },
  { id: 'es', name: 'Español', match: /^es\b/i, load: () => import('./locales/es.js') },
  { id: 'pt-BR', name: 'Português (Brasil)', match: /^pt\b/i, load: () => import('./locales/pt-BR.js') },
  { id: 'de', name: 'Deutsch', match: /^de\b/i, load: () => import('./locales/de.js') },
  { id: 'fr', name: 'Français', match: /^fr\b/i, load: () => import('./locales/fr.js') },
];
const STORE = 'baton-locale';
const byId = new Map(LOCALES.map(locale => [locale.id, locale]));
const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';

// iOS: the latest answer to batonLocale (kept for this run's later pages), else what main.mm injected at start.
function nativeSystemLanguages() {
  if (typeof window === 'undefined') return [];
  try {
    const answered = JSON.parse(sessionStorage.getItem('baton-system-languages') || 'null');
    if (Array.isArray(answered)) return answered;
  } catch (_) {}
  return Array.isArray(window.__BATON_SYSTEM_LANGUAGES__) ? window.__BATON_SYSTEM_LANGUAGES__ : [];
}

function systemLocale() {
  // Node (tests) has a navigator of its own that names the machine's language.
  const nav = typeof navigator === 'undefined' || /^Node\.js/.test(navigator.userAgent || '') ? {} : navigator;
  // iOS reports the device's languages itself: with a language applied, navigator.languages names that one.
  const native = nativeSystemLanguages();
  const first = native[0] || (nav.languages && nav.languages[0]) || nav.language || '';
  // The most specific match wins: zh-TW is 繁體中文 although /^zh/ matches it too.
  const found = LOCALES.filter(locale => locale.match.test(first)).sort((a, b) => b.match.source.length - a.match.source.length)[0];
  return found ? found.id : 'en';
}

function storedPreference() {
  try {
    const value = localStorage.getItem(STORE);
    return byId.has(value) ? value : 'system';
  } catch (_) { return 'system'; }
}

const resolve = value => (value === 'system' ? systemLocale() : value);
let preference = storedPreference();
let locale = resolve(preference);
let messages = en;
let plurals = new Intl.PluralRules(locale);

// A dictionary that has not arrived in 4 s (stalled network) is given up: the page starts in English.
async function load(id) {
  let timer;
  try {
    const stalled = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), 4000); });
    return (await Promise.race([byId.get(id).load(), stalled])).default;
  } catch (error) {
    console.warn('Could not load language', id, error);
    return null;
  } finally { clearTimeout(timer); }
}

// Every module that imports t() waits for the dictionary, so nothing renders in the wrong language.
const loaded = await load(locale);
if (loaded) messages = loaded;
else { locale = 'en'; plurals = new Intl.PluralRules(locale); }
if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = locale;

export function getLocale() { return locale; }
export function getSystemLocale() { return systemLocale(); }

// For classic scripts (index.html's inline home renderer; markdown.js and mermaid.js, which tests load with eval).
if (hasWindow) window.__i18n = { t: (key, params) => t(key, params), get locale() { return locale; } };
export function getLocalePreference() { return preference; }

// `{name}` takes params.name; a { one, other, … } entry is chosen by params.count.
export function t(key, params) {
  let text = messages[key] ?? en[key] ?? key;
  if (typeof text === 'object') text = text[plurals.select(params?.count ?? 0)] ?? text.other;
  return params ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text;
}

// data-i18n="key" sets the text; data-i18n-attr="title:key;aria-label:key" sets attributes.
export function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach(element => { element.textContent = t(element.dataset.i18n); });
  root.querySelectorAll('[data-i18n-attr]').forEach(element => {
    element.dataset.i18nAttr.split(';').forEach(pair => {
      const [attribute, key] = pair.split(':').map(part => part.trim());
      if (attribute && key) element.setAttribute(attribute, t(key));
    });
  });
}

// Kept only once its dictionary has loaded; returns whether the language changed.
export async function setLocalePreference(value) {
  const chosen = byId.has(value) ? value : 'system';
  const next = resolve(chosen);
  const dictionary = await load(next);
  if (!dictionary) return false;
  preference = chosen;
  try { localStorage.setItem(STORE, preference); } catch (_) {}
  locale = next;
  messages = dictionary;
  plurals = new Intl.PluralRules(locale);
  document.documentElement.lang = locale;
  applyI18n();
  window.dispatchEvent(new CustomEvent('localechange', { detail: locale }));
  return true;
}

// The native launch screens draw before any page: iOS applies the chosen language to the app, Android keeps the
// two skeleton titles as this language draws them (upper-cased like the page's CSS).
function syncNative() {
  try {
    if (window.BatonAndroid?.setLaunchLabels) {
      window.BatonAndroid.setLaunchLabels(JSON.stringify({
        active: t('home.activeSessions').toLocaleUpperCase(locale),
        recent: t('home.recentProjects').toLocaleUpperCase(locale),
        preference,
        locale,
      }));
    }
    window.webkit?.messageHandlers?.batonLocale?.postMessage({ preference });
  } catch (error) { console.warn('Could not apply the language to the app', error); }
}

// iOS answers batonLocale with the system's languages now, and whether a language picked in iOS Settings → Baton
// replaced Baton's choice (the page then follows it as "System").
function nativeLanguages(languages, settingsChanged) {
  if (Array.isArray(languages)) {
    window.__BATON_SYSTEM_LANGUAGES__ = languages;
    try { sessionStorage.setItem('baton-system-languages', JSON.stringify(languages)); } catch (_) {}
  }
  if (settingsChanged || (preference === 'system' && systemLocale() !== locale)) {
    void setLocalePreference('system').then(changed => { if (changed) location.reload(); });
  }
}

// Other pages and tabs re-render by reloading; their state is all in caches.
if (hasWindow) {
  window.__batonNativeLanguages = nativeLanguages;
  window.addEventListener('localechange', syncNative);
  window.addEventListener('baton-native-appearance-ready', syncNative); // iOS installs its handlers after load
  syncNative();
  window.addEventListener('storage', event => {
    if (event.key === STORE && resolve(byId.has(event.newValue) ? event.newValue : 'system') !== locale) location.reload();
  });
}
