#!/usr/bin/env node
// Builds docs/assets/agents/works-with.svg (README "Works with" row) and its 3 × 3 phone version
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
const ICON = 44, ROW = 90;
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const STYLE = `.n{fill:#1f2328}.h{fill:#59636e}.m{fill:#000}.m [stroke]{stroke:#000}`
  + `@media (prefers-color-scheme: dark){.n{fill:#f0f6fc}.h{fill:#9198a1}.m{fill:#fff}.m [stroke]{stroke:#fff}}`;

function icon(file, i, mono, x, y) {
  let svg = read(`web/public/assets/${file}.svg`).trim().replace(/^<svg[^>]*>/, tag => tag.replace(/ (width|height)="[^"]*"/g, ''));
  // Ids must stay unique once nine icons share one document.
  svg = svg.replace(/id="([^"]+)"/g, `id="a${i}-$1"`).replace(/(url\(#|href="#)([^)"]+)/g, `$1a${i}-$2`);
  if (mono) svg = svg.replace(/ fill="#BABBBC"/g, '').replace(/^<svg /, '<svg class="m" ');
  return svg.replace(/^<svg /, `<svg x="${x}" y="${y}" width="${ICON}" height="${ICON}" `);
}

function build(file, cols, cell) {
  const width = cell * cols, height = 128 + ROW * (Math.ceil(AGENTS.length / cols) - 1);
  const parts = AGENTS.map(([name, svg, mono], i) => {
    const left = (i % cols) * cell, top = Math.floor(i / cols) * ROW;
    return icon(svg, i, mono, left + (cell - ICON) / 2, top + 38)
      + `<text class="n" x="${left + cell / 2}" y="${top + 106}" font-size="13" text-anchor="middle">${name}</text>`;
  });
  writeFileSync(new URL(`docs/assets/agents/${file}`, root),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}">`
    + `<style>${STYLE}</style>`
    + `<text class="h" x="${width / 2}" y="14" font-size="11" font-weight="600" letter-spacing="1.6" text-anchor="middle">WORKS WITH</text>`
    + parts.join('') + '</svg>\n');
}

build('works-with.svg', AGENTS.length, 104);
build('works-with-mobile.svg', 3, 124);
