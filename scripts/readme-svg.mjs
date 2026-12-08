// Shared by the README image scripts (readme-agents, readme-compare, readme-downloads). GitHub shows each SVG
// as an <img>, which loads nothing else, so every file carries its own style, themed by prefers-color-scheme.
import { mkdirSync, writeFileSync } from 'node:fs';

export const LANGS = ['zh', 'en', 'es'];
export const README = { zh: 'README.zh-CN.md', en: 'README.md', es: 'README.es-ES.md' };
export const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
export const root = path => new URL(`../${path}`, import.meta.url);
export const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
// Estimated widths (CJK ≈ 1 em, Latin ≈ 0.6 em, bold Latin ≈ 0.65 em, space ≈ 0.3 em): enough to fit and wrap labels.
export const textW = (t, size, bold) =>
  [...t].reduce((w, ch) => w + size * (ch > '⺀' ? 1 : ch === ' ' ? 0.3 : bold ? 0.65 : 0.6), 0);
export const svg = (width, height, style, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}">`
  + `<style>${style}</style>${body}</svg>\n`;

export function write(path, content) {
  mkdirSync(root(path.replace(/[^/]+$/, '')), { recursive: true });
  writeFileSync(root(path), content);
}
