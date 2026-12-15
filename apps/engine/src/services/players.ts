import { suggestFit } from '@r9/core';
import {
  PLAYER_IDS, Topics,
  type ClockState, type Op, type PlayerId, type PlayerState, type PlaylistItem,
} from '@r9/protocol';
import type { AudioBridge, HostEvent } from '../audio-host/messages';
import type { AsRunService } from './asrun';
import { AppError, type LibraryService } from './library';
import type { NowPlayingService } from './nowplaying';
import type { PlaylistService } from './playlist';
import type { SettingsService } from './settings';
import type { JingleService } from './jingles';

interface Internal extends PlayerState {
  loadId: number;
  asrunId: number | null;
  /** Naplnené automaticky (nie ručne operátorom). */
  auto: boolean;
}

export interface PlayersDeps {
  bridge: AudioBridge;
  library: LibraryService;
  playlist: PlaylistService;
  settings: SettingsService;
  asrun: AsRunService;
  nowPlaying: NowPlayingService;
  jingles: JingleService;
  publish: (topic: string, ops: Op[]) => void;
  mediaUrl: (assetId: number) => string;
  now?: () => number;
}

const blank = (id: PlayerId): Internal => ({
  id, phase: 'empty', itemId: null, assetId: null, title: '', artist: '', kind: null,
  startedAt: null, anchorPosMs: 0, anchorAt: null, durationMs: 0, fileDurationMs: 0, cueInMs: 0, introEndMs: null, outroStartMs: null,
  output: '', gainDb: 0, error: null, loadId: 0, asrunId: null, auto: false,
});

export class PlayersService {
  private p: Record<PlayerId, Internal> = { A: blank('A'), B: blank('B'), C: blank('C'), D: blank('D') };
  private loadCounter = 0;
  private fireCounter = 0;
  private learning: ClockState['learning'] = null;
  private inputs: ClockState['midiInputs'] = [];
  private outputs: ClockState['outputDevices'] = [];
  private lastUserId: number | null = null;
  private now: () => number;
  private disposed = false;

  constructor(private d: PlayersDeps) {
    this.now = d.now ?? Date.now;
    d.bridge.onEvent((ev) => { if (!this.disposed) this.onHost(ev); });
  }

  dispose() {
    this.disposed = true;
  }

  /* ---------- Snímky a publikovanie ---------- */

  snapshot(): PlayerState[] {
    return PLAYER_IDS.map((id) => this.pub(this.p[id]));
  }

  private pub(i: Internal): PlayerState {
    const { loadId: _l, asrunId: _a, auto: _u, ...rest } = i;
    return rest;
  }

  private publishPlayer(id: PlayerId) {
    this.d.publish(Topics.players, [{ op: 'upsert', entity: 'player', id, row: this.pub(this.p[id]) }]);
    this.publishClock();
  }

  clockState(): ClockState {
    const s = this.d.settings.get();
    const items = this.d.playlist.items(this.d.playlist.mainId, s.outputMode);
    const now = this.now();
    const nf = items.find((x) => x.status === 'planned' && x.fixedPolicy !== 'none' && x.fixedTimeMs != null && x.fixedTimeMs > now - 1000);
    return {
      nextFixed: nf && nf.fixedTimeMs != null ? { itemId: nf.id, title: nf.title, kind: nf.kind, atMs: nf.fixedTimeMs, policy: nf.fixedPolicy } : null,
      onAir: PLAYER_IDS.some((id) => this.p[id].phase === 'playing'),
      mode: s.mode,
      outputMode: s.outputMode,
      mainPlaylistId: this.d.playlist.mainId,
      learning: this.learning,
      midiInputs: this.inputs,
      outputDevices: this.outputs,
      settings: s,
    };
  }

  publishClock() {
    this.d.publish(Topics.clock, [{ op: 'upsert', entity: 'clock', id: 'clock', row: this.clockState() }]);
  }

  /* ---------- Konfigurácia hostu ---------- */

  pushConfig() {
    const s = this.d.settings.get();
    this.d.bridge.send({
      type: 'config', outputMode: s.outputMode, deviceDefault: s.deviceDefault, deviceByPlayer: s.deviceByPlayer,
      midiInputId: s.midiInputId, midiBindings: s.midiBindings, stopOnFaderClose: s.stopOnFaderClose,
    });
  }

  /* ---------- Príkazy ---------- */

  private player(id: PlayerId): Internal {
    return this.p[id];
  }

