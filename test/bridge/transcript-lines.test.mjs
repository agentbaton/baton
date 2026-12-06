import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { countJsonlLines } from '../../bridge/extract.mjs';
import { transcriptLines } from '../../bridge/watcher.mjs';

test('transcript lines and counts match split, read incrementally', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-')), 'a.jsonl');
  const split = (from) => { const l = fs.readFileSync(file, 'utf8').split('\n'); if (l.at(-1) === '') l.pop(); return { count: l.length, lines: l.slice(from) }; };
  for (const [write, text, from] of [[fs.writeFileSync, '', 0], [fs.appendFileSync, '{"a":"é"}\n\n{"b"', 0], [fs.appendFileSync, ':1}\n', 2], [fs.writeFileSync, 'x\n', 0], [fs.appendFileSync, 'y', 1]]) {
    write(file, text);
    const { count, line } = transcriptLines(file);
    assert.deepEqual({ count, lines: Array.from({ length: Math.max(0, count - from) }, (_, i) => line(from + i)) }, split(from));
    assert.equal(countJsonlLines(file), split(0).count);
  }
});
