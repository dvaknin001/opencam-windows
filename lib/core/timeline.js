// The edit: cuts, splits, stars and what plays. A port of Sources/Document/Timeline.swift, Edit.swift and Sources/Editing.
// Every time is seconds in the recording, pauses left out. The recording is never changed: an edit is data about it.
// Runs in the window and in the tests.

export const SHORTEST = 0.04;
export const PAUSE = 'Pause';
export const UNDO_DEPTH = 10;

export function uuid() {
  return crypto.randomUUID().toUpperCase(); // as Swift's UUID writes it
}

/** Every key a Mac reader needs is there, and keys this app does not know are kept as they are. */
export function normalize(t = {}) {
  const out = { ...t };
  out.cuts = (t.cuts ?? []).map((c) => ({ id: c.id ?? uuid(), start: c.start, end: c.end, why: c.why ?? 'Cut', on: c.on ?? true, ...c }));
  out.splits = [...(t.splits ?? [])];
  out.quiet = [...(t.quiet ?? [])];
  out.stars = [...(t.stars ?? [])];
  out.voiceOn = t.voiceOn ?? true;
  out.pictureOn = t.pictureOn ?? true;
  out.volume = t.volume ?? 1;
  out.clean = t.clean ?? false;
  return out;
}

const WHY = { scrap: 'Scrap', manual: 'Cut', retake: 'Redone line' };

/** The edit a take starts with: the marks made while it was recorded. */
export function fromRecording(rec) {
  const t = normalize({ splits: [...(rec?.splits ?? [])].sort((a, b) => a - b) });
  for (const m of rec?.marks ?? []) {
    if (m.type === 'cut') t.cuts.push({ id: uuid(), start: m.start, end: m.end, why: WHY[m.reason] ?? 'Cut', on: true });
    else if (m.type === 'keeper') t.stars.push(m.at);
  }
  // Taken away while recording: still there, switched off, so it can be turned back on.
  for (const m of rec?.removed_marks ?? []) {
    if (m.type === 'cut') t.cuts.push({ id: uuid(), start: m.start, end: m.end, why: WHY[m.reason] ?? 'Cut', on: false });
  }
  t.cuts.sort((a, b) => a.start - b.start);
  t.stars.sort((a, b) => a - b);
  return t;
}

export function merged(ranges, length = Infinity) {
  const out = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, r.start), end = Math.min(length, r.end);
    if (!(end > start)) continue;
    const last = out.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

export function subtract(cutsOut, from) {
  let out = from.map((r) => ({ ...r }));
  for (const c of cutsOut) {
    const next = [];
    for (const r of out) {
      if (c.end <= r.start || c.start >= r.end) { next.push(r); continue; }
      if (c.start > r.start) next.push({ start: r.start, end: c.start });
      if (c.end < r.end) next.push({ start: c.end, end: r.end });
    }
    out = next;
  }
  return out;
}

/** A cut is taken out of the video when it is on. Parts recorded in its place on the Mac (a fill) are not played here: the cut is skipped. */
export const isOut = (c) => c.on !== false && !(c.fill && c.start === c.end);

/** What is taken out, merged. */
export function removed(t, length) { return merged(t.cuts.filter(isOut), length); }

/** What plays, in order, in recording seconds. */
export function kept(t, length) {
  return subtract(removed(t, length), [{ start: 0, end: length }]).filter((r) => r.end - r.start >= SHORTEST);
}

export function editedLength(t, length) { return kept(t, length).reduce((s, r) => s + r.end - r.start, 0); }

/** The cut that covers `at`, if one does. */
export function cutAt(t, at) { return t.cuts.find((c) => isOut(c) && at >= c.start && at < c.end - 0.001); }

/**
 * The editor's axis. With `hide`, cuts take no room; deleted parts (gone) never do.
 * toView and toRecording change one time into the other.
 */
export function axis(t, length, hide) {
  const gone = merged(t.cuts.filter((c) => isOut(c) && (hide || c.gone === true)), length);
  const total = gone.reduce((s, g) => s - (g.end - g.start), length);
  return {
    gone, total, length,
    toView(at) {
      let v = at;
      for (const g of gone) {
        if (at >= g.end) v -= g.end - g.start;
        else if (at > g.start) { v -= at - g.start; break; } else break;
      }
      return v;
    },
    toRecording(v) {
      let at = v;
      for (const g of gone) {
        if (at >= g.start) at += g.end - g.start;
        else break;
      }
      return Math.min(at, length);
    },
  };
}

