#!/usr/bin/env node
// Builds docs/assets/agents/works-with-{light,dark}.svg (README "Works with" row) from the App's runtime icons.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
// Short names sit beside the long ones, so equal cells still leave room between labels.
const AGENTS = [
  ['Claude Code', 'claude-code'], ['Codex', 'codex', 'mono'], ['DeepSeek Harness', 'runtime-dsh'],
  ['Kiro', 'runtime-kiro'], ['Antigravity', 'runtime-agy'], ['Pi', 'runtime-pi'],
  ['OpenCode', 'runtime-opencode', 'mono'], ['Hermes', 'runtime-hermes', 'mono'], ['Grok Build', 'runtime-grok', 'mono'],
];
const THEMES = {
  light: { text: '#1f2328', muted: '#59636e', mono: '#000' },
  dark: { text: '#f0f6fc', muted: '#9198a1', mono: '#fff' },
};
const CELL = 104, ICON = 44, WIDTH = CELL * AGENTS.length, HEIGHT = 128;
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;

function icon(file, i, mono, color) {
  let svg = read(`web/public/assets/${file}.svg`).trim().replace(/^<svg[^>]*>/, tag => tag.replace(/ (width|height)="[^"]*"/g, ''));
  // Ids must stay unique once nine icons share one document.
  svg = svg.replace(/id="([^"]+)"/g, `id="a${i}-$1"`).replace(/(url\(#|href="#)([^)"]+)/g, `$1a${i}-$2`);
  if (mono) svg = svg.replaceAll('#BABBBC', color).replace(/^<svg /, `<svg fill="${color}" `);
  const x = i * CELL + (CELL - ICON) / 2;
  return svg.replace(/^<svg /, `<svg x="${x}" y="38" width="${ICON}" height="${ICON}" `);
}

for (const [theme, c] of Object.entries(THEMES)) {
  const parts = AGENTS.map(([name, file, mono], i) => icon(file, i, mono, c.mono)
    + `<text x="${i * CELL + CELL / 2}" y="106" fill="${c.text}" font-size="13" text-anchor="middle">${name}</text>`);
  writeFileSync(new URL(`docs/assets/agents/works-with-${theme}.svg`, root),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" font-family="${FONT}">`
    + `<text x="${WIDTH / 2}" y="14" fill="${c.muted}" font-size="11" font-weight="600" letter-spacing="1.6" text-anchor="middle">WORKS WITH</text>`
    + parts.join('') + '</svg>\n');
}
