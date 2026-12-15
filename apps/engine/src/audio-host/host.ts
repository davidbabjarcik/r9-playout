/// <reference lib="dom" />
import type { Markers, MidiBinding, OutputMode, PlayerId } from '@r9/protocol';
import type { HostCommand, HostEvent, StartVia } from './messages';

declare global {
  interface Window {
    r9host: { send(ev: HostEvent): void; onCommand(cb: (c: HostCommand) => void): void };
  }
  interface AudioContext { setSinkId(id: string): Promise<void> }
}

const send = (ev: HostEvent) => window.r9host.send(ev);

/* ---------- Výstupy ---------- */

interface Out { ctx: AudioContext; master: GainNode }
const outs = new Map<string, Out>();

async function getOut(device: string): Promise<Out> {
  const key = device || 'default';
  let o = outs.get(key);
  if (!o) {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    if (key !== 'default') {
      try { await ctx.setSinkId(key); } catch (e) { send({ type: 'error', message: `Výstup ${key} sa nepodarilo otvoriť: ${String(e)}` }); }
    }
    const master = ctx.createGain();
    master.connect(ctx.destination);
    o = { ctx, master };
    outs.set(key, o);
  }
  if (o.ctx.state !== 'running') await o.ctx.resume();
  return o;
}

/* ---------- Prehrávače ---------- */

interface Seg { offset: number; dur: number }

interface P {
  id: PlayerId;
  loadId: number;
  buffer: AudioBuffer | null;
  out: Out | null;
  trim: GainNode | null;
  gain: GainNode | null;
  markers: Markers | null;
  durationMs: number;
  introLoops: number;
  cutAtMs: number | null;
  gainDb: number;
  state: 'empty' | 'loading' | 'ready' | 'playing';
  sources: AudioBufferSourceNode[];
  startCtx: number;
  startEngine: number;
  effMs: number;
  chain: { to: PlayerId; cancel: () => void; startAt: number } | null;
  startTimer: number | null;
  endTimer: number | null;
  /** Udalosť o štarte už bola odoslaná, plánovaný štart sa už nedá zrušiť. */
  startFired: boolean;
}

const players = new Map<PlayerId, P>();
const get = (id: PlayerId): P => {
  let p = players.get(id);
  if (!p) {
    p = {
      id, loadId: 0, buffer: null, out: null, trim: null, gain: null, markers: null, durationMs: 0, introLoops: 0,
      cutAtMs: null, gainDb: 0, state: 'empty', sources: [], startCtx: 0, startEngine: 0, effMs: 0, chain: null,
      startTimer: null, endTimer: null, startFired: false,
    };
    players.set(id, p);
  }
  return p;
};

let cfg = { outputMode: 'mix' as OutputMode, deviceDefault: 'default', stopOnFaderClose: false };

const dbToLin = (db: number) => Math.pow(10, db / 20);

function releaseNodes(p: P) {
  for (const s of p.sources) { try { s.stop(); } catch { /* ešte nezačal */ } try { s.disconnect(); } catch { /* už odpojený */ } }
  p.sources = [];
  p.gain?.disconnect();
  p.trim?.disconnect();
  p.gain = null;
  p.trim = null;
  if (p.startTimer) clearTimeout(p.startTimer);
  if (p.endTimer) clearTimeout(p.endTimer);
  p.startTimer = p.endTimer = null;
}

function reset(p: P) {
  cancelChain(p);
  releaseNodes(p);
  p.buffer = null;
  p.markers = null;
  p.state = 'empty';
}

function cancelChain(p: P) {
  if (p.chain) {
    p.chain.cancel();
    p.chain = null;
  }
}

