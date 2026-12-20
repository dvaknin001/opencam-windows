// Integration check. Only synthetic devices, a temporary profile and loopback sockets.
// Run with node_modules/.bin/electron tools/iphone-smoke.js
import {app, BrowserWindow, session} from 'electron';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'oc-iphone-test-'));
const takes=path.join(tmp,'takes'), data=path.join(tmp,'data');
const text=path.join(tmp,'numbers.txt');
fs.writeFileSync(text,'one two three four five six.\n\nseven eight nine ten eleven twelve.\n\nthirteen fourteen fifteen sixteen seventeen eighteen.');
const audio=path.join(tmp,'numbers.wav');
execFileSync('powershell.exe',['-NoProfile','-Command',"$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile($env:OC_WAV); $s.Speak((Get-Content -Raw -LiteralPath $env:OC_TEXT)); $s.Dispose()"],
  {windowsHide:true,env:{...process.env,OC_WAV:audio,OC_TEXT:text}});
app.setPath('userData',tmp);
for(const flag of ['use-fake-device-for-media-stream','mute-audio','disable-renderer-backgrounding']) app.commandLine.appendSwitch(flag);
app.commandLine.appendSwitch('use-file-for-fake-audio-capture',audio);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const js=(win,s)=>win.webContents.executeJavaScript(s,true);
let pc,phone;
async function until(label,win,s,seconds=18) {
  for(let t=0;t<seconds*4;t++) {
    if(await js(win,s)){ console.log('OK',label);return; }
    await sleep(250);
  }
  throw Error('Timeout: '+label);
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async () => {
try {
  console.log('Fixture:',tmp);
  const {launch}=await import(process.env.OC_TEST_ASAR ? pathToFileURL(path.join(process.env.OC_TEST_ASAR,'lib/iphone/controller.js')).href : '../lib/iphone/controller.js');
  pc=await launch(takes,{loopback:true,data});
  pc.webContents.setAudioMuted(true);
  await until('camera selector',pc,'!!window.__facecam && document.querySelector("#asrc").options.length>0');
  assert.equal(await js(pc,'FCFull.settings().camera'),'front');
  assert.equal(await js(pc,'FCFull.settings().shape'),'wide');
  assert.equal(await js(pc,'FCFull.settings().quality'),'full');
  assert.equal(await js(pc,'document.querySelector("#vsrc").value'),'phone');
  const info=await js(pc,'fetch("/api/info").then(r=>r.json())');
  const partition='iphone-simulator';
  session.fromPartition(partition).setPermissionRequestHandler((_,kind,cb)=>cb(kind==='media'));
  const cert=fs.readFileSync(path.join(data,'cert.pem'),'utf8').trim().replaceAll('\r','');
  session.fromPartition(partition).setCertificateVerifyProc((r,cb)=>cb(r.hostname==='127.0.0.1' && r.certificate.data.trim().replaceAll('\r','')===cert?0:-3));
  phone=new BrowserWindow({show:false,width:844,height:390,webPreferences:{partition,backgroundThrottling:false,autoplayPolicy:'no-user-gesture-required'}});
  phone.webContents.setAudioMuted(true);
  await js(pc,'FCFull.set("res","720")');
  const pairing=await js(pc,'document.getElementById("url").textContent');
  assert.ok(pairing.startsWith('https://127.0.0.1:'+info.https_port+'/phone?k='));
  await phone.loadURL(pairing+'&fake=1');
  assert.equal(new URL(phone.webContents.getURL()).searchParams.get('facing'),'front');
  await js(phone,'document.querySelector("#start").click()');
  await until('simulated phone video reaches PC',pc,'document.getElementById("preview").videoWidth>0 && __facecam.cams().list.some(c=>c.live)');
  assert.ok(await js(pc,'__facecam.openScriptPath('+JSON.stringify(text)+')'));
  await until('Follow Voice listening',pc,'__fcPrompter.state().status==="listening"');
  await until('script relay to phone',phone,'window.__phonePrompter?.on');
  await until('voice advanced the prompt',pc,'__facecam.state().line>0',25);
  await until('the highlighted line changed on the phone',phone,'!!document.querySelector(".fcps-gone")');
  await js(pc,'document.getElementById("rec").click()');
  await until('recording',pc,'__facecam.state().recording');
  const blocked=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Close guard did not answer')),3500);
    pc.once('iphone-busy',()=>{clearTimeout(timer);resolve();});
  });
  pc.close();
  await blocked;
  console.log('OK protected active take');
  await sleep(3000);
  assert.equal(await js(pc,'FCFull.state().cur?.full'),true);
  console.log('OK full quality requested');
  const cuts = await js(pc,'(()=>{__facecam.jumpLine(1);document.querySelector("#lines .line").click(); window.dispatchEvent(new KeyboardEvent("keydown",{key:"x"}));return __facecam.state().take.marks?.filter(m=>m.type==="cut").length||0})()');
  assert.equal(cuts,0);
  await js(pc,'document.getElementById("stop").click()');
  await until('take saved',pc,'!!__facecam.lastResult?.saved?.ok && !FCFull.state().jobs.length',90);
  const folder=path.join(takes,fs.readdirSync(takes).find(n=>n.startsWith('facecam_')));
  const files=fs.readdirSync(folder);
  console.log(files);
  for (const ext of ['.mp4','.wav','.take.json']) assert.ok(files.some(f=>f.endsWith(ext)), 'Missing '+ext);
  const movie=files.find(f=>/\.mp4$/i.test(f)&&!f.includes('_preview')&&!f.includes('_stream'));
  const meta=JSON.parse(fs.readFileSync(path.join(folder,files.find(f=>f.endsWith('.take.json'))),'utf8'));
  assert.equal(meta.quality.main,'phone');
  assert.ok(!meta.marks.some(m=>m.type==='cut'));
  assert.ok(fs.existsSync(path.join(folder,meta.quality.files.stream)));
  const report=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,duration,width,height','-of','json',path.join(folder,movie)],{windowsHide:true}));
  console.log(report.streams);
  for (const kind of ['video','audio']) assert.ok(report.streams.some(s=>s.codec_type===kind && +s.duration>2));
  pc.close();
  for(let i=0;i<40&&!pc.isDestroyed();i++) await sleep(200);
  assert.ok(pc.isDestroyed(),'Host did not exit after saving');
  console.log('PASS');
  process.exitCode=0;
} catch(e) {
  console.error(String(e.message).replace(/k=[^ ]+/, 'k=...'));
  if(pc && !pc.isDestroyed()) console.log(await js(pc,'[document.getElementById("warn")?.textContent,window.__fcPrompter?.state(),window.FCFull?.state().caps,window.__facecam?.state().line,window.__facecam?.state().recording]').catch(()=>null));
  if(phone && !phone.isDestroyed() && phone.webContents.getURL().startsWith('https:'))console.log(await js(phone,'[document.getElementById("msg")?.textContent,document.getElementById("state")?.textContent]').catch(()=>null));
  process.exitCode=1;
} finally {
  phone?.destroy();
  if(pc && !pc.isDestroyed()) pc.destroy();
  await sleep(1300);
  app.exit(process.exitCode);
}
});
