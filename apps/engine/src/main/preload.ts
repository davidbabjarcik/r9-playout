import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('r9host', {
  send: (ev: unknown) => ipcRenderer.send('host:event', ev),
  onCommand: (cb: (cmd: unknown) => void) => ipcRenderer.on('host:cmd', (_e, c) => cb(c)),
});
