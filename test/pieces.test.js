import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../lib/core/timeline.js';
import { recordings, pieces, playlist, output, source, audible } from '../lib/core/pieces.js';

test('pieces: kept stretches, a part added at a point, and one played in place of a cut', () => {
  const t = T.normalize({ cuts: [
    { start: 2, end: 4, why: 'Cut', on: true },
    { start: 6, end: 6, why: 'Added', on: true, fill: { file: '.', parts: [{ start: 0, end: 1 }] } },
    { start: 8, end: 9, why: 'Recorded over', on: true, fill: { file: 'REC_2.mov', parts: [{ start: 0, end: 3 }] } },
  ] });
  const ps = pieces(t, 10, new Set(['REC_2.mov']));
  assert.deepEqual(ps.map((p) => [p.span.start, p.span.end, !!p.fill]), [[0, 2, false], [4, 6, false], [6, 6, true], [6, 8, false], [8, 9, true], [9, 10, false]]);
  const plan = playlist(t, recordings('REC_1', 10), new Set(['REC_2.mov']));
  assert.equal(plan.length, 2 + 2 + 1 + 2 + 3 + 1);
  assert.deepEqual(plan.segments.map((s) => s.file), ['REC_1.mov', 'REC_1.mov', 'REC_1.mov', 'REC_1.mov', 'REC_2.mov', 'REC_1.mov']);
  assert.equal(output(5, ps), 3);
  assert.equal(output(9.5, ps), 2 + 2 + 1 + 2 + 3 + 0.5);
  assert.equal(source(1, ps), 1);
});

test('a continued recording plays after the take, as one', () => {
  const t = T.normalize({ cuts: [{ start: 9, end: 11, why: 'Cut', on: true }] });
  const recs = recordings('REC_1', 10, [{ file: 'REC_3.mov', length: 5 }]);
  const plan = playlist(t, recs);
  assert.deepEqual(plan.segments.map((s) => [s.file, s.from, s.to]), [['REC_1.mov', 0, 9], ['REC_3.mov', 1, 5]]);
  assert.equal(plan.length, 13);
});

test('the voice is heard where it is not silenced', () => {
  const t = T.normalize({ quiet: [{ start: 1, end: 2 }], cuts: [{ start: 3, end: 4, why: 'Cut', on: true }] });
  const ps = pieces(t, 5);
  assert.deepEqual(audible(t, ps, 5), [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 3, end: 4 }]);
});
