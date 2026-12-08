#!/usr/bin/env node
// Builds the README download cards docs/assets/downloads/<lang>/<platform>.svg: platform, icon, link, one
// image per platform (the README wraps each in its link), so the row spans the page without table lines.
// The icons are the existing docs/assets/*.avif, embedded, since an SVG shown as <img> loads nothing else.
//   node scripts/readme-downloads.mjs [zh|en|es]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const lang = process.argv[2] || 'zh';
const T = {
  zh: { beta: 'iOS 测试版', harmony: '构建与安装' },
  en: { beta: 'iOS Beta', harmony: 'Build & install' },
  es: { beta: 'iOS Beta', harmony: 'Compilar e instalar' },
}[lang];
const CARDS = [
  ['ios', 'iOS', 'App Store', 'baton_ios_appstore'],
  ['ios-beta', T.beta, 'TestFlight', 'baton_ios'],
  ['android', 'Android', 'Baton.apk', 'baton_android'],
  ['harmonyos', 'HarmonyOS', T.harmony, 'harmonyos'],
  ['macos', 'macOS', 'Baton.dmg', 'macOS'],
  ['windows', 'Windows', 'Baton.exe', 'windows'],
  ['linux', 'Linux', 'Baton.deb', 'linux'],
];
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
// On a phone each card is ~80 px wide; the SVG's own media query enlarges its text then.
const STYLE = `.t{fill:#1f2328;font-size:16px}.a{fill:#0969da;font-size:15px}`
  + `@media (prefers-color-scheme: dark){.t{fill:#f0f6fc}.a{fill:#4493f8}}`
  + `@media (max-width: 120px){.t{font-size:21px}.a{font-size:20px}}`;
const W = 150, H = 170, ICON = 96, TOP = 34;
// The opaque icons get rounded corners, so their white squares do not show on a dark page: the QR codes
// keep their white margin, the HarmonyOS tile is cut out of its own.
const CLIP = { baton_ios_appstore: [0, 8], baton_ios: [0, 8], baton_android: [0, 8], harmonyos: [5, 15] };
const esc = s => s.replace(/&/g, '&amp;');

mkdirSync(new URL(`../docs/assets/downloads/${lang}/`, import.meta.url), { recursive: true });
for (const [file, title, link, image] of CARDS) {
  const data = readFileSync(new URL(`../docs/assets/${image}.avif`, import.meta.url)).toString('base64');
  writeFileSync(new URL(`../docs/assets/downloads/${lang}/${file}.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">`
    + `<style>${STYLE}</style>`
    + `<text class="t" x="${W / 2}" y="20" font-weight="600" text-anchor="middle">${esc(title)}</text>`
    + (CLIP[image] ? `<clipPath id="r"><rect x="${(W - ICON) / 2 + CLIP[image][0]}" y="${TOP + CLIP[image][0]}" width="${ICON - 2 * CLIP[image][0]}" height="${ICON - 2 * CLIP[image][0]}" rx="${CLIP[image][1]}"/></clipPath>` : '')
    + `<image x="${(W - ICON) / 2}" y="${TOP}" width="${ICON}" height="${ICON}"${CLIP[image] ? ' clip-path="url(#r)"' : ''} href="data:image/avif;base64,${data}"/>`
    + `<text class="a" x="${W / 2}" y="${TOP + ICON + 30}" text-anchor="middle">${esc(link)}</text></svg>\n`);
}
