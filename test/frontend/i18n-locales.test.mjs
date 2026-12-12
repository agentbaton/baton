import test from 'node:test';
import assert from 'node:assert/strict';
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