async function loadPlayer(c: Extract<HostCommand, { type: 'load' }>) {
  const p = get(c.player);
  reset(p);
  p.loadId = c.loadId;
  p.state = 'loading';
  try {
    const out = await getOut(cfg.outputMode === 'mix' && !c.device ? cfg.deviceDefault : c.device);
    const res = await fetch(c.url);
    if (!res.ok) throw new Error(`Server vrátil ${res.status}`);
    const raw = await res.arrayBuffer();
    const buffer = await out.ctx.decodeAudioData(raw);
    if (p.loadId !== c.loadId) return; // medzitým prišlo nové načítanie
    p.buffer = buffer;
    p.out = out;
    p.markers = c.markers;
    p.durationMs = c.durationMs;
    p.introLoops = c.introLoops;
    p.cutAtMs = c.cutAtMs;
    p.gainDb = c.gainDb;
    p.state = 'ready';
    send({ type: 'loaded', player: c.player, loadId: c.loadId, ok: true });
  } catch (e) {
    if (p.loadId !== c.loadId) return;
    p.state = 'empty';
    send({ type: 'loaded', player: c.player, loadId: c.loadId, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

/** Rozloží položku na segmenty so zacyklením intra. */
function segments(m: Markers, durMs: number, loops: number): Seg[] {
  const cue = m.cueInMs / 1000;
  const end = durMs / 1000;
  if (loops > 0 && m.loopStartMs != null && m.loopEndMs != null && m.loopEndMs > m.loopStartMs) {
    const ls = m.loopStartMs / 1000;
    const le = m.loopEndMs / 1000;
    const out: Seg[] = [{ offset: cue, dur: le - cue }];
    for (let i = 0; i < loops; i++) out.push({ offset: ls, dur: le - ls });
    out.push({ offset: le, dur: end - le });
    return out;
  }
  return [{ offset: cue, dur: end - cue }];
}

/**
 * Naplánuje zvuk presne na čas zvukových hodín `when`.
 * Vracia funkciu na zrušenie, kým zvuk ešte nezačal.
 */
function scheduleStart(p: P, when: number, via: StartVia, fadeInMs: number, curve: 'linear' | 'equal_power' | null, latencyMs?: number) {
  const out = p.out as Out;
  const m = p.markers as Markers;
  const ctx = out.ctx;
  p.trim = ctx.createGain();
  p.trim.gain.value = dbToLin(p.gainDb);
  p.gain = ctx.createGain();
  p.gain.connect(p.trim).connect(out.master);

  const segs = segments(m, p.durationMs, p.introLoops);
  const total = segs.reduce((a, s) => a + s.dur, 0);
  let eff = total * 1000;
  if (p.cutAtMs != null) eff = Math.min(eff, p.cutAtMs);
  p.effMs = eff;

  let t = when;
  const lastEnd = when + eff / 1000;
  for (const s of segs) {
    if (t >= lastEnd) break;
    const dur = Math.min(s.dur, lastEnd - t);
    const src = ctx.createBufferSource();
    src.buffer = p.buffer;
    src.connect(p.gain);
    src.start(t, s.offset, dur);
    p.sources.push(src);
    t += s.dur;
  }

  const g = p.gain.gain;
  g.setValueAtTime(fadeInMs > 0 ? 0 : 1, 0);
  if (fadeInMs > 0) {
    if (curve === 'equal_power') {
      const n = 64;
      g.setValueCurveAtTime(Float32Array.from({ length: n }, (_, i) => Math.sin((i / (n - 1)) * Math.PI / 2)), when, fadeInMs / 1000);
    } else {
      g.setValueAtTime(0, when);
      g.linearRampToValueAtTime(1, when + fadeInMs / 1000);
    }
  }
  const fadeOutMs = p.cutAtMs != null && eff === p.cutAtMs ? Math.max(m.fadeOutMs, 1200) : m.fadeOutMs;
  if (fadeOutMs > 0 && eff > fadeOutMs) {
    const from = lastEnd - fadeOutMs / 1000;
    g.setValueAtTime(1, Math.max(from, when + fadeInMs / 1000));
    g.linearRampToValueAtTime(0, lastEnd);
  }

  const delayMs = Math.max(0, (when - ctx.currentTime) * 1000);
  const outLat = (ctx.outputLatency || ctx.baseLatency || 0) * 1000;
  const startEngine = Date.now() + delayMs + outLat;
  p.startCtx = when;
  p.startEngine = startEngine;
  p.state = 'playing';
  p.startFired = false;

  const fire = () => {
    p.startTimer = null;
    p.startFired = true;
    send({ type: 'started', player: p.id, loadId: p.loadId, atEngineMs: Math.round(startEngine), via, latencyMs });
  };
  if (delayMs < 15) fire();
  else p.startTimer = window.setTimeout(fire, delayMs);

  const loadId = p.loadId;
  const last = p.sources[p.sources.length - 1];
  if (last) {
    last.onended = () => {
      if (p.loadId !== loadId || p.state !== 'playing') return;
      finish(p, p.cutAtMs != null && eff === p.cutAtMs ? 'cut' : 'end');
    };
  }
  return () => {
    // zrušenie pred štartom; ak už zvuk beží, plán sa nedá vziať späť
    if (p.startFired) return;
    if (p.startTimer) clearTimeout(p.startTimer);
    p.startTimer = null;
    releaseNodes(p);
    p.state = 'ready';
  };
}

function finish(p: P, reason: 'end' | 'stop' | 'cut' | 'error') {
  const at = Date.now();
  const loadId = p.loadId;
  const played = Math.max(0, Math.min(p.effMs, at - p.startEngine));
  // Pri prirodzenom konci plánovaný štart ďalšej položky ostáva (môže začať o chvíľu, napr. správy o celej).
  if (reason === 'end' || reason === 'cut') p.chain = null;
  else cancelChain(p);
  releaseNodes(p);
  p.buffer = null;
  p.state = 'empty';
  send({ type: 'ended', player: p.id, loadId, atEngineMs: at, playedMs: Math.round(played), reason });
}

function posMs(p: P): number {
  if (!p.out) return 0;
  return Math.max(0, Math.min(p.effMs, (p.out.ctx.currentTime - p.startCtx) * 1000));
}

function startNow(id: PlayerId, via: StartVia, latencyStart?: number) {
  const p = get(id);
  if (p.state !== 'ready' || !p.out) return;
  const ctx = p.out.ctx;
  // v režime Mix: ak už iná skladba hrá za svojím mixovacím bodom, nechá sa vyfadovať
  if (cfg.outputMode === 'mix') {
    for (const q of players.values()) {
      if (q === p || q.state !== 'playing' || !q.markers || !q.gain || !q.out) continue;
      const m = q.markers;
      if (m.mixStartMs == null || m.mixEndMs == null || m.mixEndMs <= m.mixStartMs) continue;
      const loopLen = m.loopStartMs != null && m.loopEndMs != null ? m.loopEndMs - m.loopStartMs : 0;
      const mixRel = m.mixStartMs - m.cueInMs + q.introLoops * loopLen;
      if (posMs(q) < mixRel) continue;
      const f = (m.mixEndMs - m.mixStartMs) / 1000;
      const now = q.out.ctx.currentTime;
      q.gain.gain.cancelScheduledValues(now);
      q.gain.gain.setValueAtTime(q.gain.gain.value, now);
      q.gain.gain.linearRampToValueAtTime(0, now + f);
    }
  }
  const when = ctx.currentTime + 0.002;
  const latency = latencyStart !== undefined ? performance.now() - latencyStart : undefined;
  scheduleStart(p, when, via, p.markers?.fadeInMs ?? 0, null, latency);
}

function stopPlayer(id: PlayerId, fadeMs: number) {
  const p = get(id);
  if (p.state !== 'playing' || !p.gain || !p.out) return;
  cancelChain(p);
  const ctx = p.out.ctx;
  if (fadeMs > 0) {
    const now = ctx.currentTime;
    p.gain.gain.cancelScheduledValues(now);
    p.gain.gain.setValueAtTime(p.gain.gain.value, now);
    p.gain.gain.linearRampToValueAtTime(0, now + fadeMs / 1000);
    const loadId = p.loadId;
    window.setTimeout(() => { if (p.loadId === loadId && p.state === 'playing') finish(p, 'stop'); }, fadeMs);
  } else {
    finish(p, 'stop');
  }
}

function chain(c: Extract<HostCommand, { type: 'chain' }>) {
  const from = get(c.from);
  const to = get(c.to);
  if (from.state !== 'playing' || to.state !== 'ready' || !to.out || !from.out) return;
  if (from.chain && from.chain.to === c.to && Math.abs(from.chain.startAt - c.startAtEngineMs) < 5) return;
  cancelChain(from);
  const ctx = to.out.ctx;
  // Čas štartu je „počuteľný“ čas enginu (vrátane výstupnej latencie), preto sa do plánu zvuku premieta takto:
  // v jednom grafe sa kotví na štart predchádzajúcej položky (presne na vzorku), inak cez systémové hodiny.
  const outLat = (ctx.outputLatency || ctx.baseLatency || 0) * 1000;
  let when: number;
  if (from.out === to.out) when = from.startCtx + (c.startAtEngineMs - from.startEngine) / 1000;
  else when = ctx.currentTime + (c.startAtEngineMs - Date.now() - outLat) / 1000;
  when = Math.max(when, ctx.currentTime + 0.002);
  const fade = Math.max(0, c.fadeFromMs);
  const cancelTo = scheduleStart(to, when, 'chain', fade, c.curve, undefined);
  let fromCtxWhen = 0;
  if (fade > 0 && from.gain && from.out === to.out) {
    // prechod: dolaďuje sa len, ak oba bežia v jednom grafe (režim Mix)
    fromCtxWhen = when;
    const g = from.gain.gain;
    const n = 64;
    g.cancelScheduledValues(fromCtxWhen);
    g.setValueCurveAtTime(
      Float32Array.from({ length: n }, (_, i) => (c.curve === 'equal_power' ? Math.cos((i / (n - 1)) * Math.PI / 2) : 1 - i / (n - 1))),
      fromCtxWhen, fade / 1000,
    );
  }
  const snapshotGain = from.gain;
  from.chain = {
    to: c.to,
    startAt: c.startAtEngineMs,
    cancel: () => {
      cancelTo?.();
      if (fromCtxWhen && snapshotGain) snapshotGain.gain.cancelScheduledValues(fromCtxWhen);
    },
  };
}

function cut(c: Extract<HostCommand, { type: 'cut' }>) {
  const p = get(c.player);
  if (p.state !== 'playing' || !p.gain || !p.out) return;
  const ctx = p.out.ctx;
  const endCtx = ctx.currentTime + Math.max(0, c.atEngineMs - Date.now()) / 1000;
  const fade = 1.2;
  const g = p.gain.gain;
  g.cancelScheduledValues(ctx.currentTime);
  g.setValueAtTime(g.value, ctx.currentTime);
  g.setValueAtTime(1, Math.max(ctx.currentTime, endCtx - fade));
  g.linearRampToValueAtTime(0, endCtx);
  p.effMs = Math.min(p.effMs, (endCtx - p.startCtx) * 1000);
  const loadId = p.loadId;
  if (p.endTimer) clearTimeout(p.endTimer);
  p.endTimer = window.setTimeout(() => { if (p.loadId === loadId && p.state === 'playing') finish(p, 'cut'); }, Math.max(0, c.atEngineMs - Date.now()) + 30);
  for (const s of p.sources) { try { s.stop(endCtx + 0.05); } catch { /* už skončil */ } }
}

/* ---------- Jingle (prekrývanie cez vysielanie) ---------- */

const jingleCache = new Map<string, AudioBuffer>();

async function playJingle(c: Extract<HostCommand, { type: 'jingle' }>) {
  const out = await getOut(c.device || cfg.deviceDefault);
  const key = c.url.split('?')[0] as string;
  let buf = jingleCache.get(key);
  if (!buf) {
    const res = await fetch(c.url);
    buf = await out.ctx.decodeAudioData(await res.arrayBuffer());
    if (jingleCache.size > 40) jingleCache.delete(jingleCache.keys().next().value as string);
    jingleCache.set(key, buf);
  }
  const src = out.ctx.createBufferSource();
  const g = out.ctx.createGain();
  g.gain.value = dbToLin(c.gainDb);
  src.buffer = buf;
  src.connect(g).connect(out.master);
  src.start();
}

/* ---------- MIDI ---------- */

let midi: MIDIAccess | null = null;
let bindings: MidiBinding[] = [];
let learn: { player: PlayerId; action: 'start' | 'stop' | 'cueNext' } | null = null;
let midiInputId = '';
const lastOpen = new Map<string, boolean>();

async function initMidi() {
  try {
    midi = await navigator.requestMIDIAccess({ sysex: false });
    midi.onstatechange = () => { attachMidi(); void listDevices(); };
    attachMidi();
  } catch (e) {
    send({ type: 'midi.log', message: 'MIDI nie je dostupné: ' + String(e) });
  }
}

function attachMidi() {
  if (!midi) return;
  for (const input of midi.inputs.values()) {
    input.onmidimessage = !midiInputId || input.id === midiInputId ? onMidi : null;
  }
}

function onMidi(ev: MIDIMessageEvent) {
  const d = ev.data;
  if (!d || d.length < 2) return;
  const status = (d[0] as number) & 0xf0;
  const num = d[1] as number;
  const val = d[2] ?? 0;
  let trigger: string;
  let open: boolean;
  if (status === 0x90 && val > 0) { trigger = `note:${num}`; open = true; }
  else if (status === 0x80 || (status === 0x90 && val === 0)) { trigger = `note:${num}`; open = false; }
  else if (status === 0xb0) {
    trigger = `cc:${num}`;
    const thr = bindings.find((b) => b.trigger === trigger)?.threshold ?? 64;
    open = val >= thr;
  } else return;

  if (learn) {
    if (!open) return;
    const b: MidiBinding = { trigger, action: learn.action, player: learn.player, ...(trigger.startsWith('cc:') ? { threshold: 64 } : {}) };
    learn = null;
    send({ type: 'midi.learned', binding: b });
    return;
  }
  const prev = lastOpen.get(trigger);
  lastOpen.set(trigger, open);
  if (prev === open) return;
  for (const b of bindings) {
    if (b.trigger !== trigger) continue;
    if (open) {
      if (b.action === 'start') startNow(b.player, 'midi', ev.timeStamp);
      else if (b.action === 'stop') stopPlayer(b.player, 0);
      else send({ type: 'midi.cueNext', player: b.player });
    } else if (b.action === 'start' && cfg.stopOnFaderClose) {
      stopPlayer(b.player, 0);
      send({ type: 'midi.cueNext', player: b.player });
    }
  }
}

async function listDevices() {
  const inputs = midi ? [...midi.inputs.values()].map((i) => ({ id: i.id, name: i.name ?? i.id })) : [];
  let outputs: { id: string; label: string }[] = [];
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    outputs = devs.filter((d) => d.kind === 'audiooutput').map((d) => ({ id: d.deviceId, label: d.label || d.deviceId }));
  } catch { /* bez oprávnenia */ }
  send({ type: 'devices', inputs, outputs });
}

/* ---------- Príkazy ---------- */

window.r9host.onCommand((c) => {
  switch (c.type) {
    case 'load': void loadPlayer(c); break;
    case 'start': startNow(c.player, 'cmd'); break;
    case 'stop': stopPlayer(c.player, c.fadeMs); break;
    case 'eject': reset(get(c.player)); break;
    case 'chain': chain(c); break;
    case 'unchain': cancelChain(get(c.from)); break;
    case 'cut': cut(c); break;
    case 'jingle': void playJingle(c).catch((e) => send({ type: 'error', message: 'Jingel: ' + String(e) })); break;
    case 'config':
      cfg = { outputMode: c.outputMode, deviceDefault: c.deviceDefault, stopOnFaderClose: c.stopOnFaderClose };
      bindings = c.midiBindings;
      midiInputId = c.midiInputId;
      attachMidi();
      break;
    case 'learn': learn = c.player && c.action ? { player: c.player, action: c.action } : null; break;
    case 'devices': void listDevices(); break;
  }
});

setInterval(() => {
  for (const p of players.values()) {
    if (p.state === 'playing') send({ type: 'anchor', player: p.id, loadId: p.loadId, posMs: Math.round(posMs(p)), atEngineMs: Date.now() });
  }
}, 5000);

void (async () => {
  try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch { /* bez mikrofónu sa názvy zariadení nezískajú */ }
  await initMidi();
  await listDevices();
  send({ type: 'ready' });
})();