export function addCut(t, a, b, why, length, extra = {}) {
  const start = Math.max(0, Math.min(a, b)), end = Math.min(length, Math.max(a, b));
  if (end - start < SHORTEST) return null;
  const cut = { id: uuid(), start, end, why, on: true, ...extra };
  t.cuts.push(cut);
  t.cuts.sort((x, y) => x.start - y.start);
  return cut.id;
}

/** Deleted: gone from the timeline, and still in the file. */
export function deleteRange(t, r, length) {
  return addCut(t, r.start, r.end, 'Deleted', length, { gone: true });
}

export function toggleStar(t, at) {
  const i = t.stars.findIndex((s) => Math.abs(s - at) < 0.25);
  if (i >= 0) t.stars.splice(i, 1);
  else t.stars = [...t.stars, at].sort((a, b) => a - b);
}

export function split(t, at) {
  if (!(at > 0) || t.splits.some((s) => Math.abs(s - at) < 0.1)) return false;
  t.splits = [...t.splits, at].sort((a, b) => a - b);
  return true;
}

/** The part between two splits (or the ends) around `at`. */
export function partAround(t, at, length) {
  const edges = [0, ...t.splits.filter((s) => s > 0 && s < length), length];
  for (let i = 0; i + 1 < edges.length; i++) if (at >= edges[i] && at < edges[i + 1]) return { start: edges[i], end: edges[i + 1] };
  return { start: 0, end: length };
}

/** Silences, or unsilences when the range is silent already. */
export function toggleQuiet(t, r, length) {
  const now = merged(t.quiet, length);
  if (now.some((q) => q.start <= r.start + 0.001 && q.end >= r.end - 0.001)) t.quiet = subtract([r], now);
  else t.quiet = merged([...now, r], length);
}

// Undo. Saved with the edit, so it lasts until the next 10 changes, not until the app quits.

export function step(edit, name) {
  const h = edit.history ?? { past: [], future: [] };
  h.past = [...h.past, { name, state: { timeline: structuredClone(edit.timeline ?? null), more: structuredClone(edit.more ?? null) } }].slice(-UNDO_DEPTH);
  h.future = [];
  edit.history = h;
}

export function undo(edit) {
  const h = edit.history;
  const last = h?.past?.pop();
  if (!last) return null;
  h.future.push({ name: last.name, state: { timeline: structuredClone(edit.timeline ?? null), more: structuredClone(edit.more ?? null) } });
  edit.timeline = last.state.timeline;
  edit.more = last.state.more;
  return last.name;
}

export function redo(edit) {
  const h = edit.history;
  const next = h?.future?.pop();
  if (!next) return null;
  h.past.push({ name: next.name, state: { timeline: structuredClone(edit.timeline ?? null), more: structuredClone(edit.more ?? null) } });
  edit.timeline = next.state.timeline;
  edit.more = next.state.more;
  return next.name;
}

// Finding what to cut

/** Quiet is measured against the loudest speech in the take, so a soft mic works too. */
export function floor(peaks) {
  const sorted = [...peaks].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const loud = sorted[Math.floor((sorted.length - 1) * 0.95)];
  return loud > 0 ? Math.max(loud * 0.06, 0.002) : 0;
}

/**
 * Long gaps in speech in what still plays, with `leave` seconds of air left across each.
 * `peaks` are 0 to 1, `rate` a second. A click in a silence doesn't end it.
 */
export function pauses(t, length, peaks, rate, { atLeast = 0.7, leave = 0.2 } = {}, words = []) {
  atLeast = Math.max(0.2, atLeast);
  leave = Math.max(0.06, leave);
  const f = floor(peaks);
  if (!f) return [];
  const quiet = peaks.map((p) => p < f);
  ignoreClicks(quiet, rate);
  // A word is never inside a pause, whatever the meter says.
  for (const w of words) for (let i = Math.floor(w.start * rate); i < Math.ceil(w.end * rate) && i < quiet.length; i++) if (i >= 0) quiet[i] = false;
  const out = [];
  const air = leave / 2;
  let s = null;
  for (let i = 0; i <= quiet.length; i++) {
    if (i < quiet.length && quiet[i]) { if (s === null) s = i; continue; }
    if (s === null) continue;
    const from = s / rate + (s === 0 ? 0 : air), to = i / rate - (i === quiet.length ? 0 : air);
    if ((i - s) / rate >= atLeast - 0.0001 && to - from >= 0.2) out.push({ start: from, end: Math.min(to, length) });
    s = null;
  }
  // Only what still plays: a pause inside a cut is cut already.
  return subtract(removed(t, length), out).filter((r) => r.end - r.start >= 0.2);
}

