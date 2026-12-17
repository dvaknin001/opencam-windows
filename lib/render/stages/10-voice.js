// The voice: silent where it was silenced (timeline.quiet), off with voiceOn false, and at the take's volume.
import { between } from '../compose.js';

export default {
  order: 10,
  runAudio(ctx, run, a) {
    if (!run.here) return null;
    const rec = ctx.recs.find((r) => r.file === run.file);
    const off = rec?.offset ?? 0;
    const quiet = (ctx.t.quiet ?? []).map((q) => ({ start: q.start - off, end: q.end - off })).filter((q) => q.end > 0 && q.start < (rec?.length ?? Infinity));
    if (!quiet.length) return null;
    const o = ctx.label('a');
    ctx.graph.push(`[${a}]volume=enable='${between(quiet)}':volume=0[${o}]`);
    return o;
  },
  audio(ctx, a) {
    const v = ctx.t.voiceOn === false ? 0 : (ctx.t.volume ?? 1);
    if (v === 1) return null;
    const o = ctx.label('a');
    ctx.graph.push(`[${a}]volume=${v}[${o}]`);
    return o;
  },
};
