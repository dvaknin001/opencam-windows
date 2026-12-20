import { api, h, fail } from '../kit.js';

export function install(app) {
  let folder, open;
  app.hooks.rooms.push({
    id:'iphone', title:'iPhone',
    icon:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5.5" y="2" width="13" height="20" rx="3"/><path d="M10 5h4m-3 14h2"/></svg>',
    mount(el) {
      const steps = [
        ['Pair the camera','Use the same private Wi-Fi on both devices. Scan the QR code with your iPhone, open the local page in Safari and tap Start camera. Keep the phone unlocked.'],
        ['Check your eyeline','Start with the front camera in landscape. Open a text or Markdown file with Ctrl+O. Pick your PC microphone and check that Follow Voice and Script on phone are on. V toggles voice tracking.'],
        ['Keep the whole take','Press R to start. Say your edit notes out loud and repeat the line when you’re ready. Press Ctrl+. to stop. Wait for the saved confirmation before closing the phone or this window.'],
      ];
      folder = h('p',{class:'quiet',style:{overflowWrap:'anywhere'}});
      open = h('button',{class:'pill',onclick:async()=>{
        open.disabled=true;
        open.textContent='Connecting…';
        try { await api.call('iphone:open'); } catch(e){fail(e);}
        finally {open.disabled=false;open.textContent='Open iPhone camera';}
      }},'Open iPhone camera');
      el.append(h('div',{class:'room-title'},'iPhone',h('span',{class:'sub'},'FaceCam  /  Voice-following teleprompter')),
        h('section',{class:'glass',style:{maxWidth:'780px',padding:'24px',overflow:'auto',lineHeight:'1.55'}},
          h('div',{style:{display:'flex',gap:'12px'}},open,h('button',{class:'pill',onclick:()=>api.call('iphone:folder').catch(fail)},'Open takes folder')),
          steps.map(([title,body],i)=>h('div',{},h('h3',{},(i+1)+'. '+title),h('p',{},body))),folder));
    },
    async shown(){
      try {
        const info=await api.call('iphone:status');
        open.disabled=!info.ready;
        folder.textContent=info.ready?'Original takes and audio • '+info.folder:'Run scripts/setup-iphone.ps1 with your FaceCam checkout first.';
      } catch(e){fail(e);}
    }
  });
}
