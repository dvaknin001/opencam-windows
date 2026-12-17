import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TakeSession, isoLocal, takeName } from '../lib/core/session.js';
import * as T from '../lib/core/timeline.js';
import * as store from '../lib/store.js';

const info = { startedAt: new Date(2026, 11, 6, 17, 14, 30), movieFile: 'REC_1.mov', wavFile: 'REC_1.WAV', width: 1920, height: 1080, fps: 30, codec: 'h264', droppedFrames: 0, camera: 'Cam', mic: 'Mic', sampleRate: 48000 };

/** Speech from `from` to `to`, silence elsewhere, a level every 50 ms. */
function talk(s, spans, until) {
  for (let t = 0; t < until; t += 0.05) s.addLevel(spans.some(([a, b]) => t >= a && t < b) ? -20 : -70, Math.round(t * 100) / 100);
}

test('Scrap cuts the sentence just said, and again the one before', () => {
  const s = new TakeSession(info);
  talk(s, [[0, 3], [4, 7], [8, 11]], 11.2);
  assert.ok(s.scrap(11.2));
  const m = s.marks[0];
  assert.equal(m.type, 'cut');
  assert.equal(m.reason, 'scrap');
  assert.ok(m.start > 7 && m.start <= 8.05, `starts after the pause: ${m.start}`);
  assert.ok(s.scrap(11.3));
  assert.equal(s.marks.length, 1, 'pressing again makes the same cut longer');
  assert.ok(s.marks[0].start > 3 && s.marks[0].start <= 4.05);
});

test('Pauses are left out, mutes and marks are kept, as recorder.take/1', () => {
  const s = new TakeSession(info, { path: null, title: 'S', lines: ['One.', 'Two.'] });
  s.keeper(1);
  s.markIn(2); s.markOut(3);
  s.setMuted(true, 4); s.setMuted(false, 5);
  s.pause(6); s.resume(6);
  s.moved(1, 7);
  const t = s.take(8);
  assert.equal(t.schema, 'recorder.take/1');
  assert.equal(t.duration_s, 8);
  assert.deepEqual(t.mutes, [{ start: 4, end: 5 }]);
  assert.equal(t.marks.length, 2);
  assert.deepEqual(t.line_times, [{ line: 0, at: 0 }, { line: 1, at: 7 }]);
  assert.equal(t.segments.length, 2);
  assert.match(t.started_at, /^2026-12-06T17:14:30([+-]\d\d:\d\d|Z)$/);
  assert.equal(takeName(info.startedAt), 'REC_20261206_171430');
  assert.equal(isoLocal(new Date(0)).length >= 20, true);
});

test('Undo takes the last mark away, or the open In', () => {
  const s = new TakeSession(info);
  s.keeper(1);
  s.markIn(2);
  assert.ok(s.undo());
  assert.equal(s.cutIn, null);
  assert.equal(s.marks.length, 1);
  const saved = s.saved;
  s.keeper(3);
  s.saved = saved;
  assert.equal(s.marks.length, 1);
});

test('A timeline from the marks, and what plays', () => {
  const t = T.fromRecording({ marks: [{ type: 'cut', start: 2, end: 4, reason: 'scrap' }, { type: 'keeper', at: 5 }], removed_marks: [{ type: 'cut', start: 6, end: 7, reason: 'manual' }] });
  assert.equal(t.cuts.length, 2);
  assert.equal(t.cuts[0].why, 'Scrap');
  assert.equal(t.cuts[1].on, false);
  assert.deepEqual(t.stars, [5]);
  for (const key of ['cuts', 'splits', 'quiet', 'stars', 'voiceOn', 'pictureOn', 'volume', 'clean']) assert.ok(key in t, `${key} is there for a Mac to read`);
  assert.deepEqual(T.kept(t, 10), [{ start: 0, end: 2 }, { start: 4, end: 10 }]);
  assert.equal(T.editedLength(t, 10), 8);
  const ax = T.axis(t, 10, true);
  assert.equal(ax.total, 8);
  assert.equal(ax.toView(5), 3);
  assert.equal(ax.toRecording(3), 5);
});

test('Undo and redo keep whole timelines', () => {
  const edit = { timeline: T.normalize({}) };
  T.step(edit, 'Cut');
  T.addCut(edit.timeline, 1, 2, 'Cut', 10);
  assert.equal(edit.timeline.cuts.length, 1);
  assert.equal(T.undo(edit), 'Cut');
  assert.equal(edit.timeline.cuts.length, 0);
  assert.equal(T.redo(edit), 'Cut');
  assert.equal(edit.timeline.cuts.length, 1);
});