  private deviceFor(id: PlayerId, item: PlaylistItem): string {
    const s = this.d.settings.get();
    if (item.output) return item.output;
    return s.outputMode === 'separate' ? s.deviceByPlayer[id] ?? s.deviceDefault : s.deviceDefault;
  }

  load(id: PlayerId, itemId: number, auto = false) {
    const pl = this.player(id);
    if (pl.phase === 'playing') throw new AppError('CONFLICT', `Prehrávač ${id} práve hrá`);
    if (pl.phase === 'loading' || pl.phase === 'ready') this.eject(id, true);
    const s = this.d.settings.get();
    const item = this.d.playlist.get(itemId, s.outputMode);
    if (item.assetId == null) throw new AppError('BAD_REQUEST', 'Položka nemá zvuk');
    if (PLAYER_IDS.some((x) => this.p[x].itemId === itemId)) throw new AppError('CONFLICT', 'Položka je už načítaná v inom prehrávači');
    const asset = this.d.library.require(item.assetId);
    const m = asset.markers;
    const loopLen = m.loopStartMs != null && m.loopEndMs != null ? m.loopEndMs - m.loopStartMs : 0;
    const extra = item.introLoops * loopLen;
    const introRel = m.introEndMs != null ? Math.max(0, m.introEndMs - m.cueInMs + extra) : null;
    const outroRel = m.outroStartMs != null ? Math.max(0, m.outroStartMs - m.cueInMs + extra) : null;
    const loadId = ++this.loadCounter;
    Object.assign(pl, blank(id), {
      phase: 'loading', itemId, assetId: asset.id, title: asset.title, artist: asset.artist, kind: asset.kind,
      durationMs: item.effectiveMs, fileDurationMs: asset.durationMs, cueInMs: m.cueInMs, introEndMs: introRel, outroStartMs: outroRel,
      output: this.deviceFor(id, item), gainDb: this.d.library.gainDb(asset), loadId, auto,
    } satisfies Partial<Internal>);
    this.d.playlist.setStatus(itemId, 'loaded');
    this.d.bridge.send({
      type: 'load', player: id, loadId, assetId: asset.id, url: this.d.mediaUrl(asset.id),
      gainDb: pl.gainDb, device: pl.output, markers: m, durationMs: asset.durationMs,
      introLoops: item.introLoops, cutAtMs: item.cutAtMs,
    });
    this.publishPlayer(id);
    this.emitItem(itemId);
  }

  start(id: PlayerId, userId: number | null) {
    const pl = this.player(id);
    if (pl.phase !== 'ready') throw new AppError('CONFLICT', `Prehrávač ${id} nie je pripravený`);
    this.lastUserId = userId;
    this.d.bridge.send({ type: 'start', player: id });
  }

  stop(id: PlayerId, fadeMs = 0) {
    const pl = this.player(id);
    if (pl.phase !== 'playing') throw new AppError('CONFLICT', `Prehrávač ${id} nehrá`);
    this.d.bridge.send({ type: 'stop', player: id, fadeMs });
  }

  eject(id: PlayerId, silent = false) {
    const pl = this.player(id);
    if (pl.phase === 'playing') throw new AppError('CONFLICT', `Prehrávač ${id} práve hrá, najprv ho zastav`);
    const itemId = pl.itemId;
    this.d.bridge.send({ type: 'eject', player: id });
    Object.assign(pl, blank(id)); // na mieste, aby ostali platné odkazy v load()
    if (itemId != null) {
      try { this.d.playlist.setStatus(itemId, 'planned'); } catch { /* položka už nemusí existovať */ }
    }
    if (!silent) {
      this.publishPlayer(id);
      if (itemId != null) this.emitItem(itemId);
      this.afterChange();
    }
  }

  /** Načíta najbližšiu čakajúcu položku do zadaného alebo prvého voľného prehrávača. */
  cueNext(id?: PlayerId) {
    const s = this.d.settings.get();
    const next = this.d.playlist.nextPlanned(this.d.playlist.mainId, s.outputMode);
    if (!next) throw new AppError('NOT_FOUND', 'V playliste nie je ďalšia položka');
    const target = id ?? PLAYER_IDS.find((x) => this.p[x].phase === 'empty');
    if (!target) throw new AppError('CONFLICT', 'Žiadny prehrávač nie je voľný');
    this.load(target, next.id, false);
  }

  setMode(mode: 'live_assist' | 'auto' | 'manual', userId: number | null) {
    this.d.settings.set({ mode }, userId);
    this.pushConfig();
    this.afterChange();
    this.publishClock();
  }