function ignoreClicks(quiet, rate) {
  const click = Math.floor(0.08 * rate), around = Math.floor(0.15 * rate);
  const runs = [];
  quiet.forEach((q, i) => { const l = runs.at(-1); if (l && l.quiet === q) l.count++; else runs.push({ quiet: q, from: i, count: 1 }); });
  for (let i = 1; i + 1 < runs.length; i++) {
    if (!runs[i].quiet && runs[i].count <= click && runs[i - 1].count >= around && runs[i + 1].count >= around) {
      for (let k = runs[i].from; k < runs[i].from + runs[i].count; k++) quiet[k] = true;
    }
  }
}

export const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

const HUMS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'er', 'hmm', 'mm', 'ah', 'eh']);
const TWICE = new Set(['that', 'had', 'very', 'really', 'no', 'yes', 'yeah', 'much', 'many', 'more', 'again', 'bye', 'so', 'far', 'long', 'never', 'way', 'ha', 'okay', 'blah', 'in', 'on', 'is', 'do']);

/** What can be told from the words alone: hums, and a word said twice in a row. Word numbers. */
export function fillers(words) {
  const out = [];
  words.forEach((w, i) => {
    const p = plain(w.text);
    if (HUMS.has(p)) { out.push({ first: i, last: i, reason: 'A hum' }); return; }
    const n = words[i + 1];
    if (p && n && plain(n.text) === p && !TWICE.has(p) && !/\d/.test(p) && !/[.?!]$/.test(w.text) && n.start - w.end < 0.8) {
      out.push({ first: i, last: i, reason: 'Said twice in a row' });
    }
  });
  return out;
}

// Repeats: what was said more than once, close together. A port of Sources/Editing/Repeats.swift.

const plainR = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Word numbers of each try, as [from, to). `keep` is the one worth keeping: the last whole one. */
export function repeats(words, { within = 60, alike = 0.7 } = {}) {
  const all = words.map((w) => plainR(w.text));
  const parts = phrases(words, all);
  const used = new Set(), out = [];
  for (let i = 0; i < parts.length; i++) {
    if (used.has(i)) continue;
    const tries = [i];
    for (let j = i + 1; j < parts.length; j++) {
      if (used.has(j)) continue;
      const lastTry = parts[tries.at(-1)];
      if (words[parts[j][0]].start - words[lastTry[1] - 1].end > within) break;
      const len = (r) => r[1] - r[0];
      // Two words are only a stumble if they're said again at once.
      if (len(lastTry) === 2 || len(parts[j]) === 2) {
        const whole = /[.?!]$/.test(words[lastTry[1] - 1].text);
        if (!(lastTry[1] === parts[j][0] && !whole && words[parts[j][0]].start - words[lastTry[1] - 1].end < 1.5)) continue;
      }
      if (tries.some((k) => same(all.slice(...parts[k]), all.slice(...parts[j]), alike))) tries.push(j);
    }
    if (tries.length < 2) continue;
    tries.forEach((k) => used.add(k));
    const longest = Math.max(...tries.map((k) => parts[k][1] - parts[k][0]));
    let keep = 0;
    tries.forEach((k, n) => { if (parts[k][1] - parts[k][0] >= longest * 0.7) keep = n; });
    out.push({ tries: tries.map((k) => parts[k]), keep });
  }
  return out;
}

