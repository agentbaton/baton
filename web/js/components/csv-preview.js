// CSV/TSV preview: RFC 4180 table, first row as header (like GitHub), rows added 2000 at a time.
const BATCH = 2000;
const NUMBER = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d+)?(?:e[-+]?\d+)?%?$/i;

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function delimiter(text, path) {
  if (/\.tsv$/i.test(path)) return '\t';
  const line = text.slice(0, 4096).split(/\r?\n/, 1)[0];
  let best = ',', most = 0;
  for (const d of [',', ';', '\t', '|']) {
    const count = line.split(d).length - 1;
    if (count > most) { best = d; most = count; }
  }
  return best;
}

export function parseCsv(text, path) {
  const d = delimiter(text, path);
  const rows = [];
  let row = [], cell = '', i = text.charCodeAt(0) === 0xfeff ? 1 : 0, start = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"' && cell === '') {
      start = i;
      for (i++; ; i += 2) {
        const q = text.indexOf('"', i);
        if (q < 0) return { error: 'Unclosed quote on line ' + text.slice(0, start).split('\n').length + '.' };
        cell += text.slice(i, q);
        if (text[q + 1] !== '"') { i = q + 1; break; }
        cell += '"';
        i = q;
      }
      if (cell === '') cell = '\0'; // keeps a quoted empty cell from reopening a quote
    } else if (c === d) {
      row.push(cell === '\0' ? '' : cell); cell = ''; i++;
    } else if (c === '\n' || c === '\r') {
      row.push(cell === '\0' ? '' : cell); rows.push(row); row = []; cell = '';
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      cell = (cell === '\0' ? '' : cell) + c; i++;
    }
  }
  if (cell !== '' || row.length) { row.push(cell === '\0' ? '' : cell); rows.push(row); }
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
