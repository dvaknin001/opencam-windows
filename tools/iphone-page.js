// Loaded in the sandboxed FaceCam page, before its first preference read.
(() => {
  const defaults = {
    'full.v': '2', 'full.quality': 'full', 'full.camera': 'front', 'full.shape': 'wide',
    'scriptOnPhone.front': '1', 'followVoice': '1', 'prompter.layout': 'side',
  };
  for (const [k,v] of Object.entries(defaults)) {
    if (localStorage.getItem('facecam.' + k) === null) localStorage.setItem('facecam.' + k,v);
  }
  localStorage.setItem('facecam.video', 'phone');
  const style = document.createElement('style');
  style.textContent = '#strip :is(#scrap,#cutin,#cutout,#backline,#undo,#adjust,#newscript,#editscript,#takesbtn,#help){display:none!important} #pair{max-height:calc(100vh - var(--strip) - 32px);overflow:auto} #oc-tip{font-size:13px;color:#a8ceff;max-width:390px;line-height:1.45;margin:10px auto}';
  document.head.append(style);
  addEventListener('DOMContentLoaded', () => {
    document.title = 'OpenCam | iPhone';
    const tip = document.createElement('div');
    tip.id = 'oc-tip';
    tip.textContent = 'Use the same Wi-Fi. Open your text with Ctrl+O and pick the PC mic. Check Follow Voice and Script on phone. Record the whole take, including spoken edit notes.';
    document.getElementById('pair').append(tip);
    document.getElementById('openscript').firstChild.textContent = 'Open script';
  });
  // Re-reading is navigation only. Do not create edit marks on a backward click.
  addEventListener('click', e => {
    const line = e.target.closest?.('#lines .line');
    if (!line || !window.__facecam) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.__facecam.jumpLine([...line.parentElement.children].indexOf(line));
  }, true);
  addEventListener('keydown', e => {
    if (e.target.matches?.('textarea,input,select,[contenteditable=true]')) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) ? ['e','n','z'].includes(key) : ['x','i','o','b','?'].includes(key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (key === 'b' && !e.ctrlKey && !e.metaKey && window.__facecam) {
        window.__facecam.jumpLine(window.__facecam.state().line - 1);
      }
    }
  }, true);
})();
