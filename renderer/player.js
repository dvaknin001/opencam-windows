// Plays an edit in the editor the way the export makes it: the take's own recording with its cuts skipped, its continued
// recordings after it, and parts from other files where they go (inserts, record over, moved and copied parts).
// One video element; it changes file where the next piece is in another one. The playhead is in recording seconds.

import { playlist, recordings, output } from '../lib/core/pieces.js';

export class Player {
  /** `url(file)` gives a playable address for a file named in the edit, or null when it can't be found. */
  constructor(video, url) {
    this.video = video;
    this.url = url;
    this.recs = [];
    this.timeline = null;
    this.plan = null;
    this.seg = -1;
    this.file = null;
    this.anchor = 0; // the recording time shown while a part from another file plays
  }

  load({ id, length, more, timeline, files }) {
    this.recs = recordings(id, length, more);
    this.files = files;
    this.file = null;
    this.seg = -1;
    this.setTimeline(timeline);
    this.seek(0);
  }

  setTimeline(t) {
    this.timeline = t;
    const files = new Set([...(this.files ?? []), ...t.cuts.filter((c) => c.fill && this.url(c.fill.file)).map((c) => c.fill.file)]);
    this.plan = playlist(t, this.recs, files);
  }

  get length() { return this.recs.reduce((s, r) => s + r.length, 0); }

  get paused() { return this.video.paused; }

  /** Recording seconds. */
  get time() {
    const s = this.plan?.segments[this.seg];
    if (s && !this.video.paused) return s.here ? s.rec + (this.video.currentTime - s.from) : this.anchor;
    const r = this.recs.find((x) => `${x.file}` === this.file);
    return (r?.offset ?? 0) + this.video.currentTime;
  }

  /** Whether what plays now is a part from another file. */
  get inPart() { const s = this.plan?.segments[this.seg]; return !!s && !s.here && !this.video.paused; }

  #show(file, at) {
    if (this.file !== file) {
      const u = this.url(file);
      if (!u) return false;
      this.file = file;
      this.video.src = u;
    }
    this.video.currentTime = Math.max(0, at);
    return true;
  }

  /** Shows the recording at `t`, paused or not. */
  seek(t) {
    t = Math.max(0, Math.min(this.length, t));
    this.seg = -1;
    const r = this.recs.find((x) => t >= x.offset && t < x.offset + x.length) ?? this.recs.at(-1);
    if (r) this.#show(r.file, t - r.offset);
    this.anchor = t;
  }

  /** The piece to play from recording time `t`, by where `t` is in the finished video: a part added at that point comes first. */
  #from(t) {
    const e = output(t, this.plan.pieces);
    const segs = this.plan.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (e < s.at + (s.to - s.from) - 0.02) return { i, at: s.from + Math.max(0, e - s.at) };
    }
    return null;
  }

  play(onEnd) {
    this.onEnd = onEnd;
    if (!this.plan.segments.length) return false;
    let p = this.#from(this.time);
    if (!p) p = { i: 0, at: this.plan.segments[0].from };
    this.#go(p.i, p.at);
    this.video.play().catch(() => {});
    return true;
  }

  pause() {
    const t = this.time;
    this.video.pause();
    this.seg = -1;
    // Paused in a part from another file: show the take where that part goes.
    const s = this.plan?.segments.find((x) => x.here && x.rec <= t && t < x.rec + (x.to - x.from) + 0.05);
    if (!s || this.file !== s.file) this.seek(t);
  }

  #go(i, at) {
    const s = this.plan.segments[i];
    this.seg = i;
    if (s.here) this.anchor = s.rec + (at - s.from);
    if (!this.#show(s.file, at)) return this.#go2(i + 1);
    if (this.video.paused === false) this.video.play().catch(() => {});
    return true;
  }

  #go2(i) {
    const s = this.plan.segments[i];
    if (!s) { this.video.pause(); this.seg = -1; this.onEnd?.(); return false; }
    return this.#go(i, s.from);
  }

  /** Every frame while playing: on to the next piece when this one ends. */
  tick() {
    if (this.video.paused || this.seg < 0) return;
    const segs = this.plan.segments;
    const s = segs[this.seg];
    if (!s) return;
    const local = this.video.currentTime;
    if (local < s.to - 0.03 && !this.video.ended) return;
    const n = segs[this.seg + 1];
    if (!n) { this.video.pause(); this.seg = -1; this.onEnd?.(); return; }
    if (n.file === s.file && Math.abs(n.from - local) < 0.06) { this.seg++; if (n.here) this.anchor = n.rec; return; }
    this.#go(this.seg + 1, n.from);
  }
}