  setOutputMode(outputMode: 'mix' | 'separate', userId: number | null) {
    this.d.settings.set({ outputMode }, userId);
    this.pushConfig();
    this.afterChange();
    this.publishClock();
  }

  fireJingle(buttonId: number, userId: number | null) {
    const b = this.d.jingles.button(buttonId);
    if (b.assetId == null) throw new AppError('BAD_REQUEST', 'Tlačidlo nemá priradený zvuk');
    const a = this.d.library.require(b.assetId);
    const s = this.d.settings.get();
    const now = this.now();
    this.d.bridge.send({ type: 'jingle', url: this.d.mediaUrl(a.id), gainDb: this.d.library.gainDb(a), device: s.deviceDefault, fireId: ++this.fireCounter });
    this.d.asrun.start({
      startedAt: now, endedAt: now + a.durationMs, assetId: a.id, kind: a.kind, artist: a.artist, title: a.title, isrc: a.isrc,
      composer: a.composer, publisher: a.publisher, player: 'J', itemId: null, userId,
    });
  }

  learnStart(player: PlayerId, action: 'start' | 'stop' | 'cueNext') {
    this.learning = { player, action };
    this.d.bridge.send({ type: 'learn', player, action });
    this.publishClock();
  }

  learnCancel() {
    this.learning = null;
    this.d.bridge.send({ type: 'learn', player: null, action: null });
    this.publishClock();
  }

  /* ---------- Udalosti z audio hostu ---------- */

  private onHost(ev: HostEvent) {
    switch (ev.type) {
      case 'ready':
        this.pushConfig();
        this.d.bridge.send({ type: 'devices' });
        this.autoload();
        break;
      case 'devices':
        this.inputs = ev.inputs;
        this.outputs = ev.outputs;
        this.publishClock();
        break;
      case 'loaded': return this.onLoaded(ev);
      case 'started': return this.onStarted(ev);
      case 'ended': return this.onEnded(ev);
      case 'anchor': {
        const pl = this.p[ev.player];
        if (pl.loadId !== ev.loadId || pl.phase !== 'playing') return;
        pl.anchorPosMs = ev.posMs;
        pl.anchorAt = ev.atEngineMs;
        this.publishPlayer(ev.player);
        break;
      }
      case 'midi.learned': {
        const s = this.d.settings.get();
        const rest = s.midiBindings.filter((b) => !(b.player === ev.binding.player && b.action === ev.binding.action) && b.trigger !== ev.binding.trigger);
        this.d.settings.set({ midiBindings: [...rest, ev.binding] }, this.lastUserId);
        this.learning = null;
        this.pushConfig();
        this.publishClock();
        break;
      }
      case 'midi.cueNext':
        try { this.cueNext(ev.player); } catch { /* nie je čo načítať */ }
        break;
      case 'error':
        console.error('[audio-host]', ev.message);
        break;
      case 'midi.log':
        break;
    }
  }

  private onLoaded(ev: Extract<HostEvent, { type: 'loaded' }>) {
    const pl = this.p[ev.player];
    if (pl.loadId !== ev.loadId) return;
    if (ev.ok) {
      pl.phase = 'ready';
      this.publishPlayer(ev.player);
      this.afterChange();
      return;
    }
    pl.phase = 'error';
    pl.error = ev.error ?? 'Načítanie zlyhalo';
    const itemId = pl.itemId;
    if (itemId != null) {
      this.d.playlist.setStatus(itemId, 'skipped');
      this.emitItem(itemId);
    }
    this.publishPlayer(ev.player);
    setTimeout(() => {
      if (this.p[ev.player].loadId === ev.loadId && this.p[ev.player].phase === 'error') {
        this.p[ev.player] = blank(ev.player);
        this.publishPlayer(ev.player);
        this.afterChange();
      }
    }, 3000).unref?.();
  }

  private onStarted(ev: Extract<HostEvent, { type: 'started' }>) {
    const pl = this.p[ev.player];
    if (pl.loadId !== ev.loadId || (pl.phase !== 'ready' && pl.phase !== 'loading')) return;
    pl.phase = 'playing';
    pl.startedAt = ev.atEngineMs;
    pl.anchorPosMs = 0;
    pl.anchorAt = ev.atEngineMs;
    const itemId = pl.itemId;
    if (itemId != null) this.d.playlist.setStatus(itemId, 'playing');
    const a = pl.assetId != null ? this.d.library.get(pl.assetId) : null;
    pl.asrunId = this.d.asrun.start({
      startedAt: ev.atEngineMs, assetId: pl.assetId, kind: pl.kind ?? 'song', artist: pl.artist, title: pl.title,
      isrc: a?.isrc ?? '', composer: a?.composer ?? '', publisher: a?.publisher ?? '', player: pl.id, itemId, userId: this.lastUserId,
    }).id;
    this.refreshNowPlaying();
    this.publishPlayer(ev.player);
    if (itemId != null) this.emitItem(itemId);
    this.afterChange();
  }

