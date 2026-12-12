// CSV/TSV preview: RFC 4180 table, first row as header (like GitHub), rows added 2000 at a time.
import { t } from '../i18n/index.js';
const BATCH = 2000;
const NUMBER = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d+)?(?:e[-+]?\d+)?%?$/i;

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function delimiter(text, path) {
  if (/\.tsv$/i.test(path)) return '\t';
  const line = text.slice(0, 4096).split(/\r?\n/, 1)[0].replace(/(^|[,;\t|])"(?:[^"]|"")*"/g, '$1');
  let best = ',', most = 0;
  for (const d of [',', ';', '\t', '|']) {
    const count = line.split(d).length - 1;
    if (count > most) { best = d; most = count; }
  }
  return best;
}

export function parseCsv(text, path, truncated) {
  // One cell per pass, unquoted text sliced at once (as d3-dsv); text after a closing quote is kept.
  const D = delimiter(text, path).charCodeAt(0);
  const n = text.length, rows = [];
  let row = [], i = text.charCodeAt(0) === 0xfeff ? 1 : 0, c = 10;
  while (i < n) {
    let cell = '';
    const at = i;
    if (text.charCodeAt(i) === 34) {
      const start = i++;
      for (;;) {
        const q = text.indexOf('"', i);
        // A cut file may end inside a quoted cell: drop that last record.
        if (q < 0 && truncated) return { rows };
        if (q < 0) return { error: t('csv.unclosedQuote', { line: text.slice(0, start).split('\n').length }) };
        cell += text.slice(i, q);
        i = q + 1;
        if (text.charCodeAt(i) !== 34) break;
        cell += '"';
        i++;
      }
    }
    let j = i;
    while (j < n && (c = text.charCodeAt(j)) !== D && c !== 10 && c !== 13) j++;
    row.push(cell + text.slice(i, j));
    i = j + 1;
    if (j >= n) c = 10;
    if (c === D) continue;
    if (c === 13 && text.charCodeAt(i) === 10) i++;
    if (row.length > 1 || j > at) rows.push(row); // blank lines are skipped
    row = [];
  }
  if (c === D) rows.push([...row, '']);
  return { rows };
}

export function renderCsv(host, scroller, rows, note) {
  const width = rows.reduce((max, r) => Math.max(max, r.length), 0);
  const body = rows.slice(1);
  const numeric = Array.from({ length: width }, (_, c) => {
    let seen = false;
    for (let r = 0; r < Math.min(body.length, BATCH); r++) {
      const v = (body[r][c] || '').trim();
      if (!v) continue;
      if (!NUMBER.test(v)) return false;
      seen = true;
    }
    return seen;
  });
  const cells = (r, tag) => Array.from({ length: width }, (_, c) =>
    '<' + tag + (numeric[c] ? ' class="num"' : '') + '>' + esc(r[c] || '') + '</' + tag + '>').join('');
  host.innerHTML = (note ? '<div class="git-diff-warning">' + esc(note) + '</div>' : '')
    + '<table class="csv-table"><thead><tr><th class="csv-num"></th>' + cells(rows[0] || [], 'th')
    + '</tr></thead><tbody></tbody></table><div class="csv-more"></div>';
  const tbody = host.querySelector('tbody');
  const more = host.querySelector('.csv-more');
  let shown = 0;
  const add = () => {
    const end = Math.min(body.length, shown + BATCH);
    let html = '';
    for (; shown < end; shown++) html += '<tr><td class="csv-num">' + (shown + 2) + '</td>' + cells(body[shown], 'td') + '</tr>';
    tbody.insertAdjacentHTML('beforeend', html);
    if (shown >= body.length) observer.disconnect();
  };
  const observer = new IntersectionObserver(entries => {
    if (!more.isConnected) return observer.disconnect();
    if (entries.some(e => e.isIntersecting)) add();
  }, { root: scroller, rootMargin: '0px 0px 600px 0px' });
  add();
  if (shown < body.length) observer.observe(more);
}
