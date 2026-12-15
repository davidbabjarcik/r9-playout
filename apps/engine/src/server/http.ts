import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ClientMessageSchema, CommandArgs, PROTOCOL_VERSION, ASSET_KINDS,
  type AssetKind, type CommandName, type ErrorCode, type ServerMessage, type UserInfo,
} from '@r9/protocol';
import { ZodError } from 'zod';
import type { Engine } from '../engine';
import { AppError } from '../services/library';
import { asRunCsv } from '../services/asrun';
import { sozaCsv, sozaXlsx } from '../services/reports';
import { commands } from './commands';
import type { Subscriber } from './hub';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json',
  '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
};
const AUDIO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.opus': 'audio/ogg', '.wma': 'audio/x-ms-wma', '.aif': 'audio/aiff', '.aiff': 'audio/aiff',
};

const codeOf = (e: unknown): { code: ErrorCode; message: string } => {
  if (e instanceof AppError) return { code: e.code, message: e.message };
  if (e instanceof ZodError) return { code: 'BAD_REQUEST', message: 'Neplatné údaje: ' + e.issues.map((i) => `${i.path.join('.')} ${i.message}`).join(', ') };
  console.error(e);
  return { code: 'INTERNAL', message: 'Vnútorná chyba enginu' };
};

export class HttpServer {
  readonly server: Server;
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  port = 0;

