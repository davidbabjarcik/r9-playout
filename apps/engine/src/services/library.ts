import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { ASSET_KINDS, EMPTY_MARKERS, type Asset, type AssetKind, type FilterNode, type Markers } from '@r9/protocol';
import type { Db, Row } from '../db/db';
import { computePeaks, measureLoudness, probe } from '../media/ffmpeg';
import type { SettingsService } from './settings';
import { filterToSql } from './filters';

const ASSET_COLUMNS = [
  'kind', 'title', 'artist', 'album', 'year', 'genre', 'isrc', 'composer', 'publisher',
  'gain_db_manual', 'advertiser', 'ad_author', 'lyrics', 'category_id',
  'tempo_bpm', 'energy', 'vocal', 'era', 'mood',
] as const;

const MARKER_COLUMNS = [
  'cue_in_ms', 'intro_end_ms', 'outro_start_ms', 'mix_start_ms', 'mix_end_ms',
  'fade_in_ms', 'fade_out_ms', 'loop_start_ms', 'loop_end_ms', 'loop_default_count',
] as const;

const SELECT_ASSET = `SELECT a.*, m.cue_in_ms, m.intro_end_ms, m.outro_start_ms, m.mix_start_ms, m.mix_end_ms,
  m.fade_in_ms, m.fade_out_ms, m.loop_start_ms, m.loop_end_ms, m.loop_default_count
  FROM assets a LEFT JOIN markers m ON m.asset_id = a.id`;

export function rowToAsset(r: Row): Asset {
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    id: Number(r.id),
    kind: r.kind as AssetKind,
    title: String(r.title),
    artist: String(r.artist),
    album: String(r.album),
    year: n(r.year),
    genre: String(r.genre),
    isrc: String(r.isrc),
    composer: String(r.composer),
    publisher: String(r.publisher),
    format: String(r.format),
    bitrateKbps: n(r.bitrate_kbps),
    sampleRate: n(r.sample_rate),
    channels: n(r.channels),
    durationMs: Number(r.duration_ms),
    loudnessLufs: n(r.loudness_lufs),
    gainDbAuto: n(r.gain_db_auto),
    gainDbManual: n(r.gain_db_manual),
    advertiser: String(r.advertiser),
    adAuthor: String(r.ad_author),
    cdId: n(r.cd_id),
    cdTrack: n(r.cd_track),
    lyrics: String(r.lyrics),
    tempoBpm: n(r.tempo_bpm),
    energy: n(r.energy),
    vocal: String(r.vocal ?? '') as Asset['vocal'],
    era: n(r.era),
    mood: String(r.mood ?? ''),
    categoryId: n(r.category_id),
    hasCover: String(r.cover_path ?? '') !== '',
    mbRecordingId: String(r.mb_recording_id ?? ''),
    addedAt: Number(r.added_at),
    updatedAt: Number(r.updated_at),
    markers: {
      cueInMs: Number(r.cue_in_ms ?? 0),
      introEndMs: n(r.intro_end_ms),
      outroStartMs: n(r.outro_start_ms),
      mixStartMs: n(r.mix_start_ms),
      mixEndMs: n(r.mix_end_ms),
      fadeInMs: Number(r.fade_in_ms ?? 0),
      fadeOutMs: Number(r.fade_out_ms ?? 0),
      loopStartMs: n(r.loop_start_ms),
      loopEndMs: n(r.loop_end_ms),
      loopDefaultCount: Number(r.loop_default_count ?? 0),
    },
  };
}

export class AppError extends Error {
  constructor(public code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'LOCKED' | 'UNAUTHORIZED', message: string) {
    super(message);
  }
}

export class LibraryService {
  private queue: Promise<unknown> = Promise.resolve();
  onChange: (asset: Asset | null, removedId?: number) => void = () => {};

  constructor(private db: Db, private dataDir: string, private settings: SettingsService) {}

  get mediaDir() { return path.join(this.dataDir, 'media'); }
  get peaksDir() { return path.join(this.dataDir, 'peaks'); }

  get(id: number): Asset | null {
    const r = this.db.get(`${SELECT_ASSET} WHERE a.id = ?`, id);
    return r ? rowToAsset(r) : null;
  }

  require(id: number): Asset {
    const a = this.get(id);
    if (!a) throw new AppError('NOT_FOUND', 'Položka v knižnici neexistuje');
    return a;
  }