  private onEnded(ev: Extract<HostEvent, { type: 'ended' }>) {
    const pl = this.p[ev.player];
    if (pl.loadId !== ev.loadId) return;
    const itemId = pl.itemId;
    if (pl.asrunId != null) this.d.asrun.end(pl.asrunId, ev.atEngineMs, ev.playedMs);
    if (itemId != null) {
      try { this.d.playlist.setStatus(itemId, ev.reason === 'error' ? 'skipped' : 'played'); } catch { /* vymazaná */ }
    }
    this.p[ev.player] = blank(ev.player);
    this.refreshNowPlaying();
    this.publishPlayer(ev.player);
    if (itemId != null) this.emitItem(itemId);
    this.afterChange();
  }

  private refreshNowPlaying() {
    const playing = PLAYER_IDS.map((x) => this.p[x]).filter((x) => x.phase === 'playing' && x.startedAt != null).sort((a, b) => (b.startedAt as number) - (a.startedAt as number));
    const cur = playing[0];
    this.d.nowPlaying.file = this.d.settings.get().nowPlayingFile;
    this.d.nowPlaying.setCurrent(cur && cur.kind ? { artist: cur.artist, title: cur.title, kind: cur.kind, startedAt: cur.startedAt as number, durationMs: cur.durationMs } : null);
    const s = this.d.settings.get();
    const next = this.d.playlist.nextToPlay(this.d.playlist.mainId, s.outputMode);
    this.d.nowPlaying.setNext(next ? { artist: next.artist, title: next.title, kind: next.kind } : null);
  }

  /* ---------- Sekvencer ---------- */

  private emitItem(itemId: number) {
    try {
      const s = this.d.settings.get();
      const item = this.d.playlist.get(itemId, s.outputMode);
      this.d.publish(Topics.playlist(item.playlistId), [{ op: 'upsert', entity: 'item', id: item.id, row: this.withStarted(item) }]);
    } catch { /* položka už neexistuje */ }
  }

  /** Doplní skutočný štart hrajúcim položkám. */
  withStarted(item: PlaylistItem): PlaylistItem {
    const pl = PLAYER_IDS.map((x) => this.p[x]).find((x) => x.itemId === item.id && x.phase === 'playing');
    return pl ? { ...item, startedAt: pl.startedAt } : item;
  }

  itemsView(playlistId: number): PlaylistItem[] {
    const s = this.d.settings.get();
    return this.d.playlist.items(playlistId, s.outputMode).map((x) => this.withStarted(x));
  }

  /** Volá sa po každej zmene, ktorá môže ovplyvniť, čo sa má načítať alebo reťaziť. */
  afterChange() {
    this.reconcileNext();
    this.autoFit();
    this.autoload();
    this.refreshChain();
    this.refreshNowPlaying();
    this.publishClock();
  }

  /** Playlist sa zmenil: automaticky načítaná položka už nemusí byť tá najbližšia. */
  private reconcileNext() {
    const s = this.d.settings.get();
    const next = this.d.playlist.nextToPlay(this.d.playlist.mainId, s.outputMode);
    for (const id of PLAYER_IDS) {
      const pl = this.p[id];
      if (pl.phase !== 'ready' && pl.phase !== 'loading') continue;
      if (!pl.auto) continue;
      const exists = pl.itemId != null && this.d.playlist.items(this.d.playlist.mainId, s.outputMode).some((x) => x.id === pl.itemId);
      if (!exists || (next && pl.itemId !== next.id && s.mode !== 'manual')) this.eject(id, true), this.publishPlayer(id);
    }
  }

  private autoload() {
    const s = this.d.settings.get();
    if (s.mode === 'manual') return;
    const busy = PLAYER_IDS.some((x) => this.p[x].phase === 'ready' || this.p[x].phase === 'loading');
    if (busy) return;
    const free = PLAYER_IDS.find((x) => this.p[x].phase === 'empty');
    if (!free) return;
    const next = this.d.playlist.nextPlanned(this.d.playlist.mainId, s.outputMode);
    if (!next || next.assetId == null) return;
    if (PLAYER_IDS.some((x) => this.p[x].itemId === next.id)) return;
    try { this.load(free, next.id, true); } catch (e) { console.error('autoload', e); }
  }

