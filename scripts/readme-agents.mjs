#!/usr/bin/env node
// Builds docs/assets/agents/works-with.svg (README "Works with" row) from the App's runtime icons.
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
const CELL = 104, ICON = 44, WIDTH = CELL * AGENTS.length, HEIGHT = 128;
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const STYLE = `.n{fill:#1f2328}.h{fill:#59636e}.m{fill:#000}.m [stroke]{stroke:#000}`
  + `@media (prefers-color-scheme: dark){.n{fill:#f0f6fc}.h{fill:#9198a1}.m{fill:#fff}.m [stroke]{stroke:#fff}}`;

function icon(file, i, mono) {
  let svg = read(`web/public/assets/${file}.svg`).trim().replace(/^<svg[^>]*>/, tag => tag.replace(/ (width|height)="[^"]*"/g, ''));
  // Ids must stay unique once nine icons share one document.
  svg = svg.replace(/id="([^"]+)"/g, `id="a${i}-$1"`).replace(/(url\(#|href="#)([^)"]+)/g, `$1a${i}-$2`);
  if (mono) svg = svg.replace(/ fill="#BABBBC"/g, '').replace(/^<svg /, '<svg class="m" ');
  const x = i * CELL + (CELL - ICON) / 2;
  return svg.replace(/^<svg /, `<svg x="${x}" y="38" width="${ICON}" height="${ICON}" `);
}

const parts = AGENTS.map(([name, file, mono], i) => icon(file, i, mono)
  + `<text class="n" x="${i * CELL + CELL / 2}" y="106" font-size="13" text-anchor="middle">${name}</text>`);
writeFileSync(new URL('docs/assets/agents/works-with.svg', root),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" font-family="${FONT}">`
  + `<style>${STYLE}</style>`
  + `<text class="h" x="${WIDTH / 2}" y="14" font-size="11" font-weight="600" letter-spacing="1.6" text-anchor="middle">WORKS WITH</text>`
  + parts.join('') + '</svg>\n');