  list(opts: { q?: string; kind?: AssetKind; filter?: FilterNode; limit?: number; offset?: number } = {}): { rows: Asset[]; total: number } {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.kind) { where.push('a.kind = ?'); params.push(opts.kind); }
    if (opts.q) {
      for (const word of opts.q.split(/\s+/).filter(Boolean).slice(0, 6)) {
        where.push('(a.title LIKE ? ESCAPE \'\\\' OR a.artist LIKE ? ESCAPE \'\\\' OR a.album LIKE ? ESCAPE \'\\\')');
        const like = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
        params.push(like, like, like);
      }
    }
    if (opts.filter) {
      const f = filterToSql(opts.filter);
      if (f.sql) { where.push(f.sql); params.push(...f.params); }
    }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = Number(this.db.get<{ c: number }>(`SELECT COUNT(*) c FROM assets a ${w}`, ...params)?.c ?? 0);
    const rows = this.db
      .all(`${SELECT_ASSET} ${w} ORDER BY a.artist COLLATE NOCASE, a.title COLLATE NOCASE LIMIT ? OFFSET ?`, ...params, opts.limit ?? 200, opts.offset ?? 0)
      .map(rowToAsset);
    return { rows, total };
  }

  /** Celková korekcia hlasitosti v dB: automatická + ručná. */
  gainDb(a: Asset): number {
    return (a.gainDbAuto ?? 0) + (a.gainDbManual ?? 0);
  }

  update(id: number, patch: Record<string, unknown>, userId: number | null): Asset {
    this.require(id);
    const changed = this.db.update('assets', 'asset', id, patch, ASSET_COLUMNS, userId);
    if (changed.length) this.db.run('UPDATE assets SET updated_at = ? WHERE id = ?', Date.now(), id);
    const a = this.require(id);
    this.onChange(a);
    return a;
  }

  setMarkers(id: number, m: Markers, userId: number | null): Asset {
    const a = this.require(id);
    const v = this.validateMarkers(m, a.durationMs);
    this.db.tx(() => {
      this.db.update('markers', 'asset', id, v as unknown as Row, MARKER_COLUMNS, userId, 'asset_id');
      this.db.run('UPDATE assets SET updated_at = ? WHERE id = ?', Date.now(), id);
    });
    const out = this.require(id);
    this.onChange(out);
    return out;
  }

  private validateMarkers(m: Markers, dur: number): Markers {
    const inRange = (v: number | null) => v === null || (v >= 0 && v <= dur);
    for (const k of ['cueInMs', 'introEndMs', 'outroStartMs', 'mixStartMs', 'mixEndMs', 'loopStartMs', 'loopEndMs'] as const) {
      if (!inRange(m[k])) throw new AppError('BAD_REQUEST', `Značka mimo skladby (${k})`);
    }
    if (m.introEndMs !== null && m.introEndMs < m.cueInMs) throw new AppError('BAD_REQUEST', 'Koniec intra je pred začiatkom');
    if (m.mixStartMs !== null && m.mixEndMs !== null && m.mixEndMs < m.mixStartMs) throw new AppError('BAD_REQUEST', 'Koniec prechodu je pred jeho začiatkom');
    if ((m.loopStartMs === null) !== (m.loopEndMs === null)) throw new AppError('BAD_REQUEST', 'Slučka potrebuje začiatok aj koniec');
    if (m.loopStartMs !== null && m.loopEndMs !== null && m.loopEndMs <= m.loopStartMs) throw new AppError('BAD_REQUEST', 'Slučka má zápornú dĺžku');
    return { ...EMPTY_MARKERS, ...m };
  }

  /** Importy idú po jednom, ffmpeg je náročný. */
  import(file: string, kind: AssetKind | undefined, userId: number | null): Promise<Asset> {
    const run = this.queue.then(() => this.doImport(file, kind, userId));
    this.queue = run.catch(() => {});
    return run;
  }

  private async hashFile(file: string): Promise<string> {
    const h = createHash('sha1');
    await new Promise<void>((res, rej) => {
      createReadStream(file).on('data', (d) => h.update(d)).on('end', () => res()).on('error', rej);
    });
    return h.digest('hex');
  }

  private async doImport(file: string, kind: AssetKind | undefined, userId: number | null): Promise<Asset> {
    const hash = await this.hashFile(file);
    const dup = this.db.get<{ id: number }>('SELECT id FROM assets WHERE file_hash = ?', hash);
    if (dup) throw new AppError('CONFLICT', `Tento súbor už v knižnici je (č. ${dup.id})`);
    const info = await probe(file);
    if (info.durationMs <= 0) throw new AppError('BAD_REQUEST', 'Súbor má nulovú dĺžku');
    const [lufs, peaks] = await Promise.all([measureLoudness(file), computePeaks(file)]);
    const target = this.settings.get().targetLufs;
    const gainAuto = lufs === null ? null : Math.max(-20, Math.min(20, Math.round((target - lufs) * 10) / 10));
    const ext = path.extname(file).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.audio';
    const t = info.tags;
    const base = path.basename(file, path.extname(file));
    const guessed = /^(.+?)\s+-\s+(.+)$/.exec(base);
    const title = t.title || guessed?.[2] || base;
    const artist = t.artist || t.album_artist || guessed?.[1] || '';
    const year = Number.parseInt((t.date ?? t.year ?? '').slice(0, 4), 10);
    const now = Date.now();
    const k: AssetKind = kind && ASSET_KINDS.includes(kind) ? kind : 'song';

    const id = this.db.tx(() => {
      const r = this.db.run(
        `INSERT INTO assets (kind, title, artist, album, year, genre, isrc, composer, publisher, file_path, file_hash, format,
           bitrate_kbps, sample_rate, channels, duration_ms, loudness_lufs, gain_db_auto, lyrics, added_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        k, title, artist, t.album ?? '', Number.isFinite(year) ? year : null, t.genre ?? '', t.isrc ?? '',
        t.composer ?? '', t.publisher ?? t.label ?? '', '', hash, info.format,
        info.bitrateKbps, info.sampleRate, info.channels, info.durationMs, lufs, gainAuto,
        t.lyrics ?? t['unsyncedlyrics'] ?? '', now, now,
      );
      this.db.run('INSERT INTO markers (asset_id, cue_in_ms) VALUES (?, ?)', r.lastId, Math.min(peaks.firstSoundMs, Math.max(0, info.durationMs - 1000)));
      this.db.logChange(userId, 'asset', r.lastId, 'create', null, null, `${artist} - ${title}`);
      return r.lastId;
    });
    try {
      await mkdir(this.mediaDir, { recursive: true });
      await mkdir(this.peaksDir, { recursive: true });
      const dest = path.join(this.mediaDir, `${id}${ext}`);
      await copyFile(file, dest);
      await writeFile(path.join(this.peaksDir, `${id}.bin`), peaks.data);
      this.db.run('UPDATE assets SET file_path = ? WHERE id = ?', path.relative(this.dataDir, dest), id);
    } catch (e) {
      this.db.run('DELETE FROM assets WHERE id = ?', id);
      throw e;
    }
    const a = this.require(id);
    this.onChange(a);
    return a;
  }

  async reanalyze(id: number, userId: number | null): Promise<Asset> {
    const a = this.require(id);
    const file = this.filePath(id);
    if (!file) throw new AppError('NOT_FOUND', 'Súbor chýba');
    const [lufs, peaks] = await Promise.all([measureLoudness(file), computePeaks(file)]);
    const target = this.settings.get().targetLufs;
    const gainAuto = lufs === null ? null : Math.max(-20, Math.min(20, Math.round((target - lufs) * 10) / 10));
    this.db.tx(() => {
      this.db.run('UPDATE assets SET loudness_lufs = ?, gain_db_auto = ?, updated_at = ? WHERE id = ?', lufs, gainAuto, Date.now(), id);
      this.db.logChange(userId, 'asset', id, 'update', 'gain_db_auto', a.gainDbAuto, gainAuto);
    });
    await writeFile(path.join(this.peaksDir, `${id}.bin`), peaks.data);
    const out = this.require(id);
    this.onChange(out);
    return out;
  }

  async remove(id: number, userId: number | null): Promise<void> {
    const a = this.require(id);
    const file = this.filePath(id);
    this.db.tx(() => {
      this.db.run('DELETE FROM assets WHERE id = ?', id);
      this.db.logChange(userId, 'asset', id, 'delete', null, `${a.artist} - ${a.title}`, null);
    });
    if (file) await rm(file, { force: true });
    await rm(path.join(this.coversDir, `${id}.jpg`), { force: true });
    await rm(path.join(this.peaksDir, `${id}.bin`), { force: true });
    this.onChange(null, id);
  }

  filePath(id: number): string | null {
    const r = this.db.get<{ file_path: string }>('SELECT file_path FROM assets WHERE id = ?', id);
    return r && r.file_path ? path.join(this.dataDir, r.file_path) : null;
  }

  get coversDir() { return path.join(this.dataDir, 'covers'); }

  coverPath(id: number): string | null {
    const r = this.db.get<{ cover_path: string }>('SELECT cover_path FROM assets WHERE id = ?', id);
    return r && r.cover_path ? path.join(this.dataDir, r.cover_path) : null;
  }

  async setCover(id: number, data: Buffer, userId: number | null): Promise<Asset> {
    this.require(id);
    await mkdir(this.coversDir, { recursive: true });
    const rel = path.join('covers', `${id}.jpg`);
    await writeFile(path.join(this.dataDir, rel), data);
    this.db.tx(() => {
      this.db.run('UPDATE assets SET cover_path = ?, updated_at = ? WHERE id = ?', rel, Date.now(), id);
      this.db.logChange(userId, 'asset', id, 'update', 'cover', null, 'obal');
    });
    const a = this.require(id);
    this.onChange(a);
    return a;
  }

  async peaks(id: number): Promise<Buffer | null> {
    try { return await readFile(path.join(this.peaksDir, `${id}.bin`)); } catch { return null; }
  }
}