  /** Auto: naplánuje štart ďalšej položky v audio hoste (presne podľa zvukových hodín). */
  private refreshChain() {
    const s = this.d.settings.get();
    const playing = PLAYER_IDS.map((x) => this.p[x]).filter((x) => x.phase === 'playing' && x.startedAt != null).sort((a, b) => (b.startedAt as number) - (a.startedAt as number));
    const cur = playing[0];
    if (!cur) return;
    const unchain = () => this.d.bridge.send({ type: 'unchain', from: cur.id });
    if (s.mode !== 'auto') return unchain();
    const next = PLAYER_IDS.map((x) => this.p[x]).find((x) => x.phase === 'ready');
    if (!next || cur.itemId == null || next.itemId == null) return unchain();
    const items = this.d.playlist.items(this.d.playlist.mainId, s.outputMode);
    const curItem = items.find((x) => x.id === cur.itemId);
    const nextItem = items.find((x) => x.id === next.itemId);
    if (!curItem || !nextItem || curItem.pauseAfter) return unchain();
    const overlap = s.outputMode === 'mix' ? nextItem.overlapInMs : 0;
    let startAt = (cur.startedAt as number) + cur.durationMs - overlap;
    if (nextItem.fixedPolicy !== 'none' && nextItem.fixedTimeMs != null) startAt = Math.max(startAt, nextItem.fixedTimeMs);
    this.d.bridge.send({
      type: 'chain', from: cur.id, to: next.id, startAtEngineMs: startAt, fadeFromMs: overlap,
      curve: nextItem.transition?.curve ?? 'equal_power',
    });
  }

  /** Automatické skrátenie poslednej položky pred pevným časom (správy o celej). */
  private autoFit() {
    const s = this.d.settings.get();
    if (!s.autoFit) return;
    const items = this.d.playlist.items(this.d.playlist.mainId, s.outputMode).map((x) => this.withStarted(x));
    const inputs = this.d.playlist.scheduleInputs(items);
    const fixed = items.find((x) => x.status === 'planned' && x.fixedPolicy === 'hard' && x.fixedTimeMs != null);
    if (!fixed) return;
    const sug = suggestFit(inputs, fixed.id, this.now());
    if (!sug || sug.cutAtMs == null || sug.tooShort) return;
    const target = items.find((x) => x.id === sug.targetItemId);
    if (!target || target.cutAtMs === sug.cutAtMs) return;
    this.applyCut(target.id, sug.cutAtMs, null);
  }

  /** Nastaví skrátenie položky a ak už hrá alebo je načítaná, dá to vedieť hostu. */
  applyCut(itemId: number, cutAtMs: number | null, userId: number | null) {
    const s = this.d.settings.get();
    this.d.playlist.update(itemId, { cutAtMs }, userId);
    const holder = PLAYER_IDS.map((x) => this.p[x]).find((x) => x.itemId === itemId);
    if (holder?.phase === 'playing' && cutAtMs != null && holder.startedAt != null) {
      holder.durationMs = Math.min(holder.durationMs, cutAtMs);
      this.d.bridge.send({ type: 'cut', player: holder.id, atEngineMs: holder.startedAt + cutAtMs });
      this.publishPlayer(holder.id);
    } else if (holder && (holder.phase === 'ready' || holder.phase === 'loading')) {
      this.eject(holder.id, true);
      this.publishPlayer(holder.id);
    }
    this.d.publish(Topics.playlist(this.d.playlist.playlistOf(itemId)), [
      { op: 'replace', entity: 'item', rows: this.itemsView(this.d.playlist.playlistOf(itemId)) },
    ]);
    void s;
  }

  /** Po zmene playlistu pošle všetkým aktuálny zoznam a prepočíta sekvencer. */
  playlistChanged(playlistId: number) {
    this.d.publish(Topics.playlist(playlistId), [{ op: 'replace', entity: 'item', rows: this.itemsView(playlistId) }]);
    this.afterChange();
  }

  /** Hlavný playlist sa pri štarte vráti do stavu bez rozohraných položiek. */
  resetStaleStatuses() {
    this.d.asrun.closeStale(this.now());
    this.d.playlist.resetLiveStatuses();
  }
}
