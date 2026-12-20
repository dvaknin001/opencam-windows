// Build the capture edition without pulling unfinished workspace modules into it.
const path = require('node:path');
const {build,Platform} = require('electron-builder');
const root=path.resolve(__dirname,'..');
const pkg=require('../package.json');
const config = {
  ...pkg.build,
  directories:{output:'dist/iphone'},
  electronDist:path.join(root,'node_modules','electron','dist'),
  files:[
    'main.js','package.json','preload.cjs','build/icon.png',
    'lib/core/**','lib/*.js','lib/render/compose.js','lib/render/stages/10-voice.js','lib/render/stages/20-flip.js',
    'lib/ipc/iphone.js','lib/iphone/**','renderer/*.js','renderer/*.html','renderer/*.css','renderer/icon.png',
    'renderer/modules/iphone.js','tools/iphone-host.py','tools/iphone-page.js','tools/transcribe.py',
    '!lib/ipc/!(iphone).js','!renderer/modules/!(iphone).js','!renderer/modules/*.css',
    '!renderer/modules/*/**','!lib/!(core|ipc|iphone|render)/**',
    '!lib/render/stages/!(10-voice|20-flip).js',
    '!tools/!(iphone-host.py|iphone-page.js|transcribe.py)',
  ],
};
build({projectDir:root,targets:Platform.WINDOWS.createTarget(['dir']),config}).catch(e=>{console.error(e);process.exitCode=1;});