test('Clean up finds a pause, a hum and a line said twice', () => {
  const rate = 50;
  const peaks = Array.from({ length: 20 * rate }, (_, i) => (i / rate > 6 && i / rate < 9 ? 0.001 : 0.5));
  const w = (text, start, end) => ({ text, start, end });
  const words = [
    w('So', 0, 0.3), w('today', 0.35, 0.8), w('we', 0.85, 1), w('talk', 1.05, 1.4), w('about', 1.45, 1.8), w('coffee', 1.85, 2.4),
    w('um', 3, 3.3),
    w('So', 4, 4.3), w('today', 4.35, 4.8), w('we', 4.85, 5), w('talk', 5.05, 5.4), w('about', 5.45, 5.8), w('coffee.', 5.85, 6),
    w('Great', 9.2, 9.6),
  ];
  const t = T.normalize({});
  const found = T.suggestions(t, 20, { peaks, rate, words });
  const kinds = found.map((f) => f.why);
  assert.ok(kinds.includes('Pause'), kinds.join());
  assert.ok(kinds.includes('Filler'), kinds.join());
  assert.ok(kinds.includes('Repeat'), kinds.join());
  assert.ok(found.every((f) => f.on === false && f.hint), 'only suggestions until the person cuts them');
  const repeat = found.find((f) => f.why === 'Repeat');
  assert.ok(repeat.start === 0 && repeat.end === 4, `the first try goes: ${repeat.start}-${repeat.end}`);
});

test('The word fingerprint is the Mac one', () => {
  // FNV-1a 64 of "a b", as Edit.Finds.fingerprint gives it.
  assert.equal(T.fingerprintWords(['a', 'b']), 'e63f991904833892');
  assert.equal(T.fingerprintWords([]), 'cbf29ce484222325');
});

test('Take documents: journal, never a newer schema, exports named and numbered', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opencam-test-'));
  try {
    store.ensureRoot(root);
    const dir = store.projectDir(root, 'Course');
    store.createProject(dir, 'Course');
    store.updateTake(dir, 'REC_1', (d) => { d.id = 'REC_1'; d.recording = { duration_s: 3 }; });
    assert.equal(store.readTake(dir, 'REC_1').recording.duration_s, 3);
    // A whole journal newer than the file wins.
    fs.writeFileSync(store.takeFile(dir, 'REC_1') + '.journal', JSON.stringify({ schema: store.TAKE_SCHEMA, id: 'REC_1', recording: { duration_s: 4 } }));
    assert.equal(store.readTake(dir, 'REC_1').recording.duration_s, 4);
    fs.rmSync(store.takeFile(dir, 'REC_1') + '.journal');
    fs.writeFileSync(store.takeFile(dir, 'REC_2'), JSON.stringify({ schema: 'freethecam.take/9', id: 'REC_2' }));
    assert.throws(() => store.readTake(dir, 'REC_2'), /newer version/);
    fs.mkdirSync(path.join(dir, 'exports'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'exports', 'REC_1_edit_v2 - Old.mp4'), '');
    fs.writeFileSync(path.join(dir, 'exports', 'REC_12_edit_v7.mp4'), '');
    assert.equal(path.basename(store.exportName(dir, 'REC_1', 'edit', 'My: Title', '.mp4')), 'REC_1_edit_v3 - My Title.mp4');
    assert.equal(path.basename(store.exportName(dir, 'REC_1', 'edit', 'REC_1', '.mp4')), 'REC_1_edit_v3.mp4');
    const projects = store.listProjects(root);
    assert.equal(projects[0].name, 'Unsorted');
    assert.equal(projects[1].name, 'Course');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Fingerprint: size, first megabyte and last', () => {
  const f = path.join(os.tmpdir(), `fp-${process.pid}.bin`);
  fs.writeFileSync(f, Buffer.from('hello'));
  try {
    const { bytes, fingerprint } = store.fingerprint(f);
    assert.equal(bytes, 5);
    // A file smaller than a megabyte counts twice: sha256("5" + "hello" + "hello").
    assert.equal(fingerprint, '536c6b3f89e47523b5a0212c9d83d80642920ebf863f8a6d8737de18aeda0b96');
  } finally { fs.rmSync(f); }
});
