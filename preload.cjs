// What the window may ask of the app. Nothing else of Node reaches the page.
const { contextBridge, ipcRenderer } = require('electron');

const call = async (name, ...args) => {
  const r = await ipcRenderer.invoke(name, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

contextBridge.exposeInMainWorld('opencam', {
  call,
  sendVideo: (id, data) => ipcRenderer.send('rec:video', id, data),
  sendAudio: (id, data) => ipcRenderer.send('rec:audio', id, data),
  on: (channel, fn) => {
    if (!['progress', 'recovered', 'module'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
  mediaURL: (file) => `media:///${encodeURIComponent(file.replace(/\\/g, '/')).replace(/%2F/g, '/').replace(/%3A/g, ':')}`,
});
