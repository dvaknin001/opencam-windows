// The take in progress: pauses, mutes, marks and script lines. A port of Sources/Capture/TakeSession.swift.
// Pure model, no clock of its own: every `at` / `now` is seconds in the recording, pauses left out.
// Runs in the window and in the tests.

export const SILENCE_DB = -45;
/** A gap followed by less sound than this is still "now": the click of the X key is not a sentence. */
const MIN_SPEECH = 0.2;
export const SHORTEST_CUT = 0.1;

/** How Scrap finds the start of the sentence, in seconds. */
export const scrapRule = (o = {}) => ({ window: 30, fallback: 10, gap: 0.5, ...o });

const middle = (w) => (w.start + w.end) / 2;

export class TakeSession {
  /**
   * @param {object} info  startedAt (Date), movieFile, wavFile, width, height, fps, codec, droppedFrames, camera, mic, sampleRate
   * @param {{path:string|null,title:string,lines:string[]}|null} script
   */
  constructor(info, script = null, line = 0, muted = false) {
    this.info = info;
    this.script = script ? { path: script.path ?? null, title: script.title, lines: [...script.lines] } : null;
    this.shown = script ? [...script.lines] : [];
    this.numbers = this.shown.map((_, i) => [i]);
    this.currentLine = line >= 0 && line < this.numbers.length ? line : null;
    this.marks = [];
    this.splits = [];
    this.removed = [];
    this.removedSplits = [];
    this.lineTimes = [];
    this.cutIn = null;
    this.segments = [];
    this.segmentStart = 0;
    this.segmentFirstLine = this.currentLine;
    this.mutes = [];
    this.muteStart = muted ? 0 : null;
    this.marksWhenCutOpened = 0;
    this.levels = [];
    if (this.currentLine !== null) this.lineTimes.push({ line: this.currentLine, at: 0 });
  }

  // Transport

  pause(t) {
    if (this.segmentStart === null) return;
    if (t > this.segmentStart) this.segments.push({ start: this.segmentStart, end: t, first_line: this.segmentFirstLine, last_line: this.currentLine });
    this.segmentStart = null;
  }

  resume(t) {
    if (this.segmentStart !== null) return;
    this.segmentStart = t;
    this.segmentFirstLine = this.currentLine;
    // Lines stepped through while paused were not said; only the one we resume on is.
    if (this.currentLine !== null && this.lineTimes.at(-1)?.line !== this.currentLine) this.lineTimes.push({ line: this.currentLine, at: t });
  }

  get paused() { return this.segmentStart === null; }

  setMuted(muted, t) {
    if (muted) {
      if (this.muteStart === null) this.muteStart = t;
    } else if (this.muteStart !== null) {
      if (t > this.muteStart) this.mutes.push({ start: this.muteStart, end: t });
      this.muteStart = null;
    }
  }

  // Script

  /** The prompter moved. Moves while paused only change which line the next segment starts on. */
  moved(line, t) {
    const number = this.numbers[line]?.at(-1);
    if (number === undefined) return;
    this.currentLine = number;
    if (this.segmentStart !== null) this.lineTimes.push({ line: number, at: t });
  }

  // Marks

  /** Mic level, fed only while the take is rolling, about every 50 ms. */
  addLevel(db, t) { this.levels.push({ t, db }); }

  /** What Scrap would cut now. `again` is the index of the cut it makes longer. */
  scrapSpan(now, rule = scrapRule(), words = []) {
    const i = this.marks.length - 1;
    const last = this.marks[i];
    if (last && last.type === 'cut' && last.reason === 'scrap' && now >= last.end && !this.#saidMore(last.end, now, words)) {
      return { start: this.#uncut(last.start, rule, words) ?? last.start, end: now, again: i };
    }
    return { start: this.#uncut(now, rule, words) ?? now, end: now, again: null };
  }

  /** False when there is nothing left to cut. */
  scrap(now, rule = scrapRule(), words = []) {
    const span = this.scrapSpan(now, rule, words);
    if (span.again !== null) {
      const m = this.marks[span.again];
      if (!(span.start < m.start)) return false;
      this.marks[span.again] = { type: 'cut', start: span.start, end: span.end, reason: 'scrap' };
      return true;
    }
    return this.#addCut(span.start, span.end, 'scrap');
  }

  #saidMore(end, now, words) {
    if (now - end < 1) return false;
    if (!words.length) return this.#sound(end, now) >= 0.5;
    if (words.some((w) => w.start >= end - 0.05)) return true;
    return this.#sound(Math.max(end, now - 1.5), now) >= 0.5 && this.#recent(now - 30).some((l) => l.db < SILENCE_DB);
  }

  #recent(after) {
    const out = [];
    for (let i = this.levels.length - 1; i >= 0 && this.levels[i].t > after; i--) out.push(this.levels[i]);
    return out;
  }

