#!/usr/bin/env node
// Builds docs/assets/compare/compare-<lang>.svg and its phone version compare-<lang>-mobile.svg
// (README comparison table) from the homepage's compare-data.json:
//   node scripts/readme-compare.mjs <compare-data.json> [zh|en]
// One file themed by its own CSS, like docs/assets/agents/works-with.svg.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [dataPath, lang = 'zh'] = process.argv.slice(2);
if (!dataPath) throw new Error('usage: readme-compare.mjs <compare-data.json> [zh|en]');
const data = JSON.parse(readFileSync(dataPath, 'utf8'));
// README rows, by the homepage's English row names.
const ROWS = ['Live session sync', 'Auto-discovers all sessions', 'Phone ⇄ computer handoff', 'Approvals on the phone',
  'Push notifications', 'File preview', 'Localhost preview', 'End-to-end encryption', 'No sign-up', 'App size (macOS)'];
const LEGEND = { zh: ['支持', '部分支持', '不支持'], en: ['Supported', 'Partly supported', 'Not supported'] }[lang];
const rows = ROWS.map(en => {
  const row = data.rows.find(r => r[1].replace(/​/g, '') === en);
  if (!row) throw new Error(`row not found: ${en}`);
  return { label: row[lang === 'zh' ? 0 : 1], cells: row[2] };
});

const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
const STYLE = `.t{fill:#1f2328}.h{fill:#59636e}.l{stroke:#d1d9e0}.c{fill:#f6f8fa;stroke:#d1d9e0}.b{fill:#0969da;fill-opacity:.07;stroke:#0969da;stroke-opacity:.45}`
  + `.y{fill:#1a7f37}.p{fill:#bf8700}.n{fill:#8c959f}`
  + `@media (prefers-color-scheme: dark){.t{fill:#f0f6fc}.h{fill:#9198a1}.l{stroke:#3d444d}.c{fill:#151b23;stroke:#3d444d}`
  + `.b{fill:#4493f8;fill-opacity:.12;stroke:#4493f8;stroke-opacity:.5}.y{fill:#3fb950}.p{fill:#d29922}.n{fill:#6e7681}}`;
const MARK = {
  y: 'M10 1a9 9 0 1 0 0 18a9 9 0 0 0 0-18zm4.9 6.2l-1.4-1.4-5 5.2-2-2-1.4 1.4 3.4 3.4z',
  p: 'M10 1a9 9 0 1 0 0 18a9 9 0 0 0 0-18zm0 2v14a7 7 0 0 1 0-14z',
  n: 'M10 1a9 9 0 1 0 0 18a9 9 0 0 0 0-18zm0 2a7 7 0 1 1 0 14a7 7 0 0 1 0-14z',
};
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const mark = (kind, cx, cy, size) =>
  `<path class="${kind}" fill-rule="evenodd" transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 20})" d="${MARK[kind]}"/>`;

function build(file, o) {
  const cols = data.names.length, colW = (o.width - o.label) / cols;
  const head = o.head, top = head + rows.length * o.row, height = top + o.legend;
  const x = c => o.label + colW * c + colW / 2;
  const out = [`<rect class="c" x=".5" y=".5" width="${o.width - 1}" height="${top - 1}" rx="12"/>`,
    `<rect class="b" x="${o.label + 3}" y="4" width="${colW - 6}" height="${top - 8}" rx="9"/>`];
  data.names.forEach((name, c) => out.push(`<text class="${c ? 'h' : 't'}" x="${x(c)}" y="${head / 2 + 5}" font-size="${c ? o.font : o.font + 1}" font-weight="600" text-anchor="middle">${name}</text>`));
  rows.forEach(({ label, cells }, r) => {
    const y = head + r * o.row, mid = y + o.row / 2;
    out.push(`<line class="l" x1="1" x2="${o.width - 1}" y1="${y}" y2="${y}"/>`);
    // A zero-width space in the homepage label marks where the phone version may break it.
    const lines = o.wrap && label.includes('​') ? label.split('​') : [label.replace(/​/g, '')];
    lines.forEach((text, i) => out.push(`<text class="t" x="${o.pad}" y="${mid + 5 + (i - (lines.length - 1) / 2) * (o.font + 3)}" font-size="${o.font}">${esc(text)}</text>`));
    cells.forEach((cell, c) => out.push(cell[0] === 'v'
      ? `<text class="${c ? 'h' : 't'}" x="${x(c)}" y="${mid + 5}" font-size="${c ? o.font - 1 : o.font}" font-weight="${c ? 500 : 700}" text-anchor="middle">${cell[1]}</text>`
      : mark(cell[0], x(c), mid, o.mark)));
  });
  // Text widths are estimated (CJK ≈ 1 em, Latin ≈ 0.55 em), enough to space three short items evenly.
  const size = o.font - 1, gap = 28, textW = t => [...t].reduce((w, ch) => w + (ch > '\u2e80' ? size : size * 0.55), 0);
  const items = LEGEND.map(t => 19 + textW(t)), total = items.reduce((a, b) => a + b) + gap * 2;
  let lx = o.width / 2 - total / 2;
  ['y', 'p', 'n'].forEach((kind, i) => {
    out.push(mark(kind, lx + 7, top + o.legend / 2 + 2, 14), `<text class="h" x="${lx + 19}" y="${top + o.legend / 2 + 6}" font-size="${size}">${LEGEND[i]}</text>`);
    lx += items[i] + gap;
  });
  mkdirSync(new URL('../docs/assets/compare/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`../docs/assets/compare/${file}`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${o.width} ${height}" width="${o.width}" height="${height}" font-family="${FONT}">`
    + `<style>${STYLE}</style>${out.join('')}</svg>\n`);
}

build(`compare-${lang}.svg`, { width: 936, label: 216, pad: 22, head: 50, row: 44, font: 15, mark: 20, legend: 40 });
build(`compare-${lang}-mobile.svg`, { width: 460, label: 112, pad: 12, head: 42, row: 44, font: 13, mark: 18, legend: 36, wrap: true });
