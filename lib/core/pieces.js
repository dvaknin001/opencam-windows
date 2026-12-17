// What plays, piece by piece, and where each piece comes from. A port of Timeline.pieces, Timeline.output and EditMedia's `more`.
// Three kinds of time (docs/ARCHITECTURE.md): recording (the take's own seconds, its continued recordings laid end to end),
// view (the editor's axis) and edited (seconds in the finished video). Runs in the window, the app and the tests.

import { SHORTEST, kept, merged, subtract } from './timeline.js';

/**
 * The take's recordings end to end: the take's own movie, then each in `edit.more`.
 * `own` is its length in seconds. Returns [{ file, offset, length }], `file` a movie name in media/.
 */
export function recordings(id, own, more = []) {
  const out = [{ file: `${id}.mov`, offset: 0, length: own }];
  let at = own;
  for (const m of more ?? []) { out.push({ file: m.file, offset: at, length: m.length }); at += m.length; }
  return out;
}

export const totalLength = (recs) => recs.reduce((s, r) => s + r.length, 0);

const isInsert = (c) => !!c.fill && c.start === c.end;

/** A fill that can play: one in this take, or one in a file that is there. */
function playableFill(cut, length, files) {
  if (cut.on === false || !cut.fill) return null;
  const fill = structuredClone(cut.fill);
  const here = fill.file === '.';
  if (!here && files && !files.has(fill.file)) return null;
  if (here) fill.parts = fill.parts.map((p) => ({ start: p.start, end: Math.min(p.end, length) })).filter((p) => p.end - p.start > 0);
  const len = fill.parts.reduce((s, p) => s + p.end - p.start, 0);
  return len >= SHORTEST ? fill : null;
}

/** Pieces in the order they play: recorded stretches, and parts that play in place of a cut or are added at a point. */
export function pieces(t, length, files = null) {
  const fills = [];
  let end = 0;
  for (const cut of [...t.cuts].sort((a, b) => a.start - b.start)) {
    if (cut.on === false || cut.gone === true) continue;
    const fill = playableFill(cut, length, files);
    if (!fill) continue;
    const flen = fill.parts.reduce((s, p) => s + p.end - p.start, 0);
    if (isInsert(cut)) {
      const at = Math.min(Math.max(cut.start, 0), length);
      fills.push({ span: { start: at, end: at }, length: flen, fill, cut: cut.id });
      continue;
    }
    const span = { start: Math.max(cut.start, end), end: Math.min(cut.end, length) };
    if (span.end - span.start < SHORTEST) continue;
    fills.push({ span, length: flen, fill, cut: cut.id });
    end = span.end;
  }
  const points = [...new Set(fills.filter((f) => f.span.end === f.span.start).map((f) => f.span.start))];
  const main = kept(t, length).flatMap((r) => {
    const at = [r.start, ...points.filter((p) => p > r.start && p < r.end).sort((a, b) => a - b), r.end];
    return at.slice(0, -1).map((s, i) => ({ span: { start: s, end: at[i + 1] }, length: at[i + 1] - s }));
  });
  return [...fills, ...main].sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end);
}

/** Recording time to edited time. Inside a cut it is where the cut closes. */
export function output(t, ps, atEnd = false) {
  let before = 0;
  for (const p of ps) {
    const r = p.span;
    if (t < r.start || (r.end === r.start && t === r.start)) return before;
    if (r.end > r.start && (t < r.end || (atEnd && t === r.end))) return before + (t - r.start) * (p.fill ? p.length / (r.end - r.start) : 1);
    before += p.length;
  }
  return before;
}

/** Edited time to recording time. In an added part, where it was added. */
export function source(e, ps) {
  let at = 0;
  for (const p of ps) {
    if (e < at + p.length) return p.fill ? p.span.start : p.span.start + (e - at);
    at += p.length;
  }
  return ps.at(-1)?.span.end ?? 0;
}

/** Where the voice is heard, as edited times. */
export function audible(t, ps, length) {
  const quiet = merged(t.quiet ?? [], length);
  let at = 0;
  const out = [];
  for (const p of ps) {
    if (p.fill) {
      let from = at;
      for (const part of p.fill.parts) {
        for (const r of subtract(p.fill.file === '.' ? quiet : [], [part])) out.push({ start: from + r.start - part.start, end: from + r.end - part.start });
        from += part.end - part.start;
      }
    } else {
      for (const r of subtract(quiet, [p.span])) out.push({ start: at + r.start - p.span.start, end: at + r.end - p.span.start });
    }
    at += p.length;
  }
  return out;
}

/**
 * Every stretch to read from a file, in the order it plays. Each is
 * { file, from, to, at, rec } : `file` a movie name (or a fill's own name), `from`/`to` seconds in that file,
 * `at` its start in the edited video, `rec` the recording time it came from (null for a part from another file),
 * `here` true when it is this take's own recording, `kind` 'take' | 'part' | 'library' | 'made'.
 */
export function playlist(t, recs, files = null) {
  const length = totalLength(recs);
  const ps = pieces(t, length, files);
  const out = [];
  let at = 0;
  const fromRecording = (start, end) => {
    // A stretch of recording time can run across two recordings.
    for (const r of recs) {
      const a = Math.max(start, r.offset), b = Math.min(end, r.offset + r.length);
      if (b - a < 1e-6) continue;
      out.push({ file: r.file, from: a - r.offset, to: b - r.offset, at, rec: a, here: true, kind: 'take' });
      at += b - a;
    }
  };
  for (const p of ps) {
    if (!p.fill) { fromRecording(p.span.start, p.span.end); continue; }
    const f = p.fill;
    for (const part of f.parts) {
      if (f.file === '.') { fromRecording(part.start, part.end); continue; }
      const kind = f.file.startsWith('library/') ? 'library' : f.file.startsWith('made/') ? 'made' : 'part';
      out.push({ file: f.file, from: part.start, to: part.end, at, rec: null, here: false, kind });
      at += part.end - part.start;
    }
  }
  return { pieces: ps, segments: out, length: at };
}
