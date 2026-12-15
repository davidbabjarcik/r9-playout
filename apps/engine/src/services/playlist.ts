import { generateKeyBetween } from 'fractional-indexing';
import { suggestFit, type FitSuggestion, type ScheduleInput } from '@r9/core';
import type { AssetKind, FixedPolicy, ItemStatus, PlaylistItem, Playlist, Transition } from '@r9/protocol';
import type { Db, Row } from '../db/db';
import { AppError, type LibraryService } from './library';

const ITEM_COLUMNS = ['fixed_time_ms', 'fixed_policy', 'pause_after', 'output', 'intro_loops', 'cut_at_ms'] as const;

type ItemRow = Row & { id: number };

export class PlaylistService {
  /** Zmena poradia alebo vlastností, ktoré ovplyvňujú susedov: pošle sa celý zoznam. */
  onReplace: (playlistId: number, items: PlaylistItem[]) => void = () => {};
  onItem: (item: PlaylistItem) => void = () => {};
  mainId = 1;

  constructor(private db: Db, private library: LibraryService) {
    if (!db.get('SELECT id FROM playlists WHERE kind = ?', 'main')) {
      const r = db.run("INSERT INTO playlists (name, kind) VALUES ('Hlavný playlist', 'main')");
      this.mainId = r.lastId;
    } else {
      this.mainId = Number(db.get<{ id: number }>("SELECT id FROM playlists WHERE kind = 'main'")?.id);
    }
  }

  playlists(): Playlist[] {
    return this.db.all('SELECT id, name, kind FROM playlists ORDER BY id').map((r) => ({ id: Number(r.id), name: String(r.name), kind: r.kind as Playlist['kind'] }));
  }

  create(name: string, userId: number | null): Playlist {
    const r = this.db.run("INSERT INTO playlists (name, kind) VALUES (?, 'custom')", name);
    this.db.logChange(userId, 'playlist', r.lastId, 'create', null, null, name);
    return { id: r.lastId, name, kind: 'custom' };
  }

  private rows(playlistId: number): ItemRow[] {
    return this.db.all<ItemRow>('SELECT * FROM playlist_items WHERE playlist_id = ? ORDER BY order_key', playlistId);
  }

  /** Položky s vypočítanou efektívnou dĺžkou a prekrytím. */
  items(playlistId: number, outputMode: 'mix' | 'separate', startedAtByItem: Map<number, number> = new Map()): PlaylistItem[] {
    const rows = this.rows(playlistId);
    const out: PlaylistItem[] = [];
    let prev: PlaylistItem | null = null;
    let prevOffset: number | null = null;
    for (const r of rows) {
      const asset = r.asset_id != null ? this.library.get(Number(r.asset_id)) : null;
      const m = asset?.markers;
      const durationMs = Number(r.duration_ms);
      const cue = m?.cueInMs ?? 0;
      const loops = Number(r.intro_loops);
      const loopLen = m && m.loopStartMs != null && m.loopEndMs != null ? m.loopEndMs - m.loopStartMs : 0;
      const playLen = Math.max(0, durationMs - cue + loops * loopLen);
      const cut = r.cut_at_ms == null ? null : Number(r.cut_at_ms);
      const effectiveMs = cut != null ? Math.min(playLen, cut) : playLen;
      const transition: Transition | null = r.transition_json ? (JSON.parse(String(r.transition_json)) as Transition) : null;

      let overlapInMs = 0;
      if (prev && outputMode === 'mix') {
        if (transition?.durationMs != null) {
          overlapInMs = Math.min(transition.durationMs, prev.effectiveMs, effectiveMs);
        } else if (prevOffset != null) {
          overlapInMs = Math.max(0, Math.min(prev.effectiveMs - prevOffset, effectiveMs));
        }
      }
      const item: PlaylistItem = {
        id: r.id,
        playlistId,
        orderKey: String(r.order_key),
        assetId: r.asset_id == null ? null : Number(r.asset_id),
        kind: r.kind as AssetKind,
        title: String(r.title),
        artist: String(r.artist),
        durationMs,
        fixedTimeMs: r.fixed_time_ms == null ? null : Number(r.fixed_time_ms),
        fixedPolicy: r.fixed_policy as FixedPolicy,
        effectiveMs,
        overlapInMs,
        startedAt: startedAtByItem.get(r.id) ?? null,
        output: r.output == null ? null : String(r.output),
        pauseAfter: Number(r.pause_after) === 1,
        transition,
        introLoops: loops,
        status: r.status as ItemStatus,
        cutAtMs: cut,
      };
      out.push(item);
      // Odkiaľ od začiatku tejto položky sa začne mix do nasledujúcej.
      prevOffset = m?.mixStartMs != null ? Math.max(0, m.mixStartMs - cue + loops * loopLen) : null;
      prev = item;
    }
    return out;
  }

