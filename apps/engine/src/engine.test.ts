import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type ServerMessage } from '@r9/protocol';
import { SimAudio } from './audio-host/sim';
import { Engine } from './engine';
import { FFMPEG } from './media/ffmpeg';

class Client {
  ws!: WebSocket;
  msgs: ServerMessage[] = [];
  private waiters: { f: (m: ServerMessage) => boolean; res: (m: ServerMessage) => void }[] = [];
  private n = 0;
  async connect(port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise((r) => this.ws.once('open', r));
    this.ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      this.msgs.push(m);
      for (const w of [...this.waiters]) if (w.f(m)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.res(m); }
    });
    return this;
  }
  send(o: unknown) { this.ws.send(JSON.stringify(o)); }
  wait(f: (m: ServerMessage) => boolean, ms = 4000): Promise<ServerMessage> {
    const hit = this.msgs.find(f);
    if (hit) return Promise.resolve(hit);
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('časový limit čakania na správu')), ms);
      this.waiters.push({ f, res: (m) => { clearTimeout(t); res(m); } });
    });
  }
  async login(user: string, pin: string) {
    this.send({ t: 'hello', proto: PROTOCOL_VERSION, client: 'test' });
    await this.wait((m) => m.t === 'hello.ok');
    this.send({ t: 'auth', user, pin });
    return this.wait((m) => m.t === 'welcome' || m.t === 'authfail');
  }
  async cmd(name: string, args?: unknown) {
    const id = `c${++this.n}`;
    this.send({ t: 'cmd', id, name, args });
    const m = (await this.wait((x) => x.t === 'ack' && x.id === id)) as Extract<ServerMessage, { t: 'ack' }>;
    return m;
  }
}

let dir: string;
let engine: Engine;
const files: string[] = [];