  constructor(private engine: Engine, private webRoot: string | null) {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        const c = codeOf(e);
        if (!res.headersSent) res.writeHead(c.code === 'NOT_FOUND' ? 404 : c.code === 'UNAUTHORIZED' ? 401 : c.code === 'FORBIDDEN' ? 403 : 500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: c }));
      });
    });
    this.server.on('upgrade', (req, socket, head) => {
      if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return socket.destroy();
      this.wss.handleUpgrade(req, socket, head, (ws) => this.onSocket(ws, req));
    });
  }

  listen(port: number, host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.port = (this.server.address() as { port: number }).port;
        resolve();
      });
    });
  }

  close() {
    for (const c of this.wss.clients) c.terminate();
    this.server.close();
  }

  /* ---------- HTTP ---------- */

  private userFrom(req: IncomingMessage, url: URL): UserInfo | null {
    const h = req.headers.authorization;
    const token = h?.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('token');
    if (!token) return null;
    if (token === this.engine.internalToken) return { id: 0, name: 'engine', role: 'admin' };
    return this.engine.auth.byToken(token);
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    if (p === '/api/now-playing') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
      return void res.end(JSON.stringify(this.engine.nowPlaying.json()));
    }
    if (p === '/api/now-playing.txt') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
      return void res.end(this.engine.nowPlaying.text());
    }
    if (p === '/api/info') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return void res.end(JSON.stringify({ name: 'R9 Playout', urls: this.engine.lanUrls() }));
    }
    const mediaM = /^\/(media|peaks|cover)\/(\d+)$/.exec(p);
    if (mediaM) {
      if (!this.userFrom(req, url)) throw new AppError('UNAUTHORIZED', 'Chýba prihlásenie');
      const id = Number(mediaM[2]);
      if (mediaM[1] === 'peaks') {
        const buf = await this.engine.library.peaks(id);
        if (!buf) throw new AppError('NOT_FOUND', 'Priebeh nie je k dispozícii');
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-bucket-ms': '20', 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-bucket-ms' });
        return void res.end(buf);
      }
      if (mediaM[1] === 'cover') return this.sendFile(req, res, this.engine.library.coverPath(id), { '.jpg': 'image/jpeg' });
      return this.sendFile(req, res, this.engine.library.filePath(id), AUDIO_MIME);
    }
    if (p === '/upload' && req.method === 'POST') {
      const user = this.userFrom(req, url);
      if (!user) throw new AppError('UNAUTHORIZED', 'Chýba prihlásenie');
      if (!['admin', 'music_director', 'program_editor', 'assistant'].includes(user.role)) throw new AppError('FORBIDDEN', 'Na import nemáš oprávnenie');
      const name = decodeURIComponent(String(req.headers['x-filename'] ?? 'import.audio')).replace(/[\\/:*?"<>|]/g, '_').slice(0, 200);
      const kindRaw = String(req.headers['x-kind'] ?? 'song');
      const kind = (ASSET_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as AssetKind) : 'song';
      const dir = path.join(this.engine.dataDir, 'incoming', randomBytes(6).toString('hex'));
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, name);
      try {
        await pipeline(req, createWriteStream(file));
        const asset = await this.engine.library.import(file, kind, user.id);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ asset }));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
      return;
    }
    if (p === '/export/asrun.csv') {
      if (!this.userFrom(req, url)) throw new AppError('UNAUTHORIZED', 'Chýba prihlásenie');
      const from = Number(url.searchParams.get('from') ?? 0);
      const to = Number(url.searchParams.get('to') ?? Date.now() + 86_400_000);
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="as-run.csv"' });
      return void res.end(asRunCsv(this.engine.asrun.range(from, to)));
    }
    if (p === '/export/relacia.csv') {
      if (!this.userFrom(req, url)) throw new AppError('UNAUTHORIZED', 'Chýba prihlásenie');
      const { rows, broadcast } = this.engine.program.asrunOf(Number(url.searchParams.get('broadcastId')));
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="playlist-${broadcast.date}.csv"` });
      return void res.end(asRunCsv(rows));
    }
    if (p === '/export/soza.csv' || p === '/export/soza.xlsx') {
      if (!this.userFrom(req, url)) throw new AppError('UNAUTHORIZED', 'Chýba prihlásenie');
      const from = Number(url.searchParams.get('from') ?? 0);
      const to = Number(url.searchParams.get('to') ?? Date.now() + 86_400_000);
      const rows = this.engine.asrun.range(from, to);
      if (p.endsWith('.csv')) {
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="vykaz-soza.csv"' });
        return void res.end(sozaCsv(rows));
      }
      res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="vykaz-soza.xlsx"' });
      return void res.end(Buffer.from(sozaXlsx(rows)));
    }
    if (p.startsWith('/api/') || p === '/ws') throw new AppError('NOT_FOUND', 'Neznáma adresa');
    return this.serveStatic(req, res, p);
  }

  private async serveStatic(req: IncomingMessage, res: ServerResponse, p: string) {
    if (!this.webRoot) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return void res.end('R9 Playout engine beží. UI nie je zostavené (npm run build:web).');
    }
    const rel = path.normalize(decodeURIComponent(p)).replace(/^([/\\])+/, '');
    let file = path.join(this.webRoot, rel);
    if (!file.startsWith(this.webRoot)) throw new AppError('NOT_FOUND', 'Neznáma adresa');
    if (!existsSync(file) || (await stat(file)).isDirectory()) file = path.join(this.webRoot, 'index.html');
    const ext = path.extname(file).toLowerCase();
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    void req;
    res.end(body);
  }

  private async sendFile(req: IncomingMessage, res: ServerResponse, file: string | null, mimes: Record<string, string>) {
    if (!file || !existsSync(file)) throw new AppError('NOT_FOUND', 'Súbor neexistuje');
    const st = await stat(file);
    const type = mimes[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start);
      end = Math.min(st.size - 1, end);
      if (start > end) {
        res.writeHead(416, { 'content-range': `bytes */${st.size}` });
        return void res.end();
      }
      res.writeHead(206, { 'access-control-allow-origin': '*', 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
      return void createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': type, 'accept-ranges': 'bytes', 'content-length': st.size });
    createReadStream(file).pipe(res);
  }

  /* ---------- WebSocket ---------- */

  private onSocket(ws: WebSocket, req: IncomingMessage) {
    const ip = req.socket.remoteAddress ?? '?';
    let user: UserInfo | null = null;
    let hello = false;
    let helloInfo = { client: 'web', device: '' };
    let presenceId: string | null = null;
    const hub = this.engine.hub;
    const sub: Subscriber = {
      send: (m) => {
        if (ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > 8 << 20) return void ws.terminate();
        ws.send(JSON.stringify(m));
      },
    };
    const send = (m: ServerMessage) => sub.send(m);
    const register = () => {
      if (presenceId) this.engine.presence.remove(presenceId);
      presenceId = this.engine.presence.add(user!, helloInfo.client, helloInfo.device, () => ws.close());
    };
    const leave = () => {
      hub.drop(sub);
      if (presenceId) this.engine.presence.remove(presenceId);
      presenceId = null;
    };

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = ClientMessageSchema.parse(JSON.parse(String(raw)));
      } catch {
        return;
      }
      switch (msg.t) {
        case 'hello':
          hello = true;
          helloInfo = { client: msg.client, device: msg.name ?? '' };
          if (msg.proto !== PROTOCOL_VERSION) return void send({ t: 'authfail', code: 'BAD_REQUEST', message: 'Nezhodná verzia protokolu, obnov stránku' });
          return send({ t: 'hello.ok', proto: PROTOCOL_VERSION, needsSetup: this.engine.auth.needsSetup(), serverTime: Date.now() });
        case 'sys.ping':
          return send({ t: 'sys.pong', c0: msg.c0, s: Date.now() });
        case 'auth': {
          if (!hello) return;
          try {
            if (msg.token) {
              const u = this.engine.auth.byToken(msg.token);
              if (!u) throw new AppError('UNAUTHORIZED', 'Prihlásenie vypršalo');
              user = u;
              register();
              return send({ t: 'welcome', user: u, token: msg.token, serverTime: Date.now(), proto: PROTOCOL_VERSION });
            }
            if (!msg.user || !msg.pin) throw new AppError('BAD_REQUEST', 'Zadaj meno a PIN');
            const r = this.engine.auth.login(msg.user, msg.pin, ip);
            user = r.user;
            register();
            return send({ t: 'welcome', user: r.user, token: r.token, serverTime: Date.now(), proto: PROTOCOL_VERSION });
          } catch (e) {
            const c = codeOf(e);
            return send({ t: 'authfail', code: c.code, message: c.message });
          }
        }
        case 'sub':
          if (!user) return;
          for (const t of msg.topics) hub.subscribe(t, sub);
          return;
        case 'unsub':
          for (const t of msg.topics) hub.unsubscribe(t, sub);
          return;
        case 'resync':
          if (user) hub.resync(msg.topic, sub);
          return;
        case 'cmd': {
          const id = msg.id;
          if (!user) return send({ t: 'ack', id, ok: false, error: { code: 'UNAUTHORIZED', message: 'Najprv sa prihlás' } });
          void (async () => {
            try {
              // rola a blokovanie sa berú vždy z databázy, aby zmena platila hneď
              const u = this.engine.auth.byId(user.id);
              if (!u) throw new AppError('UNAUTHORIZED', 'Účet je zablokovaný');
              const def = commands[msg.name as CommandName];
              if (!def) throw new AppError('BAD_REQUEST', 'Neznámy príkaz');
              if (def.roles !== 'any' && !def.roles.includes(u.role)) throw new AppError('FORBIDDEN', 'Na túto akciu nemáš oprávnenie');
              const args = CommandArgs[msg.name as CommandName].parse(msg.args);
              const result = await (def.run as (c: unknown, a: unknown) => unknown)({ user: u, engine: this.engine }, args);
              send({ t: 'ack', id, ok: true, result });
            } catch (e) {
              send({ t: 'ack', id, ok: false, error: codeOf(e) });
            }
          })();
          return;
        }
      }
    });
    ws.on('close', leave);
    ws.on('error', leave);
  }
}
