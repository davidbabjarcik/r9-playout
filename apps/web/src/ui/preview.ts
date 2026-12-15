import type { Asset } from '@r9/protocol';
import { client } from '../net/client';

const dbToLin = (db: number) => Math.pow(10, db / 20);

/** Odposluch v prehliadači (slúchadlá), nikdy nejde do vysielania. */
class Preview {
  private ctx: AudioContext | null = null;
  private buffers = new Map<number, Promise<AudioBuffer>>();
  private nodes: AudioScheduledSourceNode[] = [];
  private startCtx = 0;
  private fromMs = 0;
  private loop: { startMs: number; endMs: number } | null = null;
  private playing = false;
  assetId: number | null = null;
  onStop: () => void = () => {};

  private context() {
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state !== 'running') void this.ctx.resume();
    return this.ctx;
  }

  load(assetId: number): Promise<AudioBuffer> {
    let b = this.buffers.get(assetId);
    if (!b) {
      b = fetch(`/media/${assetId}?token=${client.token ?? ''}`)
        .then((r) => {
          if (!r.ok) throw new Error('Súbor sa nepodarilo načítať');
          return r.arrayBuffer();
        })
        .then((raw) => this.context().decodeAudioData(raw));
      this.buffers.set(assetId, b);
      if (this.buffers.size > 6) this.buffers.delete(this.buffers.keys().next().value as number);
      b.catch(() => this.buffers.delete(assetId));
    }
    return b;
  }

  invalidate(assetId: number) {
    this.buffers.delete(assetId);
  }

  async play(asset: Asset, fromMs: number, opts: { toMs?: number; loop?: { startMs: number; endMs: number } } = {}) {
    this.stop(false);
    const buf = await this.load(asset.id);
    const ctx = this.context();
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    g.gain.value = dbToLin((asset.gainDbAuto ?? 0) + (asset.gainDbManual ?? 0));
    src.buffer = buf;
    src.connect(g).connect(ctx.destination);
    if (opts.loop) {
      src.loop = true;
      src.loopStart = opts.loop.startMs / 1000;
      src.loopEnd = opts.loop.endMs / 1000;
    }
    const dur = opts.toMs != null ? Math.max(0, (opts.toMs - fromMs) / 1000) : undefined;
    src.start(0, fromMs / 1000, opts.loop ? undefined : dur);
    src.onended = () => {
      if (this.nodes.includes(src)) {
        this.nodes = [];
        this.playing = false;
        this.onStop();
      }
    };
    this.nodes = [src];
    this.startCtx = ctx.currentTime;
    this.fromMs = fromMs;
    this.loop = opts.loop ?? null;
    this.assetId = asset.id;
    this.playing = true;
  }

  /** Prechod A do B: A hrá do konca prechodu, B nabieha podľa mixovacích značiek A. */
  async playTransition(a: Asset, b: Asset) {
    this.stop(false);
    const [ba, bb] = await Promise.all([this.load(a.id), this.load(b.id)]);
    const ctx = this.context();
    const m = a.markers;
    const mixStart = m.mixStartMs ?? Math.max(0, a.durationMs - 8000);
    const mixEnd = m.mixEndMs ?? a.durationMs;
    const fadeS = Math.max(0.5, (mixEnd - mixStart) / 1000);
    const lead = Math.max(0, mixStart - 8000);
    const t0 = ctx.currentTime + 0.05;
    const tMix = t0 + (mixStart - lead) / 1000;
    const make = (buf: AudioBuffer, asset: Asset) => {
      const src = ctx.createBufferSource();
      const trim = ctx.createGain();
      trim.gain.value = dbToLin((asset.gainDbAuto ?? 0) + (asset.gainDbManual ?? 0));
      const fade = ctx.createGain();
      src.buffer = buf;
      src.connect(fade).connect(trim).connect(ctx.destination);
      return { src, fade };
    };
    const A = make(ba, a);
    const B = make(bb, b);
    A.src.start(t0, lead / 1000);
    B.src.start(tMix, b.markers.cueInMs / 1000);
    const n = 64;
    A.fade.gain.setValueAtTime(1, t0);
    A.fade.gain.setValueCurveAtTime(Float32Array.from({ length: n }, (_, i) => Math.cos((i / (n - 1)) * Math.PI / 2)), tMix, fadeS);
    B.fade.gain.setValueAtTime(0, t0);
    B.fade.gain.setValueCurveAtTime(Float32Array.from({ length: n }, (_, i) => Math.sin((i / (n - 1)) * Math.PI / 2)), tMix, fadeS);
    A.src.stop(tMix + fadeS + 0.05);
    B.src.stop(tMix + fadeS + 10);
    B.src.onended = () => { this.playing = false; this.nodes = []; this.onStop(); };
    this.nodes = [A.src, B.src];
    this.startCtx = t0;
    this.fromMs = lead;
    this.loop = null;
    this.assetId = a.id;
    this.playing = true;
  }

  stop(notify = true) {
    for (const n of this.nodes) { try { n.stop(); } catch { /* už zastavený */ } }
    this.nodes = [];
    const was = this.playing;
    this.playing = false;
    if (was && notify) this.onStop();
  }

  isPlaying() {
    return this.playing;
  }

  positionMs(): number | null {
    if (!this.playing || !this.ctx) return null;
    let p = this.fromMs + (this.ctx.currentTime - this.startCtx) * 1000;
    if (this.loop && p >= this.loop.endMs) {
      const len = this.loop.endMs - this.loop.startMs;
      p = this.loop.startMs + ((p - this.loop.startMs) % len);
    }
    return p;
  }
}

export const preview = new Preview();
