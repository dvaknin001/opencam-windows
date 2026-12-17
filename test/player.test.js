import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../lib/core/timeline.js';
import { Player } from '../renderer/player.js';

/** A video element that only keeps time: no picture, no sound. */
class FakeVideo {
  constructor() { this.src = ''; this.currentTime = 0; this.paused = true; this.ended = false; }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  run(seconds, player, step = 0.02) {
    const seen = [];
    for (let t = 0; t < seconds && !this.paused; t += step) {
      this.currentTime += step;
      player.tick();
      seen.push([this.src, Math.round(this.currentTime * 100) / 100]);
    }
    return seen;
  }
}

test('the editor plays cuts skipped, a part added at a point, and a continued recording', () => {
  const v = new FakeVideo();
  const p = new Player(v, (f) => `media/${f}`);
  const t = T.normalize({ cuts: [
    { start: 2, end: 4, why: 'Cut', on: true },
    { start: 6, end: 6, why: 'Added', on: true, fill: { file: 'REC_2.mov', parts: [{ start: 0, end: 1 }] } },
  ] });
  p.load({ id: 'REC_1', length: 8, more: [{ file: 'REC_3.mov', length: 2 }], timeline: t, files: ['REC_1.mov', 'REC_2.mov', 'REC_3.mov'] });
  assert.equal(p.length, 10);
  let ended = false;
  p.play(() => { ended = true; });
  const seen = v.run(20, p);
  const files = [...new Set(seen.map((s) => s[0]))];
  assert.deepEqual(files, ['media/REC_1.mov', 'media/REC_2.mov', 'media/REC_3.mov']);
  // The cut from 2 to 4 is never shown.
  assert.ok(!seen.some(([f, x]) => f === 'media/REC_1.mov' && x > 2.05 && x < 3.95), 'the cut is skipped');
  // The added part plays at 6, before the rest of the take.
  const i2 = seen.findIndex(([f]) => f === 'media/REC_2.mov');
  assert.ok(Math.abs(seen[i2 - 1][1] - 6) < 0.06, `the part comes at 6, after ${seen[i2 - 1][1]}`);
  assert.ok(ended, 'it stops at the end');
  // 2 + 2 + 1 + 2 + 2 seconds play.
  assert.ok(Math.abs(seen.length * 0.02 - 9) < 0.3, `played ${seen.length * 0.02} s`);
});

test('seeking shows the right recording, and playing from inside a cut goes on after it', () => {
  const v = new FakeVideo();
  const p = new Player(v, (f) => `media/${f}`);
  p.load({ id: 'REC_1', length: 8, more: [{ file: 'REC_3.mov', length: 2 }], timeline: T.normalize({ cuts: [{ start: 2, end: 4, why: 'Cut', on: true }] }), files: ['REC_1.mov', 'REC_3.mov'] });
  p.seek(9);
  assert.equal(v.src, 'media/REC_3.mov');
  assert.equal(p.time, 9);
  p.seek(3);
  p.play();
  assert.equal(v.src, 'media/REC_1.mov');
  assert.ok(Math.abs(v.currentTime - 4) < 0.01, `starts at the end of the cut: ${v.currentTime}`);
});
