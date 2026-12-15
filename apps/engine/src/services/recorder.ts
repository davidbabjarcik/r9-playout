import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Topics, type AssetKind, type Asset, type RecordingState } from '@r9/protocol';
import { FFMPEG } from '../media/ffmpeg';
import { AppError, type LibraryService } from './library';

export interface InputDevice { id: string; label: string }

/** Z výpisu ffmpeg vytiahne zvukové vstupy (Windows dshow, macOS avfoundation). */
export function parseDevices(platform: string, text: string): InputDevice[] {
  const out: InputDevice[] = [];
  if (platform === 'win32') {
    for (const m of text.matchAll(/"([^"]+)"\s+\(audio\)/g)) out.push({ id: m[1] as string, label: m[1] as string });
  } else if (platform === 'darwin') {
    let audio = false;
    for (const line of text.split(/\r?\n/)) {
      if (/AVFoundation audio devices/i.test(line)) { audio = true; continue; }
      if (/AVFoundation video devices/i.test(line)) { audio = false; continue; }
      const m = /\[(\d+)\]\s+(.+)$/.exec(line);
      if (audio && m) out.push({ id: m[1] as string, label: (m[2] as string).trim() });
    }
  } else {
    out.push({ id: 'default', label: 'Predvolený vstup' });
  }
  return out;
}

export function inputArgs(platform: string, device: string): string[] {
  if (platform === 'win32') return ['-f', 'dshow', '-i', `audio=${device}`];
  if (platform === 'darwin') return ['-f', 'avfoundation', '-i', `:${device}`];
  return ['-f', 'pulse', '-i', device];
}

/** Nahrávanie zo vstupu zvukovej karty cez ffmpeg; hotová nahrávka sa importuje do knižnice. */
export class RecorderService {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private file = '';
  private kind: AssetKind = 'voice';
  private device = '';
  private startedAt: number | null = null;
  private closed: Promise<number> | null = null;
  private busy = false;
  private err = '';
  private failed = '';

  constructor(
    private library: LibraryService,
    private dataDir: string,
    private publish: (topic: string, ops: { op: 'upsert'; entity: 'recording'; id: string; row: RecordingState }[]) => void,
  ) {}

  state(): RecordingState {
    return { state: this.busy && !this.proc ? 'saving' : this.proc ? 'recording' : 'idle', startedAt: this.startedAt, device: this.device, ...(this.failed ? { error: this.failed } : {}) };
  }

  private push() {
    this.publish(Topics.record, [{ op: 'upsert', entity: 'recording', id: 'recording', row: this.state() }]);
  }

  devices(): Promise<InputDevice[]> {
    if (process.platform !== 'win32' && process.platform !== 'darwin') return Promise.resolve(parseDevices(process.platform, ''));
    const args = process.platform === 'win32'
      ? ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy']
      : ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''];
    return new Promise((resolve) => {
      let text = '';
      const p = spawn(FFMPEG, args, { windowsHide: true });
      p.stderr.on('data', (d) => (text += String(d)));
      p.on('error', () => resolve([]));
      p.on('close', () => resolve(parseDevices(process.platform, text)));
    });
  }

  start(device: string, kind: AssetKind | undefined) {
    if (this.busy) throw new AppError('CONFLICT', 'Nahrávanie už beží alebo sa ukladá');
    const dir = path.join(this.dataDir, 'recordings');
    mkdirSync(dir, { recursive: true });
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    this.file = path.join(dir, `Nahravka ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.wav`);
    this.kind = kind ?? 'voice';
    this.device = device;
    this.err = '';
    this.failed = '';
    const p = spawn(FFMPEG, ['-hide_banner', '-y', ...inputArgs(process.platform, device), '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', this.file], { windowsHide: true });
    this.proc = p;
    this.busy = true;
    this.startedAt = Date.now();
    p.stderr.on('data', (x) => { this.err = (this.err + String(x)).slice(-2000); });
    this.closed = new Promise((res) => {
      const done = (c: number) => {
        // ffmpeg skončil sám (zlé zariadenie, odpojený vstup), nie na náš pokyn
        if (this.proc === p) {
          this.proc = null;
          this.busy = false;
          this.startedAt = null;
          this.failed = this.err.split(/\r?\n/).filter(Boolean).pop() ?? 'Vstup sa nepodarilo otvoriť';
          rmSync(this.file, { force: true });
          this.push();
        }
        res(c);
      };
      p.on('close', (c) => done(c ?? 0));
      p.on('error', () => done(-1));
    });
    this.push();
  }

  /** Ukončí nahrávanie a importuje súbor. Vráti novú položku knižnice. */
  async stop(title: string | undefined, userId: number): Promise<Asset> {
    const p = this.proc;
    if (!p || !this.closed) throw new AppError('CONFLICT', 'Nič sa nenahráva');
    const startedAt = this.startedAt ?? Date.now();
    this.proc = null;
    this.push();
    try {
      p.stdin.write('q');
      p.stdin.end();
    } catch { /* proces už skončil */ }
    const killer = setTimeout(() => p.kill(), 5000);
    await this.closed;
    clearTimeout(killer);
    try {
      if (Date.now() - startedAt < 500) throw new AppError('BAD_REQUEST', 'Nahrávka je príliš krátka');
      const a = await this.library.import(this.file, this.kind, userId);
      return title?.trim() ? this.library.update(a.id, { title: title.trim() }, userId) : a;
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('BAD_REQUEST', `Nahrávka sa nepodarila: ${this.err.split(/\r?\n/).filter(Boolean).pop() ?? 'neznáma chyba'}`);
    } finally {
      rmSync(this.file, { force: true });
      this.busy = false;
      this.startedAt = null;
      this.push();
    }
  }

  dispose() {
    this.proc?.kill();
    this.proc = null;
  }
}
