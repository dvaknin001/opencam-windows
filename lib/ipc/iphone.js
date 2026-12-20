import path from 'node:path';
import fs from 'node:fs';
import { installed, launch } from '../iphone/controller.js';

export function register(ctx) {
  const takes = () => path.join(ctx.settings.root, 'iPhone');
  ctx.handle('iphone:status', () => ({ready:installed().ok, folder:takes()}));
  ctx.handle('iphone:open', async () => {
    if (ctx.recorder.recording()) throw Error('Finish the current PC recording first.');
    await launch(takes());
    return true;
  });
  ctx.handle('iphone:folder', async () => {
    fs.mkdirSync(takes(), {recursive:true});
    const err = await ctx.shell.openPath(takes());
    if (err) throw Error(err);
  });
}
