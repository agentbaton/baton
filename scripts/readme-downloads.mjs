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
  es: { beta: 'iOS Beta', harmony: 'Instalación' },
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
// Cards show 80–120 px wide (13.5 % of the page, 23 % on a phone), so the text is sized for that. Text too wide
// for the card is scaled down (estimated widths: CJK ≈ 1 em, Latin ≈ 0.6 em).
const SIZES = { t: 21, a: 20 };
const textW = (t, size) => [...t].reduce((w, ch) => w + size * (ch > '\u2e80' ? 1 : ch === ' ' ? 0.3 : 0.6), 0);
const style = (title, link) => {
  const px = (t, cls) => +Math.min(SIZES[cls], SIZES[cls] * (W - 12) / textW(t, SIZES[cls])).toFixed(1);
  return `.t{fill:#1f2328;font-size:${px(title, 't')}px}.a{fill:#0969da;font-size:${px(link, 'a')}px}`
    + `@media (prefers-color-scheme: dark){.t{fill:#f0f6fc}.a{fill:#4493f8}}`;
};
const W = 150, H = 160, ICON = 96, TOP = 34;
// Platform icons are cropped to what they draw (source pixels: x, y, w, h) and sized by eye against the
// QR codes' ~80 px of modules, solid shapes smaller; `r` rounds the HarmonyOS tile out of its white square.
const FIT = {
  harmonyos: { box: [15, 15, 270, 270], size: 70, r: 13 },
  macOS: { box: [15, 8, 266, 291], size: 84 },
  windows: { box: [28, 37, 244, 245], size: 72 },
  linux: { box: [34, 12, 232, 276], size: 76 },
};
const esc = s => s.replace(/&/g, '&amp;');
const cx = W / 2, cy = TOP + ICON / 2;

function media(image, data) {
  const href = `href="data:image/avif;base64,${data}"`, fit = FIT[image];
  // QR codes keep their white margin, rounded so no square corner shows on a dark page.
  if (!fit) return `<clipPath id="r"><rect x="${cx - ICON / 2}" y="${TOP}" width="${ICON}" height="${ICON}" rx="8"/></clipPath>`
    + `<image x="${cx - ICON / 2}" y="${TOP}" width="${ICON}" height="${ICON}" clip-path="url(#r)" ${href}/>`;
  const [x, y, w, h] = fit.box, k = fit.size / Math.max(w, h), dw = w * k, dh = h * k;
  const clip = fit.r ? `<clipPath id="r"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${fit.r / k}"/></clipPath>` : '';
  return `<svg x="${cx - dw / 2}" y="${cy - dh / 2}" width="${dw}" height="${dh}" viewBox="${x} ${y} ${w} ${h}">${clip}`
    + `<image width="300" height="300"${clip ? ' clip-path="url(#r)"' : ''} ${href}/></svg>`;
}

mkdirSync(new URL(`../docs/assets/downloads/${lang}/`, import.meta.url), { recursive: true });
for (const [file, title, link, image] of CARDS) {
  const data = readFileSync(new URL(`../docs/assets/${image}.avif`, import.meta.url)).toString('base64');
  writeFileSync(new URL(`../docs/assets/downloads/${lang}/${file}.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">`
    + `<style>${style(title, link)}</style>`
    + `<text class="t" x="${W / 2}" y="20" font-weight="600" text-anchor="middle">${esc(title)}</text>`
    + media(image, data)
    + `<text class="a" x="${W / 2}" y="${TOP + ICON + 22}" text-anchor="middle">${esc(link)}</text></svg>\n`);
}