function phrases(words, all) {
  const ends = new Set([words.length]);
  for (let i = 1; i < words.length; i++) {
    const before = words[i - 1];
    if (/[.?!…]$/.test(before.text) || words[i].start - before.end > 0.7) ends.add(i);
  }
  const pauses = new Set(ends);
  const eq = (a, b, n) => { for (let x = 0; x < n; x++) if (all[a + x] !== all[b + x]) return false; return true; };
  for (let i = 0; i < words.length; i++) {
    for (let k = i + 2; k < Math.max(i + 2, Math.min(i + 14, all.length - 2)); k++) {
      if (!(eq(i, k, 3) || (k <= i + 3 && all[i].length + all[i + 1].length > 5 && eq(i, k, 2)))) continue;
      // Not "very, very, very", or one that runs into the next sentence.
      if (new Set(all.slice(i, k)).size <= 1) continue;
      let crosses = false;
      for (let x = i + 1; x <= k; x++) if (pauses.has(x)) { crosses = true; break; }
      if (crosses) continue;
      if (i > 0 && !pauses.has(i) && all[i - 1] === all[k - 1]) break;
      ends.add(i); ends.add(k);
      break;
    }
  }
  const out = [];
  let from = 0;
  for (const end of [...ends].sort((a, b) => a - b)) { if (end > from) { out.push([from, end]); from = end; } }
  return out;
}

function same(a, b, alike) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (!(short.length >= 3 || (short.length === 2 && long.length >= 2 && long[0] === short[0] && long[1] === short[1] && short.join('').length > 5))) return false;
  if (!(short.join('').length >= 8 || short.length === 2)) return false;
  if (short.length < long.length * 0.6) {
    return common(short, long.slice(0, short.length + 2)) >= short.length * Math.max(alike, short.length < 5 ? 0.99 : 0.75);
  }
  const c = common(short, long);
  return c >= short.length * (short.length < 6 ? Math.max(alike, 0.85) : alike) && c >= long.length * alike * 0.75;
}

function common(a, b) {
  const row = new Array(b.length + 1).fill(0);
  for (const x of a) {
    let corner = 0;
    for (let j = 0; j < b.length; j++) {
      const up = row[j + 1];
      row[j + 1] = x === b[j] ? corner + 1 : Math.max(up, row[j]);
      corner = up;
    }
  }
  return row[b.length];
}

/** The same words, whatever the times, give the same fingerprint (FNV-1a over UTF-8, as Edit.Finds.fingerprint). */
export function fingerprintWords(texts) {
  let h = 0xcbf29ce484222325n;
  const mask = 0xffffffffffffffffn;
  for (const byte of new TextEncoder().encode(texts.join(' '))) h = ((h ^ BigInt(byte)) * 0x100000001b3n) & mask;
  return h.toString(16);
}

/** Words that still play. */
export function playingWords(t, words, length) {
  const out = removed(t, length);
  return words.filter((w) => !out.some((r) => (w.start + w.end) / 2 >= r.start && (w.start + w.end) / 2 < r.end));
}

/**
 * Everything Clean up would suggest, as cuts that are off with a hint, ready for finds.cuts.
 * Pauses come from the sound; fillers and repeats from the words.
 */
export function suggestions(t, length, { peaks, rate, words = [], pause = {} }) {
  const out = [];
  const declined = t.declined ?? [];
  const isDeclined = (s, e, why) => declined.some((d) => d.why === why && Math.abs(d.start - s) < 0.15 && Math.abs(d.end - e) < 0.15);
  const add = (start, end, why, reason, extra = {}) => {
    if (end - start < SHORTEST || isDeclined(start, end, why)) return;
    out.push({ id: uuid(), start, end, why, on: false, hint: { reason, ...extra } });
  };
  if (peaks?.length) for (const p of pauses(t, length, peaks, rate, pause, words)) add(p.start, p.end, PAUSE, 'A long pause');
  const live = playingWords(t, words, length);
  for (const f of fillers(live)) add(live[f.first].start, live[f.last].end, 'Filler', f.reason);
  for (const r of repeats(live)) {
    const group = uuid();
    const k = r.tries[r.keep];
    const keep = { start: live[k[0]].start, end: live[k[1] - 1].end };
    r.tries.forEach((tr, n) => {
      if (n === r.keep) return;
      const end = n + 1 < r.tries.length ? live[r.tries[n + 1][0]].start : live[tr[1] - 1].end;
      add(live[tr[0]].start, end, 'Repeat', 'Said again later', { keep, group });
    });
  }
  return out.sort((a, b) => a.start - b.start);
}
