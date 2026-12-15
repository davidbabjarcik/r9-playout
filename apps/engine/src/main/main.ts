import { app, BrowserWindow, dialog, ipcMain, Menu, session } from 'electron';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AudioBridge, HostCommand, HostEvent } from '../audio-host/messages';
import { Engine } from '../engine';

class ElectronBridge implements AudioBridge {
  private cb: (ev: HostEvent) => void = () => {};
  win: BrowserWindow | null = null;
  constructor() {
    ipcMain.on('host:event', (_e, ev: HostEvent) => this.cb(ev));
  }
  send(cmd: HostCommand) {
    this.win?.webContents.send('host:cmd', cmd);
  }
  onEvent(cb: (ev: HostEvent) => void) {
    this.cb = cb;
  }
}

const dataDir = process.env.R9_DATA ?? (app.isPackaged ? path.join(app.getPath('userData'), 'data') : path.resolve(__dirname, '../../../data'));
const port = Number(process.env.R9_PORT ?? 8650);
const webRoot = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.resolve(__dirname, '../../web/dist');

let engine: Engine | null = null;
let main: BrowserWindow | null = null;
let hostWin: BrowserWindow | null = null;
let quitting = false;

function lanUrls(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${port}`);
  }
  return out;
}

async function boot() {
  const bridge = new ElectronBridge();
  engine = new Engine({ dataDir, port, webRoot: existsSync(webRoot) ? webRoot : null, bridge });
  engine.lanUrls = lanUrls;

  // Audio host: skrytý renderer, ktorý nikdy nezaspí, má povolené MIDI a výber zvukových zariadení.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(true));
  session.defaultSession.setPermissionCheckHandler(() => true);
  hostWin = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      contextIsolation: true,
      sandbox: false,
    },
  });
  bridge.win = hostWin;
  hostWin.webContents.on('render-process-gone', (_e, d) => console.error('audio host spadol', d.reason));
  await hostWin.loadFile(path.join(__dirname, 'audio-host/index.html'));
  await engine.start();

  main = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 700,
    backgroundColor: '#1c1d20', title: 'R9 Playout', autoHideMenuBar: true,
    icon: path.join(__dirname, '..', '..', '..', 'resources', 'icon.png'),
  });
  await main.loadURL(`http://localhost:${port}/`);
  main.on('close', (e) => {
    if (quitting) return;
    const r = dialog.showMessageBoxSync(main as BrowserWindow, {
      type: 'warning', buttons: ['Zostať', 'Ukončiť vysielanie'], defaultId: 0, cancelId: 0,
      title: 'R9 Playout', message: 'Zatvorením okna sa zastaví vysielanie.',
      detail: 'Klienti v sieti sa odpoja a prehrávanie sa preruší. Chceš ho naozaj ukončiť?',
    });
    if (r === 0) e.preventDefault();
    else quitting = true;
  });
  main.on('closed', () => app.quit());
}

Menu.setApplicationMenu(null);
app.whenReady().then(boot).catch((e) => {
  dialog.showErrorBox('R9 Playout sa nespustil', String(e instanceof Error ? e.stack : e));
  app.quit();
});
app.on('before-quit', () => { quitting = true; engine?.stop(); });
