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
import type { FetchFn } from './services/metadata';
import { inputArgs, parseDevices } from './services/recorder';
import { strFromU8, unzipSync } from 'fflate';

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

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const calls: string[] = [];
const fakeFetch: FetchFn = async (url) => {
  calls.push(url);
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => new ArrayBuffer(0) });
  if (url.includes('musicbrainz.org')) {
    return ok({ recordings: [{ id: 'rec-1', title: 'Skutočný názov', score: 100, 'artist-credit': [{ name: 'Skutočný interpret' }], releases: [{ id: '11111111-2222-3333-4444-555555555555', title: 'Album X', date: '2019-05-01' }], isrcs: ['SKABC1900001'] }] });
  }
  if (url.includes('coverartarchive.org')) {
    return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => JPEG.buffer.slice(JPEG.byteOffset, JPEG.byteOffset + JPEG.length) as ArrayBuffer };
  }
  if (url.includes('lyrics.ovh')) return ok({ lyrics: 'Prvý riadok\nDruhý riadok' });
  return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
};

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
  engine = new Engine({ dataDir: path.join(dir, 'data'), port: 0, host: '127.0.0.1', bridge: new SimAudio(), fetch: fakeFetch });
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

  /* ---------- fáza 3 ---------- */
  type R = { ok: boolean; result: any; error?: { code: string } };
  const call = async (name: string, args?: unknown) => (await a.cmd(name, args)) as unknown as R;
  const ctx4 = { planId: 0, clockId: 0 };

  it('fáza 3: filtre vrátane vnorených podmienok a ochrany pred SQL vkladaním', async () => {
    const all = (await call('asset.list', {})).result.total as number;
    const byKind = await call('asset.list', { filter: { field: 'kind', cmp: 'eq', value: 'song' } });
    expect(byKind.result.total).toBe(all);
    const none = await call('asset.list', { filter: { op: 'and', items: [{ field: 'kind', cmp: 'eq', value: 'ad' }, { field: 'artist', cmp: 'contains', value: 'Test' }] } });
    expect(none.result.total).toBe(0);
    const either = await call('asset.list', { filter: { op: 'or', items: [{ field: 'kind', cmp: 'eq', value: 'ad' }, { field: 'artist', cmp: 'eq', value: 'test' }] } });
    expect(either.result.total).toBe(all);
    // reklamy bez autora, bitrate pod hranicou, kto naposledy menil
    expect((await call('asset.list', { filter: { field: 'adAuthor', cmp: 'empty' } })).result.total).toBe(all);
    expect((await call('asset.list', { filter: { field: 'bitrateKbps', cmp: 'lt', value: 1 } })).result.total).toBe(0);
    expect((await call('asset.list', { filter: { field: 'lastEditor', cmp: 'eq', value: 'david' } })).result.total).toBeGreaterThan(0);
    const inj = await call('asset.list', { filter: { field: 'title', cmp: 'contains', value: "'; DROP TABLE assets;--" } });
    expect(inj.result.total).toBe(0);
    expect((await call('asset.list', {})).result.total).toBe(all);
    expect((await call('asset.list', { filter: { field: 'heslo', cmp: 'eq', value: 1 } })).ok).toBe(false);
    expect((await call('asset.list', { filter: { field: 'bitrateKbps', cmp: 'lt', value: 'abc' } })).ok).toBe(false);
  });

  it('fáza 3: uložené filtre, zdieľané vidí aj ostatný', async () => {
    const q = { field: 'kind', cmp: 'eq', value: 'song' };
    expect((await call('filter.save', { name: 'Pesničky', query: q })).ok).toBe(true);
    expect((await call('filter.save', { name: 'Spoločný', shared: true, query: q })).ok).toBe(true);
    const asi = await new Client().connect(engine.port);
    await asi.login('asistent', '4321');
    const names = ((await asi.cmd('filter.list')) as unknown as R).result.filters.map((f: { name: string }) => f.name);
    expect(names).toEqual(['Spoločný']);
    const mine = (await call('filter.list')).result.filters;
    expect(mine.map((f: { name: string }) => f.name).sort()).toEqual(['Pesničky', 'Spoločný']);
    const shared = mine.find((f: { name: string }) => f.name === 'Spoločný');
    expect(((await asi.cmd('filter.delete', { id: shared.id })) as unknown as R).ok).toBe(false);
    expect((await call('filter.delete', { id: shared.id })).ok).toBe(true);
  });

  it('fáza 3: kategórie, hooky, linky, katalóg CD', async () => {
    const cat = (await call('category.save', { name: 'Rock', color: '#aa3322' })).result.category;
    expect((await call('category.save', { name: 'rock', color: '#aa3322' })).ok).toBe(false);
    expect((await call('asset.update', { assetId: ids[0], patch: { categoryId: cat.id } })).result.asset.categoryId).toBe(cat.id);
    expect((await call('asset.list', { filter: { field: 'categoryId', cmp: 'eq', value: cat.id } })).result.total).toBe(1);

    expect((await call('hook.save', { assetId: ids[0], name: 'Refrén', startMs: 1000, endMs: 2500 })).ok).toBe(true);
    expect((await call('hook.save', { assetId: ids[0], name: 'Zlý', startMs: 2000, endMs: 1000 })).ok).toBe(false);
    expect((await call('hook.save', { assetId: ids[0], name: 'Mimo', startMs: 1000, endMs: 99_999_999 })).ok).toBe(false);
    expect((await call('asset.extras', { assetId: ids[0] })).result.hooks).toHaveLength(1);

    expect((await call('link.add', { assetId: ids[1], kind: 'play_after', targetId: ids[2] })).ok).toBe(true);
    expect((await call('link.add', { assetId: ids[1], kind: 'play_after', targetId: ids[2] })).ok).toBe(false);
    expect((await call('link.add', { assetId: ids[1], kind: 'sibling', targetId: ids[1] })).ok).toBe(false);
    const ins = (await call('playlist.insert', { playlistId: 1, assetId: ids[1] })).result;
    expect(ins.linkedIds).toHaveLength(1);

    const cd = (await call('cd.save', { title: 'Letné hity', shelfCode: 'A-12', barcode: '8590000000011' })).result.cd;
    expect((await call('asset.setCd', { assetId: ids[0], cdId: cd.id, track: 3 })).ok).toBe(true);
    expect((await call('asset.setCd', { assetId: ids[1], cdId: cd.id, track: 1 })).ok).toBe(true);
    const tracks = (await call('cd.tracks', { cdId: cd.id })).result.rows;
    expect(tracks.map((t: { cdTrack: number }) => t.cdTrack)).toEqual([1, 3]);
    expect((await call('cd.list')).result.cds[0]).toMatchObject({ title: 'Letné hity', tracks: 2 });
    expect((await call('asset.setCd', { assetId: ids[0], cdId: 9999, track: 1 })).ok).toBe(false);
    expect((await call('cd.delete', { id: cd.id })).ok).toBe(true);
    expect((await call('asset.get', { assetId: ids[0] })).result.asset.cdId).toBeNull();
  });

  it('fáza 3: online metadáta, obal a text s ručným výberom polí', async () => {
    const before = (await call('asset.get', { assetId: ids[2] })).result.asset;
    const found = (await call('meta.lookup', { assetId: ids[2] })).result.candidates;
    expect(found[0]).toMatchObject({ title: 'Skutočný názov', artist: 'Skutočný interpret', year: 2019, isrc: 'SKABC1900001' });
    expect(calls.some((u) => u.includes('musicbrainz.org') && !u.includes('@'))).toBe(true);
    const res = (await call('meta.apply', { assetId: ids[2], candidate: found[0], fields: ['title', 'year'], cover: true })).result;
    expect(res.asset.title).toBe('Skutočný názov');
    expect(res.asset.year).toBe(2019);
    expect(res.asset.artist).toBe(before.artist); // nevybraté pole ostáva
    expect(res.asset.hasCover).toBe(true);
    expect(res.asset.mbRecordingId).toBe('rec-1');
    const fresh = await new Client().connect(engine.port);
    const token = (await fresh.login('david', '1234')) as unknown as { token: string };
    const img = await fetch(`http://127.0.0.1:${engine.port}/cover/${ids[2]}`, { headers: { authorization: `Bearer ${token.token}` } });
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect((await fetch(`http://127.0.0.1:${engine.port}/cover/${ids[2]}`)).status).toBe(401);
    const ly = (await call('meta.lyrics', { assetId: ids[2] })).result;
    expect(ly.found).toBe(true);
    expect(ly.asset.lyrics).toContain('Druhý riadok');
    // história eviduje zmenu z online zdroja
    const h = (await call('history.query', { entity: 'asset', entityId: ids[2], field: 'title' })).result.rows;
    expect(h[0].new_value).toBe('Skutočný názov');
  });

  it('fáza 3: nahrávanie, výpis vstupov a argumenty pre ffmpeg', async () => {
    const win = parseDevices('win32', '[dshow @ 0000] "Microphone (USB)" (audio)\n[dshow @ 0000] "Camera" (video)\n[dshow @ 0000] "Line In (Card)" (audio)');
    expect(win.map((d) => d.label)).toEqual(['Microphone (USB)', 'Line In (Card)']);
    const mac = parseDevices('darwin', 'AVFoundation video devices:\n[0] FaceTime\nAVFoundation audio devices:\n[0] MacBook Mic\n[1] Scarlett');
    expect(mac).toEqual([{ id: '0', label: 'MacBook Mic' }, { id: '1', label: 'Scarlett' }]);
    expect(inputArgs('win32', 'Line In')).toEqual(['-f', 'dshow', '-i', 'audio=Line In']);
    expect(inputArgs('darwin', '1')).toEqual(['-f', 'avfoundation', '-i', ':1']);
    expect((await call('record.stop')).ok).toBe(false); // nič sa nenahráva
    if (process.platform === 'win32' || process.platform === 'darwin') {
      const b2 = await new Client().connect(engine.port);
      await b2.login('david', '1234');
      b2.send({ t: 'sub', topics: ['record'] });
      await b2.wait((m) => m.t === 'snap' && m.topic === 'record');
      expect((await call('record.start', { device: 'zariadenie-ktore-neexistuje' })).ok).toBe(true);
      const failed = await b2.wait((m) => m.t === 'evt' && m.topic === 'record' && m.ops.some((o) => o.op === 'upsert' && (o as { row: { error?: string } }).row.error !== undefined), 10_000);
      expect(failed.t).toBe('evt');
      expect((await call('record.start', { device: 'zariadenie-ktore-neexistuje' })).ok).toBe(true); // po chybe sa dá začať znova
      await call('record.stop').catch(() => undefined);
    }
  }, 30_000);

  it('fáza 3: asistent nemôže nahrávať ani meniť katalóg, ale filter si uloží', async () => {
    const asi = await new Client().connect(engine.port);
    await asi.login('asistent', '4321');
    expect(((await asi.cmd('cd.delete', { id: 1 })) as unknown as R).error?.code).toBe('FORBIDDEN');
    expect(((await asi.cmd('category.delete', { id: 1 })) as unknown as R).error?.code).toBe('FORBIDDEN');
    expect(((await asi.cmd('filter.save', { name: 'Môj', query: { field: 'kind', cmp: 'eq', value: 'jingle' } })) as unknown as R).ok).toBe(true);
  });

  it('fáza 4: vlastnosti skladieb, formátová hodina a generovanie plánu', async () => {
    const up = (await call('asset.update', { assetId: ids[0], patch: { tempoBpm: 120, energy: 4, vocal: 'female', era: 2010, mood: 'veselá' } })).result.asset;
    expect(up).toMatchObject({ tempoBpm: 120, energy: 4, vocal: 'female', era: 2010, mood: 'veselá' });
    expect((await call('asset.update', { assetId: ids[0], patch: { energy: 9 } })).ok).toBe(false);
    expect((await call('asset.list', { filter: { op: 'and', items: [{ field: 'vocal', cmp: 'eq', value: 'female' }, { field: 'energy', cmp: 'gte', value: 4 }] } })).result.total).toBe(1);

    expect((await call('rules.set', { artistGapMin: 0, trackGapHours: 0, maxPlaysPerDay: 0, maxSameCategoryRun: 0, maxTempoDelta: 0, maxEnergyDelta: 0 })).ok).toBe(true);
    expect((await call('rules.get')).result.rules.artistGapMin).toBe(0);
    const slot = { type: 'music', label: 'Hit', categoryId: null, assetKind: null, vocal: null, energyMin: null, energyMax: null, tempoMin: null, tempoMax: null, era: null, mood: '' };
    const clock = (await call('clock.save', { name: 'Ranná', slots: [slot, slot, { ...slot, label: 'Žena', vocal: 'female' }] })).result.clock;
    expect((await call('clock.save', { name: 'Ranná', slots: [slot] })).ok).toBe(false);
    ctx4.clockId = clock.id;
    const hours = Array.from({ length: 24 }, (_, h) => (h === 8 || h === 9 ? clock.id : null));
    const gen = (await call('plan.generate', { name: 'Skúšobný deň', days: ['2026-09-07'], hours, seed: 5 })).result;
    expect(gen.items).toHaveLength(6);
    expect(gen.plan.fromMs).toBeLessThan(gen.items[0].atMs);
    // pozícia „Žena“ dostane jedinú skladbu so ženským vokálom
    expect(gen.items.filter((i: { slot: { label: string } }) => i.slot.label === 'Žena').every((i: { assetId: number }) => i.assetId === ids[0])).toBe(true);
    expect((await call('plan.generate', { name: 'Nič', days: ['2026-09-07'], hours: hours.map(() => null) })).ok).toBe(false);
    expect((await call('plan.generate', { name: 'Zlá hodina', days: ['2026-09-07'], hours: hours.map(() => 9999) })).ok).toBe(false);
    ctx4.planId = gen.plan.id;
  });

  it('fáza 4: pravidlá označia porušenia, ručná úprava ich prepočíta', async () => {
    await call('rules.set', { artistGapMin: 0, trackGapHours: 12, maxPlaysPerDay: 1, maxSameCategoryRun: 0, maxTempoDelta: 0, maxEnergyDelta: 0 });
    const gen = (await call('plan.generate', { name: 'Prísny', days: ['2026-09-08'], hours: Array.from({ length: 24 }, (_, h) => (h >= 10 && h <= 14 ? ctx4.clockId : null)), seed: 1 })).result;
    // skladieb je málo, plán musí niektoré pravidlo porušiť a povedať to
    expect(gen.items.some((i: { violations: string[] }) => i.violations.length > 0)).toBe(true);
    const bad = gen.items.find((i: { violations: string[]; slot: { label: string } }) => i.violations.includes('track_gap') && i.slot.label === 'Hit');
    expect(bad).toBeDefined();
    const sug = (await call('plan.suggest', { itemId: bad.id })).result.candidates;
    expect(sug.length).toBeGreaterThan(0);
    const swapped = (await call('plan.replace', { itemId: bad.id, assetId: sug[0].assetId })).result;
    expect(swapped.items.find((i: { id: number }) => i.id === bad.id).assetId).toBe(sug[0].assetId);
    const removed = (await call('plan.remove', { itemId: bad.id })).result;
    expect(removed.items).toHaveLength(gen.items.length - 1);
    const moved = (await call('plan.move', { itemId: removed.items[0].id, direction: 'down' })).result;
    expect(moved.items[0].assetId).toBe(removed.items[1].assetId);
    expect((await call('plan.list')).result.plans.length).toBeGreaterThanOrEqual(2);
    expect((await call('plan.delete', { planId: gen.plan.id })).ok).toBe(true);
    expect((await call('plan.get', { planId: gen.plan.id })).ok).toBe(false);
  });

  it('fáza 4: plán sa dá preniesť do nového playlistu', async () => {
    const r = (await call('plan.apply', { planId: ctx4.planId })).result;
    expect(r.inserted).toBe(6);
    const pls = (await call('playlist.list')).result.playlists;
    expect(pls.some((p: { id: number; name: string }) => p.id === r.playlistId && p.name === 'Skúšobný deň')).toBe(true);
  });

  it('fáza 4: štatistiky a výkaz SOZA z as-run logu', async () => {
    const base = new Date(2026, 8, 7, 9, 0, 0).getTime();
    const add = (i: number, assetId: number | null, kind: 'song' | 'jingle', artist: string, title: string) =>
      engine.asrun.start({ startedAt: base + i * 240_000, endedAt: base + i * 240_000 + 200_000, assetId, kind, artist, title, isrc: 'SK1234567890', composer: 'Autor; X', publisher: 'Vyd "A"', player: 'A', itemId: null, userId: null });
    add(0, ids[0] ?? null, 'song', 'Test', 'Prvá'); add(1, ids[0] ?? null, 'song', 'Test', 'Prvá'); add(2, ids[1] ?? null, 'song', 'Iný', 'Druhá'); add(3, null, 'jingle', 'Rádio', 'Zvučka');
    const st = (await call('stats.query', { from: base - 1000, to: base + 86_400_000 })).result;
    expect(st).toMatchObject({ totalPlays: 4, songPlays: 3 });
    expect(st.topTracks[0]).toMatchObject({ title: 'Prvá', plays: 2 });
    expect(st.topArtists[0]).toMatchObject({ artist: 'Test', plays: 2 });
    expect(st.perHour[9].plays).toBe(3);
    expect(st.perDay).toEqual([{ day: '2026-09-07', plays: 3 }]);

    const port = engine.port;
    const fresh = await new Client().connect(port);
    const tok = ((await fresh.login('david', '1234')) as unknown as { token: string }).token;
    const q = `from=${base - 1000}&to=${base + 86_400_000}`;
    const auth = { headers: { authorization: `Bearer ${tok}` } };
    const csv = await (await fetch(`http://127.0.0.1:${port}/export/soza.csv?${q}`, auth)).text();
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(4); // hlavička a tri skladby, zvučka sa do výkazu nedostane
    expect(lines[1]).toContain('"Autor; X"');
    expect(lines[1]).toContain('"Vyd ""A"""');
    const xr = await fetch(`http://127.0.0.1:${port}/export/soza.xlsx?${q}`, auth);
    expect(xr.status).toBe(200);
    const zip = unzipSync(new Uint8Array(await xr.arrayBuffer()));
    expect(Object.keys(zip)).toEqual(expect.arrayContaining(['xl/workbook.xml', 'xl/worksheets/sheet1.xml', '[Content_Types].xml']));
    const sheet = strFromU8(zip['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain('Vyd &quot;A&quot;');
    expect((sheet.match(/<row /g) ?? []).length).toBe(4);
    expect((await fetch(`http://127.0.0.1:${port}/export/soza.xlsx`)).status).toBe(401);
  });

  it('fáza 4: asistent plány nevytvára ani nemaže, ale pozrie si ich', async () => {
    const asi = await new Client().connect(engine.port);
    await asi.login('asistent', '4321');
    expect(((await asi.cmd('plan.generate', { name: 'X', days: ['2026-09-07'], hours: Array.from({ length: 24 }, () => 1) })) as unknown as R).error?.code).toBe('FORBIDDEN');
    expect(((await asi.cmd('rules.set', { artistGapMin: 1, trackGapHours: 1, maxPlaysPerDay: 1, maxSameCategoryRun: 1, maxTempoDelta: 1, maxEnergyDelta: 1 })) as unknown as R).error?.code).toBe('FORBIDDEN');
    expect(((await asi.cmd('plan.list')) as unknown as R).ok).toBe(true);
    expect(((await asi.cmd('stats.query', { from: 0, to: 1 })) as unknown as R).ok).toBe(true);
  });
});