  /** The start of the last sentence before `t` that is not cut yet, going past every cut on the way. null when all of it is cut. */
  #uncut(t, rule, words) {
    const cuts = this.marks.filter((m) => m.type === 'cut');
    let edge = t;
    while (edge > 0.05) {
      const on = cuts.find((c) => c.start < edge && c.end >= edge);
      if (on) { edge = on.start; continue; }
      const from = this.#sentence(edge, rule, words) ?? this.#back(edge, rule, words);
      const before = cuts.filter((c) => c.end < edge);
      const last = before.length ? before.reduce((a, b) => (b.end > a.end ? b : a)) : null;
      if (!last || !(from < last.end)) return from;
      // The sentence runs into a cut: what was said after that cut, if anything was, or on to before it.
      if (this.#sound(last.end, edge) >= 0.5 || words.some((w) => w.start >= last.end - 0.05 && w.end <= edge + 0.05)) return last.end;
      edge = last.start;
    }
    return null;
  }

  /** Any part of it, by hand. */
  cut(start, end) { return end - start >= SHORTEST_CUT && this.#addCut(start, end, 'manual'); }

  /** The sentences from `start` to `now`, as Scrap would cut them. They touch each other. */
  sentences(start, now, rule = scrapRule(), words = []) {
    const out = [];
    let end = now;
    while (end > start && out.length < 60) {
      const from = this.#sentence(end, rule, words) ?? 0;
      out.push([from, end]);
      end = from;
    }
    return out.reverse();
  }

  #sound(start, end) {
    let s = 0;
    for (let i = this.levels.length - 1; i >= 0 && this.levels[i].t > start; i--) {
      const l = this.levels[i];
      if (l.t <= end && l.db >= SILENCE_DB) s += 0.05;
    }
    return s;
  }

  /** Pressing In again moves the in point. */
  markIn(t) { this.cutIn = t; this.marksWhenCutOpened = this.marks.length; }

  markOut(t) {
    if (this.cutIn === null) return false;
    const start = this.cutIn;
    this.cutIn = null;
    return this.#addCut(start, t, 'manual');
  }

  /** Going back to say `target` again: cuts everything since it was first said. */
  retake(line, target, now) {
    if (!(target < line) || !this.numbers[target] || !this.numbers[line]) return false;
    const first = this.lineTimes.find((lt) => this.numbers[target].includes(lt.line));
    if (!first) return false;
    return this.#addCut(first.at, now, 'retake', [first.line, this.numbers[line].at(-1) ?? line]);
  }

  keeper(t) { this.marks.push({ type: 'keeper', at: t }); }

  /** Everything undo can change. */
  get saved() {
    return structuredClone({ marks: this.marks, cutIn: this.cutIn, count: this.marksWhenCutOpened, splits: this.splits, removed: this.removed, removedSplits: this.removedSplits });
  }
  set saved(v) {
    v = structuredClone(v);
    this.marks = v.marks; this.cutIn = v.cutIn; this.marksWhenCutOpened = v.count;
    this.splits = v.splits; this.removed = v.removed; this.removedSplits = v.removedSplits;
  }

  split(t) {
    if (!Number.isFinite(t) || t <= 0 || this.splits.some((s) => Math.abs(s - t) < 0.1)) return false;
    this.splits.push(t);
    this.splits.sort((a, b) => a - b);
    return true;
  }

  /** Removes the latest mark, or cancels an open In if that came last. */
  undo() {
    if (this.cutIn !== null && this.marks.length <= this.marksWhenCutOpened) { this.cutIn = null; return true; }
    return this.marks.pop() !== undefined;
  }

  /** Moves the latest mark by `by` seconds: its start, or its end with `end`. */
  nudge(by, end, now) {
    const i = this.marks.length - 1;
    const m = this.marks[i];
    if (!m) return false;
    if (m.type === 'keeper') { m.at = Math.min(Math.max(m.at + by, 0), now); return true; }
    if (end) m.end = Math.max(m.start + SHORTEST_CUT, Math.min(m.end + by, now));
    else m.start = Math.max(0, Math.min(m.start + by, m.end - SHORTEST_CUT));
    return true;
  }

