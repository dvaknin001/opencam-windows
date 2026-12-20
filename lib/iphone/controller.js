import { BrowserWindow, session, dialog, powerSaveBlocker } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const tools = fileURLToPath(new URL('../../tools/', import.meta.url)).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const runtime = path.join(process.env.LOCALAPPDATA, 'OpenCam', 'FaceCamRuntime');

export function installed() {
  const py = path.join(runtime, 'Scripts', 'python.exe');
  const pointer = path.join(runtime, 'source.txt');
  const source = fs.existsSync(pointer) ? fs.readFileSync(pointer, 'utf8').replace(/^\uFEFF/, '').trim() : '';
  return { py, source, ok: !!source && fs.existsSync(py) && fs.existsSync(path.join(source,'server.py')) };
}

let active;
export function launch(takes, { loopback=false, data=path.join(runtime, 'state') }={}) {
  if (active) return active.then(win => { if (win.isMinimized()) win.restore(); win.focus(); return win; });
  const { py, source, ok } = installed();
  if (!ok) throw Error('FaceCam is missing. Run scripts/setup-iphone.ps1 with your private checkout.');
  fs.mkdirSync(takes, { recursive:true });
  active = new Promise((resolve, reject) => {
    const args = ['-B','-u',path.join(tools,'iphone-host.py'),'--source',source,'--data',data,'--takes',takes];
    if (loopback) args.push('--loopback');
    const proc = spawn(py, args, { windowsHide:true, cwd:source, env:{...process.env, PYTHONUTF8:'1'} });
    let win, ready=false, closing=false, checking=false, blocker, lastError='';
    const timeout = setTimeout(() => {
      if (!win) { proc.stdin.end(); reject(Error('FaceCam is still starting. Check the voice model and any recovered takes.')); }
    }, 120000);
    const diag = (s) => { if (!/phone\?k=|token|certificate/i.test(s)) lastError=s.trim().slice(0,240); };
    createInterface({ input:proc.stderr }).on('line', diag);
    proc.stdin.on('error', () => {});
    proc.on('error', e => { clearTimeout(timeout); active=null; reject(e); });
    proc.on('exit', () => {
      clearTimeout(timeout);
      active=null;
      if (blocker !== undefined && powerSaveBlocker.isStarted(blocker)) powerSaveBlocker.stop(blocker);
      if (!ready) reject(Error('Could not start FaceCam. ' + lastError));
      if (win && !win.isDestroyed()) {
        if (ready && !closing) dialog.showErrorBox('iPhone connection closed', 'The FaceCam service stopped. Reopen iPhone mode to recover any interrupted files.');
        win.destroy();
      }
    });
    createInterface({ input:proc.stdout }).on('line', async msg => {
      if (msg === 'OPENCAM INUSE') {
        reject(Error('The iPhone ports are already in use. Check for another OpenCam iPhone window.'));
        return;
      }
      if (msg === 'OPENCAM BUSY') {
        checking=false;
        if (loopback) { win.emit('iphone-busy'); return; }
        if (win && !win.isDestroyed()) dialog.showMessageBox(win,{message:'Keep this window open until the take is saved.',detail:'Stop the recording and wait for the iPhone upload and audio sync to finish.'});
        return;
      }
      if (msg==='OPENCAM CLOSING') { closing=true; return; }
      const match = /^OPENCAM READY (\d+)$/.exec(msg);
      if (!match || win || proc.stdin.writableEnded) return;
      clearTimeout(timeout);
      const origin = 'http://127.0.0.1:' + match[1];
      try {
        const partition = loopback ? 'oc-iphone-test' : 'persist:oc-iphone';
        const ses = session.fromPartition(partition);
        const allowed = (wc, name) => !!win && wc === win.webContents && wc.getURL() === origin+'/' && ['media','fullscreen'].includes(name);
        ses.setPermissionRequestHandler((wc, name, cb) => cb(allowed(wc,name)));
        ses.setPermissionCheckHandler(allowed);
        ses.webRequest.onBeforeRequest((r, cb) => cb({cancel: ![origin+'/',origin.replace('http:', 'ws:')+'/', 'blob:'+origin+'/', 'data:'].some(p=>r.url.startsWith(p))}));
        win = new BrowserWindow({
          width:1440,height:920,minWidth:990,minHeight:680,show:false,
          title:'OpenCam | iPhone',backgroundColor:'#10141d',autoHideMenuBar:true,
          webPreferences:{partition, sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false, autoplayPolicy:'no-user-gesture-required'}
        });
        win.removeMenu();
        const wc = win.webContents;
        wc.setWindowOpenHandler(()=>({action:'deny'}));
        wc.on('will-navigate', e=>e.preventDefault());
        wc.on('before-input-event',(e,k)=>{if (k.key==='F5'||((k.control||k.meta)&&k.key.toLowerCase()==='r')) e.preventDefault();});
        win.on('close', e=>{
          if (closing || proc.exitCode!==null) return;
          e.preventDefault();
          if (checking) return;
          checking=true;
          proc.stdin.write('close\n');
        });
        win.on('closed', ()=>{ if (!proc.stdin.writableEnded) proc.stdin.end(); });
        await win.loadURL(origin+'/');
        if (!loopback) {
          blocker = powerSaveBlocker.start('prevent-app-suspension');
          win.show();
        }
        ready=true;
        resolve(win);
      } catch (e) {
        proc.stdin.end();
        reject(e);
      }
    });
  });
  return active;
}
