import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import en from '../../web/js/i18n/locales/en.js';

const LOCALES = ['zh-Hans', 'zh-Hant', 'ja', 'ko', 'es', 'pt-BR', 'de', 'fr'];
const names = value => [...new Set([...JSON.stringify(value).matchAll(/\{(\w+)\}/g)].map(match => match[1]))].sort();

test('every language has exactly the English keys and the same placeholders', async () => {
  for (const id of LOCALES) {
    const { default: messages } = await import(`../../web/js/i18n/locales/${id}.js`);
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(en).sort(), id);
    for (const key of Object.keys(en)) assert.deepEqual(names(messages[key]), names(en[key]), `${id} ${key}`);
  }
});

test('native push words match the web status words', async () => {
  const swift = readFileSync(new URL('../../src-tauri/gen/apple/NotificationService/NotificationService.swift', import.meta.url), 'utf8');
  const res = new URL('../../src-tauri/plugins/tauri-plugin-push/android/src/main/res/', import.meta.url);
  const folder = { 'zh-Hans': 'b+zh+Hans', 'zh-Hant': 'b+zh+Hant', 'pt-BR': 'pt' };
  for (const id of LOCALES) {
    const { default: m } = await import(`../../web/js/i18n/locales/${id}.js`);
    const xml = readFileSync(new URL(`values-${folder[id] || id}/strings.xml`, res), 'utf8');
    for (const [name, key] of [['push_done', 'status.done'], ['push_needs_input', 'status.needsInput']]) {
      assert.equal(xml.match(new RegExp(`name="${name}">([^<]*)<`))[1], m[key], `${id} ${name}`);
    }
    assert.ok(swift.includes(`"${id}": ("${m['status.done']}", "${m['status.needsInput']}")`), `${id} Swift`);
  }
});

test('the Bridge words and the inline home English stay what the clients expect', () => {
  const notify = readFileSync(new URL('../../bridge/notify.mjs', import.meta.url), 'utf8');
  assert.match(notify, /action = 'Needs input';/);
  assert.match(notify, /action = 'Done';/);
  const html = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  const table = Function(`return ${html.match(/var HOME_EN = (\{[\s\S]*?\});/)[1]}`)();
  for (const [key, value] of Object.entries(table)) assert.deepEqual(value, en[key], key);
});