  get(itemId: number, outputMode: 'mix' | 'separate'): PlaylistItem {
    const r = this.db.get<ItemRow>('SELECT * FROM playlist_items WHERE id = ?', itemId);
    if (!r) throw new AppError('NOT_FOUND', 'Položka playlistu neexistuje');
    const it = this.items(Number(r.playlist_id), outputMode).find((x) => x.id === itemId);
    if (!it) throw new AppError('NOT_FOUND', 'Položka playlistu neexistuje');
    return it;
  }

  playlistOf(itemId: number): number {
    const r = this.db.get<{ playlist_id: number }>('SELECT playlist_id FROM playlist_items WHERE id = ?', itemId);
    if (!r) throw new AppError('NOT_FOUND', 'Položka playlistu neexistuje');
    return Number(r.playlist_id);
  }

  insert(playlistId: number, assetId: number, afterItemId: number | null | undefined, userId: number | null): number {
    const asset = this.library.require(assetId);
    const rows = this.rows(playlistId);
    let lower: string | null = null;
    let upper: string | null = null;
    if (afterItemId === undefined || afterItemId === null) {
      // na koniec zoznamu
      lower = rows.length ? String(rows[rows.length - 1]?.order_key) : null;
    } else {
      const i = rows.findIndex((r) => r.id === afterItemId);
      if (i < 0) throw new AppError('NOT_FOUND', 'Referenčná položka neexistuje');
      lower = String(rows[i]?.order_key);
      upper = rows[i + 1] ? String(rows[i + 1]?.order_key) : null;
    }
    const key = generateKeyBetween(lower, upper);
    const r = this.db.tx(() => {
      const res = this.db.run(
        `INSERT INTO playlist_items (playlist_id, order_key, asset_id, kind, title, artist, duration_ms, intro_loops)
         VALUES (?,?,?,?,?,?,?,?)`,
        playlistId, key, assetId, asset.kind, asset.title, asset.artist, asset.durationMs, asset.markers.loopDefaultCount,
      );
      this.db.logChange(userId, 'playlist_item', res.lastId, 'create', null, null, `${asset.artist} - ${asset.title}`);
      return res;
    });
    return r.lastId;
  }

  move(itemId: number, afterItemId: number | null, userId: number | null) {
    const pl = this.playlistOf(itemId);
    const rows = this.rows(pl).filter((r) => r.id !== itemId);
    let lower: string | null = null;
    let upper: string | null = null;
    if (afterItemId === null) {
      upper = rows[0] ? String(rows[0].order_key) : null;
    } else {
      const i = rows.findIndex((r) => r.id === afterItemId);
      if (i < 0) throw new AppError('NOT_FOUND', 'Referenčná položka neexistuje');
      lower = String(rows[i]?.order_key);
      upper = rows[i + 1] ? String(rows[i + 1]?.order_key) : null;
    }
    const key = generateKeyBetween(lower, upper);
    this.db.tx(() => {
      const old = this.db.get<{ order_key: string }>('SELECT order_key FROM playlist_items WHERE id = ?', itemId);
      this.db.run('UPDATE playlist_items SET order_key = ? WHERE id = ?', key, itemId);
      this.db.logChange(userId, 'playlist_item', itemId, 'move', 'order_key', old?.order_key, key);
    });
  }

