#!/usr/bin/env node
// Builds docs/assets/compare/compare-<lang>.svg and its phone version compare-<lang>-mobile.svg
// (README comparison table) for every README language from the homepage's compare-data.json:
//   node scripts/readme-compare.mjs <compare-data.json>
import { readFileSync } from 'node:fs';
import { LANGS, esc, svg, textW, write } from './readme-svg.mjs';

const [dataPath] = process.argv.slice(2);
if (!dataPath) throw new Error('usage: readme-compare.mjs <compare-data.json>');
const data = JSON.parse(readFileSync(dataPath, 'utf8'));
// README rows, by the homepage's English row names.
const ROWS = ['Live session sync', 'Auto-discovers all sessions', 'Phone ⇄ computer handoff', 'Approvals on the phone',
  'Push notifications', 'File preview', 'Localhost preview', 'End-to-end encryption', 'No sign-up', 'App size (macOS)'];
const CORNER = { zh: '功能', en: 'Feature', es: 'Función' };
const LEGEND = {
  zh: ['支持', '部分支持', '不支持'], en: ['Supported', 'Partly supported', 'Not supported'], es: ['Compatible', 'Parcial', 'No compatible'],
};
// The homepage has no Spanish; README-only labels.
const ES = {
  'Live session sync': 'Sessions en directo', 'Auto-discovers all sessions': 'Detecta todas las Sessions',
  'Phone ⇄ computer handoff': 'Relevo móvil ⇄ ordenador', 'Approvals on the phone': 'Aprobaciones en el móvil',
  'Push notifications': 'Notificaciones push', 'File preview': 'Vista previa de archivos',
  'Localhost preview': 'Vista previa de localhost', 'End-to-end encryption': 'Cifrado de extremo a extremo',
  'No sign-up': 'Sin registro', 'App size (macOS)': 'Tamaño de la App (macOS)',
};
const rows = lang => ROWS.map(en => {
  const row = data.rows.find(r => r[1].replace(/​/g, '') === en);
  if (!row) throw new Error(`row not found: ${en}`);
  return { label: lang === 'es' ? ES[en] : row[lang === 'zh' ? 0 : 1], cells: row[2] };
});
// Chinese breaks only where the homepage label has a zero-width space; other text at spaces, greedily.
function wrap(lang, label, max, size) {
  const flat = label.replace(/​/g, '');
  if (textW(flat, size) <= max) return [flat];
  if (lang === 'zh') return label.split('​').filter(Boolean);
  const lines = [];
  for (const word of flat.split(' ')) {
    const last = lines.length && `${lines[lines.length - 1]} ${word}`;
    if (last && textW(last, size) <= max) lines[lines.length - 1] = last;
    else lines.push(word);
  }
  return lines;
}

const STYLE = `.t{fill:#1f2328}.h{fill:#59636e}.l{stroke:#d1d9e0}.c{fill:#f6f8fa;stroke:#d1d9e0}.b{fill:#0969da;fill-opacity:.07;stroke:#0969da;stroke-opacity:.45}`
  + `.y{fill:#1a7f37}.p{fill:#bf8700}.n{fill:#8c959f}`
  + `@media (prefers-color-scheme: dark){.t{fill:#f0f6fc}.h{fill:#9198a1}.l{stroke:#3d444d}.c{fill:#151b23;stroke:#3d444d}`
  + `.b{fill:#4493f8;fill-opacity:.12;stroke:#4493f8;stroke-opacity:.5}.y{fill:#3fb950}.p{fill:#d29922}.n{fill:#6e7681}}`;
const MARK = {
  y: 'M10 1a9 9 0 1 0 0 18a9 9 0 0 0 0-18zm4.9 6.2l-1.4-1.4-5 5.2-2-2-1.4 1.4 3.4 3.4z',
  p: 'M10 1a9 9 0 1 0 0 18a9 9 0 0 0 0-18zm0 2v14a7 7 0 0 1 0-14z',
  n: 'M10 1a9 9 0 1 0 0 18a9 9 0 0 0 0-18zm0 2a7 7 0 1 1 0 14a7 7 0 0 1 0-14z',
};
const mark = (kind, cx, cy, size) =>
  `<path class="${kind}" fill-rule="evenodd" transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 20})" d="${MARK[kind]}"/>`;

function build(lang, file, o) {
  const rowsOf = rows(lang), cols = data.names.length, colW = (o.width - o.label) / cols;
  const head = o.head, top = head + rowsOf.length * o.row, height = top + o.legend;
  const x = c => o.label + colW * c + colW / 2;
  const out = [`<rect class="c" x=".5" y=".5" width="${o.width - 1}" height="${top - 1}" rx="12"/>`,
    `<rect class="b" x="${o.label + 3}" y="4" width="${colW - 6}" height="${top - 8}" rx="9"/>`];
  out.push(`<text class="h" x="${o.pad}" y="${head / 2 + 5}" font-size="${o.font}" font-weight="600">${CORNER[lang]}</text>`);
  data.names.forEach((name, c) => out.push(`<text class="${c ? 'h' : 't'}" x="${x(c)}" y="${head / 2 + 5}" font-size="${c ? o.font : o.font + 1}" font-weight="600" text-anchor="middle">${name}</text>`));
  rowsOf.forEach(({ label, cells }, r) => {
    const y = head + r * o.row, mid = y + o.row / 2;
    out.push(`<line class="l" x1="1" x2="${o.width - 1}" y1="${y}" y2="${y}"/>`);
    // A label that needs three lines gets a smaller font.
    let size = o.font, lines = wrap(lang, label, o.label - o.pad - 4, size);
    if (lines.length > 2) lines = wrap(lang, label, o.label - o.pad - 4, size -= 1.5);
    lines.forEach((text, i) => out.push(`<text class="t" x="${o.pad}" y="${mid + 5 + (i - (lines.length - 1) / 2) * (size + 2.5)}" font-size="${size}">${esc(text)}</text>`));
    cells.forEach((cell, c) => out.push(cell[0] === 'v'
      ? `<text class="${c ? 'h' : 't'}" x="${x(c)}" y="${mid + 5}" font-size="${c ? o.font - 1 : o.font}" font-weight="${c ? 500 : 700}" text-anchor="middle">${cell[1]}</text>`
      : mark(cell[0], x(c), mid, o.mark)));
  });
  // Left-aligned with the note below the image.
  const size = o.font - 1, gap = 24, items = LEGEND[lang].map(t => 19 + textW(t, size));
  let lx = 0;
  ['y', 'p', 'n'].forEach((kind, i) => {
    out.push(mark(kind, lx + 7, top + o.legend / 2 + 2, 14), `<text class="h" x="${lx + 19}" y="${top + o.legend / 2 + 6}" font-size="${size}">${LEGEND[lang][i]}</text>`);
    lx += items[i] + gap;
  });
  write(`docs/assets/compare/${file}`, svg(o.width, height, STYLE, out.join('')));
}

for (const lang of LANGS) {
  build(lang, `compare-${lang}.svg`, { width: 936, label: 216, pad: 22, head: 50, row: 44, font: 15, mark: 20, legend: 40 });
  build(lang, `compare-${lang}-mobile.svg`, { width: 460, label: 112, pad: 12, head: 42, row: 44, font: 13, mark: 18, legend: 36 });
}
