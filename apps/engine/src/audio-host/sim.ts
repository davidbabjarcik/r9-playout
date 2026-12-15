import type { PlayerId } from '@r9/protocol';
import type { AudioBridge, HostCommand, HostEvent } from './messages';

interface SimPlayer {
  loadId: number;
  eff: number;
  cutAt: number | null;
  state: 'empty' | 'ready' | 'playing';
  startedAt: number;
  endTimer?: NodeJS.Timeout;
  chainTimer?: NodeJS.Timeout;
  anchorTimer?: NodeJS.Timeout;
}

/**
 * Simulovaný audio host bez zvuku: rovnaké správy a rovnaké časovanie ako skutočný host.
 * Slúži na vývoj bez zvukovej karty a na automatické testy sekvenceru.
 */
export class SimAudio implements AudioBridge {
  private cb: (ev: HostEvent) => void = () => {};
  private pl = new Map<PlayerId, SimPlayer>();
  loadDelayMs = 15;

  onEvent(cb: (ev: HostEvent) => void) {
    this.cb = cb;
    setTimeout(() => this.cb({ type: 'ready' }), 0);
  }

  private get(id: PlayerId): SimPlayer {
    let p = this.pl.get(id);
    if (!p) this.pl.set(id, (p = { loadId: 0, eff: 0, cutAt: null, state: 'empty', startedAt: 0 }));
    return p;
  }

  send(c: HostCommand) {
    switch (c.type) {
      case 'load': {
        const p = this.get(c.player);
        this.clear(p);
        const m = c.markers;
        const loopLen = m.loopStartMs != null && m.loopEndMs != null ? m.loopEndMs - m.loopStartMs : 0;
        const len = Math.max(0, c.durationMs - m.cueInMs + c.introLoops * loopLen);
        Object.assign(p, { loadId: c.loadId, eff: c.cutAtMs != null ? Math.min(len, c.cutAtMs) : len, cutAt: c.cutAtMs, state: 'ready' });
        setTimeout(() => {
          if (p.loadId === c.loadId && p.state === 'ready') this.cb({ type: 'loaded', player: c.player, loadId: c.loadId, ok: true });
        }, this.loadDelayMs);
        return;
      }
      case 'start': return this.start(c.player, 'cmd');
      case 'stop': {
        const p = this.get(c.player);
        if (p.state !== 'playing') return;
        setTimeout(() => this.end(c.player, 'stop'), c.fadeMs);
        return;
      }
      case 'eject': {
        const p = this.get(c.player);
        this.clear(p);
        p.state = 'empty';
        return;
      }
      case 'chain': {
        const from = this.get(c.from);
        if (from.chainTimer) clearTimeout(from.chainTimer);
        from.chainTimer = setTimeout(() => {
          from.chainTimer = undefined;
          if (from.state === 'playing' && this.get(c.to).state === 'ready') this.start(c.to, 'chain');
        }, Math.max(0, c.startAtEngineMs - Date.now()));
        return;
      }
      case 'unchain': {
        const p = this.get(c.from);
        if (p.chainTimer) clearTimeout(p.chainTimer);
        p.chainTimer = undefined;
        return;
      }
      case 'cut': {
        const p = this.get(c.player);
        if (p.state !== 'playing') return;
        if (p.endTimer) clearTimeout(p.endTimer);
        p.endTimer = setTimeout(() => this.end(c.player, 'cut'), Math.max(0, c.atEngineMs - Date.now()));
        return;
      }
      case 'devices':
        this.cb({ type: 'devices', inputs: [], outputs: [{ id: 'default', label: 'Predvolený výstup (simulácia)' }] });
        return;
      default:
    }
  }

  private clear(p: SimPlayer) {
    for (const k of ['endTimer', 'chainTimer', 'anchorTimer'] as const) {
      if (p[k]) clearTimeout(p[k]);
      p[k] = undefined;
    }
  }

  private start(id: PlayerId, via: 'cmd' | 'chain') {
    const p = this.get(id);
    if (p.state !== 'ready') return;
    p.state = 'playing';
    p.startedAt = Date.now();
    this.cb({ type: 'started', player: id, loadId: p.loadId, atEngineMs: p.startedAt, via });
    p.endTimer = setTimeout(() => this.end(id, 'end'), p.eff);
  }

  private end(id: PlayerId, reason: 'end' | 'stop' | 'cut') {
    const p = this.get(id);
    if (p.state !== 'playing') return;
    const at = Date.now();
    // plánovaný štart ďalšej položky prežije prirodzený koniec (ako v skutočnom hoste)
    const chainTimer = reason === 'stop' ? undefined : p.chainTimer;
    this.clear(p);
    p.chainTimer = chainTimer;
    p.state = 'empty';
    this.cb({ type: 'ended', player: id, loadId: p.loadId, atEngineMs: at, playedMs: at - p.startedAt, reason });
  }
}