  remove(itemId: number, userId: number | null): number {
    const pl = this.playlistOf(itemId);
    const old = this.db.get<{ title: string }>('SELECT title FROM playlist_items WHERE id = ?', itemId);
    this.db.tx(() => {
      this.db.run('DELETE FROM playlist_items WHERE id = ?', itemId);
      this.db.logChange(userId, 'playlist_item', itemId, 'delete', null, old?.title, null);
    });
    return pl;
  }

  update(itemId: number, patch: {
    fixedTimeMs?: number | null; fixedPolicy?: FixedPolicy; pauseAfter?: boolean; output?: string | null;
    introLoops?: number; transition?: Transition | null; cutAtMs?: number | null;
  }, userId: number | null): number {
    const pl = this.playlistOf(itemId);
    const p: Row = { ...patch };
    delete p.transition;
    if (patch.fixedTimeMs !== undefined && patch.fixedTimeMs !== null && patch.fixedPolicy === undefined) {
      const cur = this.db.get<{ fixed_policy: string }>('SELECT fixed_policy FROM playlist_items WHERE id = ?', itemId);
      if (cur?.fixed_policy === 'none') p.fixedPolicy = 'hard';
    }
    if (patch.fixedTimeMs === null) p.fixedPolicy = 'none';
    this.db.tx(() => {
      this.db.update('playlist_items', 'playlist_item', itemId, p, ITEM_COLUMNS, userId);
      if (patch.transition !== undefined) {
        const old = this.db.get<{ transition_json: string | null }>('SELECT transition_json FROM playlist_items WHERE id = ?', itemId);
        const nv = patch.transition === null ? null : JSON.stringify(patch.transition);
        if (old?.transition_json !== nv) {
          this.db.run('UPDATE playlist_items SET transition_json = ? WHERE id = ?', nv, itemId);
          this.db.logChange(userId, 'playlist_item', itemId, 'update', 'transition_json', old?.transition_json, nv);
        }
      }
    });
    return pl;
  }

  setStatus(itemId: number, status: ItemStatus) {
    this.db.run('UPDATE playlist_items SET status = ? WHERE id = ?', status, itemId);
  }

  resetLiveStatuses() {
    this.db.run("UPDATE playlist_items SET status = 'planned' WHERE status IN ('loaded','playing')");
  }

  clearPlayed(playlistId: number, userId: number | null) {
    this.db.tx(() => {
      const n = this.db.run("DELETE FROM playlist_items WHERE playlist_id = ? AND status IN ('played','skipped')", playlistId).changes;
      if (n) this.db.logChange(userId, 'playlist', playlistId, 'clear_played', null, null, n);
    });
  }

  /** Najbližšia čakajúca položka v hlavnom playliste. */
  nextPlanned(playlistId: number, outputMode: 'mix' | 'separate'): PlaylistItem | null {
    return this.items(playlistId, outputMode).find((x) => x.status === 'planned') ?? null;
  }

  /** Najbližšia položka, ktorá ešte nezačala hrať (čakajúca alebo už načítaná). */
  nextToPlay(playlistId: number, outputMode: 'mix' | 'separate'): PlaylistItem | null {
    return this.items(playlistId, outputMode).find((x) => x.status === 'planned' || x.status === 'loaded') ?? null;
  }

  scheduleInputs(items: PlaylistItem[]): ScheduleInput[] {
    return items
      .filter((x) => x.status !== 'played' && x.status !== 'skipped')
      .map((x) => ({
        id: x.id, status: x.status, effectiveMs: x.effectiveMs, overlapInMs: x.overlapInMs,
        fixedTimeMs: x.fixedTimeMs, fixedPolicy: x.fixedPolicy, startedAt: x.startedAt, pauseAfter: x.pauseAfter,
      }));
  }

  fitSuggestion(itemId: number, outputMode: 'mix' | 'separate', now: number): FitSuggestion | null {
    const pl = this.playlistOf(itemId);
    return suggestFit(this.scheduleInputs(this.items(pl, outputMode)), itemId, now);
  }
}