  #addCut(start, end, reason, lines) {
    if (!(end > start)) return false;
    const m = { type: 'cut', start, end, reason };
    if (lines) m.lines = lines;
    this.marks.push(m);
    return true;
  }

  /** The start of the last sentence: after a pause in the sound, or after the end of one in the words. Whichever is later. */
  #sentence(now, rule, words) {
    const said = [];
    for (const w of words) { if (middle(w) < now) said.push(w); else break; }
    const recent = said.slice(-200);
    let full = null;
    for (let i = 0; i + 1 < recent.length; i++) {
      const next = recent[i + 1];
      if (next.start >= now - rule.window && /[.?!]$/.test(recent[i].text)) full = next.start;
    }
    const found = [this.#pause(now, rule), full].filter((x) => x !== null && x < now - 0.05);
    return found.length ? Math.max(...found) : null;
  }

  /** With no sentence to find, a fixed time. Never half a word. */
  #back(now, rule, words) {
    const start = Math.max(0, now - rule.fallback);
    return words.find((w) => w.start < start && w.end > start)?.start ?? start;
  }

  /** End of the last finished silence, walking back from now. */
  #pause(now, rule) {
    const L = this.levels;
    let i = L.length - 1;
    while (i >= 0 && L[i].t >= now) i--;
    let next = now;
    let sound = 0;
    while (i >= 0 && L[i].t >= now - rule.window) {
      if (L[i].db >= SILENCE_DB) {
        sound += Math.max(0, next - L[i].t);
        next = L[i].t;
        i--;
        continue;
      }
      let j = i;
      while (j > 0 && L[j - 1].db < SILENCE_DB) j--;
      if (next - L[j].t >= rule.gap - 1e-6 && sound >= MIN_SPEECH - 1e-6) return L[i].t;
      next = L[j].t;
      i = j - 1;
    }
    return null;
  }

  /** The take as it stands at `now`, schema recorder.take/1, with everything still open closed there. Does not change the session. */
  take(now) {
    const r = (t) => (Number.isFinite(t) ? Math.round(Math.min(Math.max(t, 0), now) * 1000) / 1000 : 0);
    const segs = [...this.segments];
    if (this.segmentStart !== null) segs.push({ start: this.segmentStart, end: now, first_line: this.segmentFirstLine, last_line: this.currentLine });
    const quiet = [...this.mutes];
    if (this.muteStart !== null) quiet.push({ start: this.muteStart, end: now });
    const all = [...this.marks];
    if (this.cutIn !== null) all.push({ type: 'cut', start: this.cutIn, end: now, reason: 'manual' });
    const mark = (m) => {
      if (m.type === 'keeper') return { type: 'keeper', at: r(m.at) };
      if (!(r(m.end) > r(m.start))) return null;
      const o = { type: 'cut', start: r(m.start), end: r(m.end), reason: m.reason };
      if (m.lines) o.lines = m.lines;
      return o;
    };
    const take = {
      schema: 'recorder.take/1',
      id: null,
      started_at: isoLocal(this.info.startedAt),
      duration_s: r(now),
      video: {
        file: this.info.movieFile, width: this.info.width, height: this.info.height,
        fps: Number.isFinite(this.info.fps) ? Math.round(this.info.fps * 1000) / 1000 : 0,
        codec: this.info.codec, dropped_frames: this.info.droppedFrames ?? 0,
      },
      audio: { file: this.info.wavFile, device: this.info.mic, sample_rate: this.info.sampleRate },
      camera: this.info.camera,
      script: this.script,
      segments: segs.map((s) => ({ start: r(s.start), end: r(s.end), first_line: s.first_line ?? null, last_line: s.last_line ?? null })).filter((s) => s.end > s.start),
      mutes: quiet.map((s) => ({ start: r(s.start), end: r(s.end) })).filter((s) => s.end > s.start),
      marks: all.map(mark).filter(Boolean),
      line_times: this.lineTimes.map((l) => ({ line: l.line, at: r(l.at) })),
    };
    const splits = this.splits.map(r).filter((s) => s > 0 && s < r(now));
    if (splits.length) take.splits = splits;
    const removed = this.removed.map(mark).filter(Boolean);
    if (removed.length) take.removed_marks = removed;
    if (this.removedSplits.length) take.removed_splits = this.removedSplits.map(r);
    return take;
  }
}

/** ISO 8601 with the local offset and no fractions, as Swift's ISO8601DateFormatter([.withInternetDateTime]) writes it. */
export function isoLocal(date) {
  const d = date instanceof Date ? date : new Date(date);
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const zone = off === 0 ? 'Z' : `${off > 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${zone}`;
}

/** REC_20261206_171430, the take's name from when it started. */
export function takeName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `REC_${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}