function tone(name: string, freq: number, sec: number) {
  const f = path.join(dir, name);
  execFileSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${sec}`, '-metadata', `title=${name}`, '-metadata', 'artist=Test', f]);
  files.push(f);
  return f;
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'r9-'));
  engine = new Engine({ dataDir: path.join(dir, 'data'), port: 0, host: '127.0.0.1', bridge: new SimAudio() });
  await engine.start();
});
afterAll(() => {
  engine.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('engine', () => {
  let a: Client;
  let b: Client;
  const ids: number[] = [];

  it('prvé prihlásenie vytvorí administrátora, zlý PIN odmietne', async () => {
    a = await new Client().connect(engine.port);
    const w = await a.login('david', '1234');
    expect(w.t).toBe('welcome');
    b = await new Client().connect(engine.port);
    const bad = await b.login('david', '9999');
    expect(bad.t).toBe('authfail');
    b.ws.close();
    b = await new Client().connect(engine.port);
    expect((await b.login('david', '1234')).t).toBe('welcome');
  });

  it('importuje súbory, zmeria hlasitosť a nastaví cue', async () => {
    for (const [n, f, s] of [['a.mp3', 440, 4], ['b.mp3', 550, 4], ['c.mp3', 660, 3]] as const) {
      const r = await a.cmd('asset.importPath', { path: tone(n, f, s) });
      expect(r.ok).toBe(true);
      const asset = (r as { result: { asset: { id: number; durationMs: number; loudnessLufs: number; gainDbAuto: number } } }).result.asset;
      expect(asset.durationMs).toBeGreaterThan(s * 1000 - 200);
      expect(asset.loudnessLufs).toBeLessThan(0);
      expect(typeof asset.gainDbAuto).toBe('number');
      ids.push(asset.id);
    }
    const dup = await a.cmd('asset.importPath', { path: files[0] });
    expect(dup.ok).toBe(false);
  }, 30000);

  it('zapíše históriu zmeny s kto, čo, stará a nová hodnota', async () => {
    await a.cmd('asset.update', { assetId: ids[0], patch: { title: 'Nový názov' } });
    const h = (await a.cmd('history.query', { entity: 'asset', entityId: ids[0] })) as { result: { rows: { field: string; old_value: string; new_value: string; user: string }[] } };
    const row = h.result.rows.find((r) => r.field === 'title');
    expect(row).toMatchObject({ new_value: 'Nový názov', user: 'david' });
  });

  it('odmietne neplatné značky', async () => {
    const bad = await a.cmd('asset.markers.set', {
      assetId: ids[0],
      markers: { cueInMs: 0, introEndMs: 99_999_999, outroStartMs: null, mixStartMs: null, mixEndMs: null, fadeInMs: 0, fadeOutMs: 0, loopStartMs: null, loopEndMs: null, loopDefaultCount: 0 },
    });
    expect(bad.ok).toBe(false);
  });

  it('playlist sa rozošle druhému klientovi do 200 ms', async () => {
    await b.send({ t: 'sub', topics: ['playlist:1', 'players', 'clock'] });
    await b.wait((m) => m.t === 'snap' && m.topic === 'playlist:1');
    const t0 = Date.now();
    const seen = b.wait((m) => m.t === 'evt' && m.topic === 'playlist:1');
    const r = await a.cmd('playlist.insert', { playlistId: 1, assetId: ids[0] });
    expect(r.ok).toBe(true);
    await seen;
    expect(Date.now() - t0).toBeLessThan(200);
    await a.cmd('playlist.insert', { playlistId: 1, assetId: ids[1] });
    await a.cmd('playlist.insert', { playlistId: 1, assetId: ids[2] });
  });

  it('Auto režim reťazí položky a zapisuje as-run', async () => {
    await a.cmd('onair.setOutputMode', { outputMode: 'separate' });
    await a.cmd('onair.setMode', { mode: 'auto' });
    // po zmene režimu sa ďalšia položka načíta sama
    await b.wait((m) => m.t === 'evt' && m.topic === 'players' && m.ops.some((o) => o.op === 'upsert' && (o.row as { phase: string }).phase === 'ready'));
    const t0 = Date.now();
    const first = (await a.cmd('player.start', { player: 'A' })) as { ok: boolean };
    expect(JSON.stringify(first)).toContain('"ok":true');
    // A hrá 4 s, potom musí sám nabehnúť B (rozdiel času je tolerancia, nie drift)
    const startedB = await b.wait((m) => m.t === 'evt' && m.topic === 'players' && m.ops.some((o) => o.op === 'upsert' && (o.row as { id: string; phase: string }).id === 'B' && (o.row as { phase: string }).phase === 'playing'), 8000);
    const dt = Date.now() - t0;
    expect(dt).toBeGreaterThan(3800);
    expect(dt).toBeLessThan(4300);
    expect(startedB.t).toBe('evt');
    const asrun = (await a.cmd('asrun.list')) as { result: { rows: { title: string; endedAt: number | null }[] } };
    expect(asrun.result.rows.length).toBeGreaterThanOrEqual(2);
  }, 15000);

  it('now playing JSON obsahuje hrajúcu skladbu', async () => {
    const r = await fetch(`http://127.0.0.1:${engine.port}/api/now-playing`);
    const j = (await r.json()) as { playing: { title: string } | null };
    expect(j.playing?.title).toBe('b.mp3');
  });

  it('roly: asistent nesmie štartovať prehrávač', async () => {
    await a.cmd('settings.get');
    // admin vytvorí asistenta priamo v DB cez službu (správa používateľov príde vo fáze 2)
    engine.auth.createUser('asistent', '4321', 'assistant', null);
    const c = await new Client().connect(engine.port);
    expect((await c.login('asistent', '4321')).t).toBe('welcome');
    const r = await c.cmd('player.start', { player: 'C' });
    expect(r.ok).toBe(false);
    expect((r as { error: { code: string } }).error.code).toBe('FORBIDDEN');
  });

  it('ručné načítanie do obsadeného prehrávača ho prepíše a stav ostane konzistentný', async () => {
    const i1 = ((await a.cmd('playlist.insert', { playlistId: 1, assetId: ids[0] })) as { result: { itemId: number } }).result.itemId;
    const i2 = ((await a.cmd('playlist.insert', { playlistId: 1, assetId: ids[1] })) as { result: { itemId: number } }).result.itemId;
    expect((await a.cmd('player.load', { player: 'C', itemId: i1 })).ok).toBe(true);
    expect((await a.cmd('player.load', { player: 'C', itemId: i2 })).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    b.send({ t: 'resync', topic: 'players' });
    await new Promise((r) => setTimeout(r, 150));
    const snap = [...b.msgs].reverse().find((m) => m.t === 'snap' && m.topic === 'players') as unknown as { rows: { player: { id: string; itemId: number | null }[] } };
    expect(snap.rows.player.find((p) => p.id === 'C')?.itemId).toBe(i2);
  });

  it('fáza 2: používatelia, roly a zablokovanie platia hneď', async () => {
    expect((await a.cmd('user.create', { name: 'jozo', pin: '1111', role: 'host' })).ok).toBe(true);
    expect((await a.cmd('user.create', { name: 'Jozo', pin: '2222', role: 'host' })).ok).toBe(false); // meno sa nerozlišuje podľa veľkosti písmen
    expect((await a.cmd('user.create', { name: 'zly', pin: '12', role: 'host' })).ok).toBe(false);
    const j = await new Client().connect(engine.port);
    expect((await j.login('jozo', '1111')).t).toBe('welcome');
    expect((await j.cmd('user.list')).ok).toBe(false);
    expect(((await j.cmd('history.query')) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
    const users = ((await a.cmd('user.list')) as unknown as { result: { users: { id: number; name: string }[] } }).result.users;
    const jozoId = users.find((u) => u.name === 'jozo')!.id;
    // zmena roly sa prejaví na existujúcom spojení bez nového prihlásenia
    expect((await a.cmd('user.update', { userId: jozoId, patch: { role: 'music_director' } })).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    const j2 = await new Client().connect(engine.port);
    expect((await j2.login('jozo', '1111')).t).toBe('welcome');
    expect((await j2.cmd('history.query', { user: 'david' })).ok).toBe(true);
    // zablokovanie odpojí spojenia a zruší prihlásenie
    expect((await a.cmd('user.update', { userId: jozoId, patch: { active: false } })).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(j2.ws.readyState).not.toBe(1);
    const j3 = await new Client().connect(engine.port);
    expect((await j3.login('jozo', '1111')).t).toBe('authfail');
  });

  it('fáza 2: posledného administrátora nejde zrušiť', async () => {
    const users = ((await a.cmd('user.list')) as unknown as { result: { users: { id: number; name: string; role: string }[] } }).result.users;
    const me = users.find((u) => u.name === 'david')!;
    const r = await a.cmd('user.update', { userId: me.id, patch: { role: 'host' } });
    expect(r.ok).toBe(false);
    expect((r as { error: { code: string } }).error.code).toBe('CONFLICT');
    expect((await a.cmd('user.update', { userId: me.id, patch: { active: false } })).ok).toBe(false);
  });

  it('fáza 2: zmena vlastného PIN-u vyžaduje starý PIN', async () => {
    expect((await a.cmd('user.setPin', { pin: '5555', oldPin: '0000' })).ok).toBe(false);
    const ok = (await a.cmd('user.setPin', { pin: '5555', oldPin: '1234' })) as unknown as { ok: boolean; result: { token: string } };
    expect(ok.ok).toBe(true);
    expect(ok.result.token).toHaveLength(64);
    const c = await new Client().connect(engine.port);
    expect((await c.login('david', '1234')).t).toBe('authfail');
    const d = await new Client().connect(engine.port);
    expect((await d.login('david', '5555')).t).toBe('welcome');
    await d.cmd('user.setPin', { pin: '1234', oldPin: '5555' });
  });

  it('fáza 2: prítomnosť klientov a história podľa používateľa', async () => {
    const c = await new Client().connect(engine.port);
    expect((await c.login('david', '1234')).t).toBe('welcome');
    c.send({ t: 'sub', topics: ['users'] });
    const snap = (await c.wait((m) => m.t === 'snap' && m.topic === 'users')) as unknown as { rows: { presence: { name: string }[] } };
    expect(snap.rows.presence.some((p) => p.name === 'david')).toBe(true);
    const e = await new Client().connect(engine.port);
    await e.login('david', '1234');
    const evt = await c.wait((m) => m.t === 'evt' && m.topic === 'users' && m.ops.some((o) => o.op === 'upsert'));
    expect(evt.t).toBe('evt');
    const h = (await a.cmd('history.query', { entity: 'user', user: 'david' })) as unknown as { result: { rows: { user: string; action: string }[] } };
    expect(h.result.rows.length).toBeGreaterThan(0);
    expect(h.result.rows.every((r) => r.user === 'david')).toBe(true);
  });

  it('fáza 2: profily rozloženia má každý používateľ vlastné', async () => {
    const layout = { grid: { root: { type: 'leaf' } }, panels: {} };
    const saved = (await a.cmd('profile.save', { name: 'Televízor', layout })) as unknown as { ok: boolean; result: { profile: { id: number } } };
    expect(saved.ok).toBe(true);
    expect((await a.cmd('profile.save', { name: 'Televízor', layout })).ok).toBe(false);
    expect((await a.cmd('profile.activate', { id: saved.result.profile.id })).ok).toBe(true);
    const list = (await a.cmd('profile.list')) as unknown as { result: { profiles: { name: string; active: boolean; layout: unknown }[] } };
    expect(list.result.profiles[0]).toMatchObject({ name: 'Televízor', active: true, layout });
    const asi = await new Client().connect(engine.port);
    await asi.login('asistent', '4321');
    const other = (await asi.cmd('profile.list')) as unknown as { result: { profiles: unknown[] } };
    expect(other.result.profiles).toHaveLength(0);
    expect((await asi.cmd('profile.delete', { id: saved.result.profile.id })).ok).toBe(false);
    expect((await a.cmd('profile.delete', { id: saved.result.profile.id })).ok).toBe(true);
  });
});
