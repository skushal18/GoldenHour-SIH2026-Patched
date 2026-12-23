/* The only door between a GoldenHour screen and Windows. The page gets these
   few functions and nothing of Node or Electron. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('gh:info');
if (info) {
  contextBridge.exposeInMainWorld('GHDesktop', Object.assign({
    product: info.product,
    version: info.version,
    server: info.server,
    publicServer: info.publicServer,
    privateOnly: info.privateOnly,
    connection: () => ipcRenderer.invoke('gh:connection'),
    pcName: info.pcName,
    alert: a => ipcRenderer.send('gh:alert', {
      kind: String(a && a.kind || ''), title: String(a && a.title || '').slice(0, 120), body: String(a && a.body || '').slice(0, 300), urgent: !!(a && a.urgent) }),
    settings: () => ipcRenderer.invoke('gh:settings'),
    setSetting: (key, on) => ipcRenderer.invoke('gh:set', String(key), !!on),
    waiting: n => ipcRenderer.send('gh:waiting', Math.max(0, Math.floor(Number(n)) || 0)),
    locate: () => ipcRenderer.invoke('gh:locate'),
    onSettings: fn => ipcRenderer.on('gh:settings-changed', (_e, s) => fn(s)),
  }, info.product === 'desk' ? {
    /* This PC's own key: the public half, and a signature with the other. */
    deviceKey: () => ipcRenderer.invoke('gh:device-key'),
    deviceSign: text => ipcRenderer.invoke('gh:device-sign', String(text)),
  } : {}));
}
