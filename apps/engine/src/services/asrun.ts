import type { AsRunEntry, AssetKind } from '@r9/protocol';
import type { Db, Row } from '../db/db';

export function rowToAsRun(r: Row): AsRunEntry {
  return {
    id: Number(r.id),
    startedAt: Number(r.started_at),
    endedAt: r.ended_at == null ? null : Number(r.ended_at),
    assetId: r.asset_id == null ? null : Number(r.asset_id),
    kind: r.kind as AssetKind,
    artist: String(r.artist),
    title: String(r.title),
    isrc: String(r.isrc),
    composer: String(r.composer),
    publisher: String(r.publisher),
    player: String(r.player),
    playedMs: r.played_ms == null ? null : Number(r.played_ms),
  };
}

export class AsRunService {
  onChange: (e: AsRunEntry) => void = () => {};
  constructor(private db: Db) {}

  start(e: {
    startedAt: number; assetId: number | null; kind: AssetKind; artist: string; title: string; isrc: string;
    composer: string; publisher: string; player: string; itemId: number | null; userId: number | null; endedAt?: number;
  }): AsRunEntry {
    const r = this.db.run(
      `INSERT INTO asrun (started_at, ended_at, asset_id, kind, artist, title, isrc, composer, publisher, player, playlist_item_id, user_id, played_ms)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      e.startedAt, e.endedAt ?? null, e.assetId, e.kind, e.artist, e.title, e.isrc, e.composer, e.publisher, e.player, e.itemId, e.userId,
      e.endedAt != null ? e.endedAt - e.startedAt : null,
    );
    const row = this.get(r.lastId);
    this.onChange(row);
    return row;
  }

  end(id: number, endedAt: number, playedMs: number) {
    this.db.run('UPDATE asrun SET ended_at = ?, played_ms = ? WHERE id = ?', endedAt, playedMs, id);
    this.onChange(this.get(id));
  }

  /** Po nečakanom ukončení enginu ostali otvorené záznamy; zatvoria sa pri štarte. */
  closeStale(now: number) {
    this.db.run('UPDATE asrun SET ended_at = started_at, played_ms = 0 WHERE ended_at IS NULL AND started_at < ?', now);
  }

  get(id: number): AsRunEntry {
    return rowToAsRun(this.db.get('SELECT * FROM asrun WHERE id = ?', id) as Row);
  }

  list(limit = 200): AsRunEntry[] {
    return this.db.all('SELECT * FROM asrun ORDER BY started_at DESC, id DESC LIMIT ?', limit).map(rowToAsRun);
  }

  range(from: number, to: number): AsRunEntry[] {
    return this.db.all('SELECT * FROM asrun WHERE started_at >= ? AND started_at < ? ORDER BY started_at', from, to).map(rowToAsRun);
  }
}

export function asRunCsv(rows: AsRunEntry[]): string {
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['Začiatok', 'Koniec', 'Typ', 'Interpret', 'Názov', 'ISRC', 'Skladateľ', 'Vydavateľ', 'Prehrávač', 'Odohrané (s)'];
  const iso = (ms: number | null) => (ms == null ? '' : new Date(ms).toISOString());
  const lines = rows.map((r) => [
    iso(r.startedAt), iso(r.endedAt), r.kind, r.artist, r.title, r.isrc, r.composer, r.publisher, r.player,
    r.playedMs == null ? '' : (r.playedMs / 1000).toFixed(1),
  ].map(esc).join(';'));
  return '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
}
