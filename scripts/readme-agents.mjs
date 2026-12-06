#!/usr/bin/env node
// Builds docs/assets/agents/works-with.svg (README "Works with" row) and its two-row (4 + 5) phone version
// works-with-mobile.svg from the App's runtime icons.
// One file themed by its own CSS, like docs/assets/showcase/tools-desktop.svg.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
// Short names sit beside the long ones, so equal cells still leave room between labels.
const AGENTS = [
  ['Claude Code', 'claude-code'], ['Codex', 'codex', 'mono'], ['DeepSeek Harness', 'runtime-dsh'],
  ['Kiro', 'runtime-kiro'], ['Antigravity', 'runtime-agy'], ['Pi', 'runtime-pi'],
  ['OpenCode', 'runtime-opencode', 'mono'], ['Hermes', 'runtime-hermes', 'mono'], ['Grok Build', 'runtime-grok', 'mono'],
];
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const STYLE = `.n{fill:#1f2328}.h{fill:#59636e}.m{fill:#000}.m [stroke]{stroke:#000}`
  + `@media (prefers-color-scheme: dark){.n{fill:#f0f6fc}.h{fill:#9198a1}.m{fill:#fff}.m [stroke]{stroke:#fff}}`;

function icon(file, i, mono, x, y, size) {
  let svg = read(`web/public/assets/${file}.svg`).trim().replace(/^<svg[^>]*>/, tag => tag.replace(/ (width|height)="[^"]*"/g, ''));
  // Ids must stay unique once nine icons share one document.
  svg = svg.replace(/id="([^"]+)"/g, `id="a${i}-$1"`).replace(/(url\(#|href="#)([^)"]+)/g, `$1a${i}-$2`);
  if (mono) svg = svg.replace(/ fill="#BABBBC"/g, '').replace(/^<svg /, '<svg class="m" ');
  return svg.replace(/^<svg /, `<svg x="${x}" y="${y}" width="${size}" height="${size}" `);
}

// `rows`: icons per row; each row splits `width` into equal cells.
function build(file, rows, width, { icon: size = 44, font = 13, title = 11 } = {}) {
  const row = size + 46, height = 38 + row * rows.length;
  let i = 0;
  const parts = rows.flatMap((count, r) => Array.from({ length: count }, (_, c) => {
    const [name, svg, mono] = AGENTS[i], cell = width / count, left = c * cell, top = r * row;
    return icon(svg, i++, mono, left + (cell - size) / 2, top + 38, size)
      + `<text class="n" x="${left + cell / 2}" y="${top + 62 + size}" font-size="${font}" text-anchor="middle">${name}</text>`;
  }));
  writeFileSync(new URL(`docs/assets/agents/${file}`, root),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}">`
    + `<style>${STYLE}</style>`
    + `<text class="h" x="${width / 2}" y="14" font-size="${title}" font-weight="600" letter-spacing="1.6" text-anchor="middle">WORKS WITH</text>`
    + parts.join('') + '</svg>\n');
}

build('works-with.svg', [AGENTS.length], 936);
build('works-with-mobile.svg', [4, 5], 460, { icon: 48, font: 14, title: 13 });
