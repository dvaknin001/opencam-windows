// The camera's picture flipped left to right (timeline.flipped). Screen shares aren't.
export default {
  order: 20,
  run(ctx, run, v) {
    if (ctx.t.flipped !== true || !run.here) return null;
    const o = ctx.label('v');
    ctx.graph.push(`[${v}]hflip[${o}]`);
    return o;
  },
};
