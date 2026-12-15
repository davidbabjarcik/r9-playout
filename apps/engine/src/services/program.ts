import path from 'node:path';
import nodemailer from 'nodemailer';
import {
  BROADCAST_STATUSES, ELEMENT_KINDS, type AsRunEntry, type Broadcast, type BroadcastStatus, type Contest, type ContestEntry, type ElementKind,
  type ImportReport, type Semester, type Show, type ShowElement, type SmtpInfo, type StructureSlot, type UserName, type Role,
} from '@r9/protocol';
import { norm, parseCsv, parsePlan, parseStructure, slotDates, slotMs, parseIso } from '@r9/core';
import type { Db } from '../db/db';
import type { LibraryService } from './library';
import { AppError } from './library';
import type { PlaylistService } from './playlist';
import type { PlannerService } from './planner';
import type { AsRunService } from './asrun';
import type { FetchFn } from './metadata';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null ? null : Number(v));

export interface SmtpConfig { host: string; port: number; secure: boolean; user: string; password: string; from: string; to: string }
export interface MailMessage { subject: string; text: string; attachments?: { filename: string; path: string }[] }
export type Mailer = (cfg: SmtpConfig, msg: MailMessage) => Promise<void>;

export const smtpMailer: Mailer = async (cfg, msg) => {
  const t = nodemailer.createTransport({
    host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.user ? { user: cfg.user, pass: cfg.password } : undefined,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000,
  });
  await t.sendMail({ from: cfg.from || cfg.user, to: cfg.to, subject: msg.subject, text: msg.text, attachments: msg.attachments });
};

const EMPTY_SMTP: SmtpConfig = { host: '', port: 587, secure: false, user: '', password: '', from: '', to: '' };

/** Plánovanie programu: semestre, štruktúra vysielania, relácie, plán dátumov, súťaže a import z tabuliek. */
export class ProgramService {
  constructor(
    private db: Db,
    private library: LibraryService,
    private playlist: PlaylistService,
    private planner: PlannerService,
    private asrun: AsRunService,
    private fetchFn: FetchFn,
    private mailer: Mailer,
  ) {}

  /* ----- používatelia ----- */
  userNames(): UserName[] {
    return this.db.all<Row>('SELECT id, name, role FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE').map((r) => ({ id: Number(r.id), name: String(r.name), role: String(r.role) as Role }));
  }

  /* ----- semestre ----- */
  private rowSemester(r: Row): Semester {
    return { id: Number(r.id), name: String(r.name), kind: String(r.kind) as 'ZS' | 'LS', startDate: String(r.start_date), weekFrom: Number(r.week_from), weekTo: Number(r.week_to), archived: Number(r.archived) === 1 };
  }
  semesters(): Semester[] {
    return this.db.all<Row>('SELECT * FROM semesters ORDER BY archived, start_date DESC').map((r) => this.rowSemester(r));
  }
  semester(id: number): Semester {
    const r = this.db.get<Row>('SELECT * FROM semesters WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Semester neexistuje');
    return this.rowSemester(r);
  }
  saveSemester(a: { id?: number; name: string; kind: 'ZS' | 'LS'; startDate: string; weekFrom: number; weekTo: number }, userId: number): Semester {
    if (a.weekTo < a.weekFrom) throw new AppError('BAD_REQUEST', 'Posledný týždeň nemôže byť pred prvým');
    if (Number.isNaN(parseIso(a.startDate).getTime())) throw new AppError('BAD_REQUEST', 'Neplatný dátum začiatku');
    return this.db.tx(() => {
      let id = a.id;
      if (id != null) {
        this.semester(id);
        this.db.run('UPDATE semesters SET name=?, kind=?, start_date=?, week_from=?, week_to=? WHERE id=?', a.name.trim(), a.kind, a.startDate, a.weekFrom, a.weekTo, id);
        this.db.logChange(userId, 'semester', id, 'update', 'semester', null, a.name.trim());
      } else {
        id = this.db.run('INSERT INTO semesters (name, kind, start_date, week_from, week_to) VALUES (?,?,?,?,?)', a.name.trim(), a.kind, a.startDate, a.weekFrom, a.weekTo).lastId;
        this.db.logChange(userId, 'semester', id, 'create', null, null, a.name.trim());
      }
      return this.semester(id);
    });
  }
  archiveSemester(id: number, archived: boolean, userId: number) {
    this.semester(id);
    this.db.run('UPDATE semesters SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
    this.db.logChange(userId, 'semester', id, 'update', 'archived', archived ? '0' : '1', archived ? '1' : '0');
  }
  deleteSemester(id: number, userId: number) {
    const s = this.semester(id);
    this.db.run('DELETE FROM semesters WHERE id = ?', id);
    this.db.logChange(userId, 'semester', id, 'delete', null, s.name, null);
  }

  /* ----- relácie a ich programové prvky ----- */
  private rowShow(r: Row): Show {
    return { id: Number(r.id), name: String(r.name), note: String(r.note), tuneAssetId: num(r.tune_asset_id), jingleAssetId: num(r.jingle_asset_id), clockId: num(r.clock_id) };
  }
  shows(): Show[] {
    return this.db.all<Row>('SELECT * FROM shows ORDER BY name COLLATE NOCASE').map((r) => this.rowShow(r));
  }
  show(id: number): Show {
    const r = this.db.get<Row>('SELECT * FROM shows WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Relácia neexistuje');
    return this.rowShow(r);
  }
  saveShow(a: { id?: number; name: string; note?: string; tuneAssetId: number | null; jingleAssetId: number | null; clockId: number | null }, userId: number): Show {
    // SQLite nerozlišuje veľkosť písmen len pri ASCII, preto sa názvy porovnávajú aj tu
    if (this.shows().some((s) => s.id !== a.id && norm(s.name) === norm(a.name))) throw new AppError('CONFLICT', 'Relácia s týmto názvom už existuje');
    try {
      return this.db.tx(() => {
        let id = a.id;
        if (id != null) {
          const old = this.show(id);
          this.db.run('UPDATE shows SET name=?, note=?, tune_asset_id=?, jingle_asset_id=?, clock_id=? WHERE id=?', a.name.trim(), a.note ?? '', a.tuneAssetId, a.jingleAssetId, a.clockId, id);
          if (old.tuneAssetId !== a.tuneAssetId) this.db.logChange(userId, 'show', id, 'update', 'zvučka', String(old.tuneAssetId ?? ''), String(a.tuneAssetId ?? ''));
          if (old.jingleAssetId !== a.jingleAssetId) this.db.logChange(userId, 'show', id, 'update', 'jingel', String(old.jingleAssetId ?? ''), String(a.jingleAssetId ?? ''));
          if (old.name !== a.name.trim()) this.db.logChange(userId, 'show', id, 'update', 'názov', old.name, a.name.trim());
        } else {
          id = this.db.run('INSERT INTO shows (name, note, tune_asset_id, jingle_asset_id, clock_id) VALUES (?,?,?,?,?)', a.name.trim(), a.note ?? '', a.tuneAssetId, a.jingleAssetId, a.clockId).lastId;
          this.db.logChange(userId, 'show', id, 'create', null, null, a.name.trim());
        }
        return this.show(id);
      });
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', 'Relácia s týmto názvom už existuje');
      if (String(e).includes('FOREIGN')) throw new AppError('BAD_REQUEST', 'Zvolená zvučka, jingel alebo formátová hodina neexistuje');
      throw e;
    }
  }
  deleteShow(id: number, userId: number) {
    const s = this.show(id);
    this.db.run('DELETE FROM shows WHERE id = ?', id);
    this.db.logChange(userId, 'show', id, 'delete', null, s.name, null);
  }

  elements(showId: number): ShowElement[] {
    return this.db.all<Row>('SELECT * FROM show_elements WHERE show_id = ? ORDER BY pos, id', showId).map((r) => ({
      id: Number(r.id), showId: Number(r.show_id), pos: Number(r.pos), kind: String(r.kind) as ElementKind, label: String(r.label), assetId: num(r.asset_id), offsetMin: num(r.offset_min),
    }));
  }
  saveElement(a: { id?: number; showId: number; kind: ElementKind; label: string; assetId: number | null; offsetMin: number | null }, userId: number): ShowElement[] {
    this.show(a.showId);
    if (!ELEMENT_KINDS.includes(a.kind)) throw new AppError('BAD_REQUEST', 'Neznámy druh prvku');
    this.db.tx(() => {
      if (a.id != null) {
        const old = this.db.get<Row>('SELECT * FROM show_elements WHERE id = ? AND show_id = ?', a.id, a.showId);
        if (!old) throw new AppError('NOT_FOUND', 'Programový prvok neexistuje');
        this.db.run('UPDATE show_elements SET kind=?, label=?, asset_id=?, offset_min=? WHERE id=?', a.kind, a.label.trim(), a.assetId, a.offsetMin, a.id);
        if (num(old.offset_min) !== a.offsetMin) this.db.logChange(userId, 'show', a.showId, 'update', `čas prvku ${a.label}`, String(old.offset_min ?? ''), String(a.offsetMin ?? ''));
      } else {
        const pos = (this.db.get<{ m: number | null }>('SELECT MAX(pos) AS m FROM show_elements WHERE show_id = ?', a.showId)?.m ?? 0) + 1;
        this.db.run('INSERT INTO show_elements (show_id, pos, kind, label, asset_id, offset_min) VALUES (?,?,?,?,?,?)', a.showId, pos, a.kind, a.label.trim(), a.assetId, a.offsetMin);
        this.db.logChange(userId, 'show', a.showId, 'update', 'programový prvok', null, a.label.trim() || a.kind);
      }
    });
    return this.elements(a.showId);
  }
  deleteElement(id: number, userId: number): ShowElement[] {
    const r = this.db.get<Row>('SELECT * FROM show_elements WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Programový prvok neexistuje');
    this.db.run('DELETE FROM show_elements WHERE id = ?', id);
    this.db.logChange(userId, 'show', Number(r.show_id), 'update', 'programový prvok', String(r.label || r.kind), null);
    return this.elements(Number(r.show_id));
  }
  moveElement(id: number, direction: 'up' | 'down', userId: number): ShowElement[] {
    const r = this.db.get<Row>('SELECT * FROM show_elements WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Programový prvok neexistuje');
    const list = this.elements(Number(r.show_id));
    const i = list.findIndex((e) => e.id === id);
    const j = direction === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return list;
    this.db.tx(() => {
      // pozície sa prečíslujú, aby výmena fungovala aj pri rovnakých hodnotách
      const order = list.map((e) => e.id);
      [order[i], order[j]] = [order[j]!, order[i]!];
      order.forEach((eid, k) => this.db.run('UPDATE show_elements SET pos = ? WHERE id = ?', k + 1, eid));
      this.db.logChange(userId, 'show', Number(r.show_id), 'update', 'poradie prvkov', null, null);
    });
    return this.elements(Number(r.show_id));
  }

  /* ----- štruktúra vysielania ----- */
  structure(semesterId: number): StructureSlot[] {
    this.semester(semesterId);
    const hosts = this.db.all<{ slot_id: number; user_id: number }>(
      'SELECT h.slot_id, h.user_id FROM slot_hosts h JOIN structure_slots s ON s.id = h.slot_id WHERE s.semester_id = ? ORDER BY h.rowid', semesterId,
    );
    return this.db.all<Row>('SELECT * FROM structure_slots WHERE semester_id = ? ORDER BY day, start_min', semesterId).map((r) => ({
      id: Number(r.id), semesterId, day: Number(r.day), startMin: Number(r.start_min), endMin: Number(r.end_min), showId: num(r.show_id),
      automat: Number(r.automat) === 1, responsibleId: num(r.responsible_id), hostIds: hosts.filter((h) => h.slot_id === Number(r.id)).map((h) => h.user_id),
    }));
  }
  saveSlot(a: { id?: number; semesterId: number; day: number; startMin: number; endMin: number; showId: number | null; automat: boolean; responsibleId: number | null; hostIds: number[] }, userId: number): StructureSlot[] {
    this.semester(a.semesterId);
    if (a.endMin <= a.startMin) throw new AppError('BAD_REQUEST', 'Koniec slotu musí byť po jeho začiatku');
    if (!a.automat && a.showId == null) throw new AppError('BAD_REQUEST', 'Slot musí mať reláciu alebo byť Automat');
    if (a.automat && a.responsibleId == null) throw new AppError('BAD_REQUEST', 'Automat musí mať zodpovednú osobu');
    try {
      this.db.tx(() => {
        let id = a.id;
        if (id != null) {
          if (!this.db.get('SELECT id FROM structure_slots WHERE id = ? AND semester_id = ?', id, a.semesterId)) throw new AppError('NOT_FOUND', 'Slot neexistuje');
          this.db.run('UPDATE structure_slots SET day=?, start_min=?, end_min=?, show_id=?, automat=?, responsible_id=? WHERE id=?', a.day, a.startMin, a.endMin, a.automat ? null : a.showId, a.automat ? 1 : 0, a.automat ? a.responsibleId : null, id);
        } else {
          id = this.db.run('INSERT INTO structure_slots (semester_id, day, start_min, end_min, show_id, automat, responsible_id) VALUES (?,?,?,?,?,?,?)', a.semesterId, a.day, a.startMin, a.endMin, a.automat ? null : a.showId, a.automat ? 1 : 0, a.automat ? a.responsibleId : null).lastId;
        }
        this.db.run('DELETE FROM slot_hosts WHERE slot_id = ?', id);
        for (const u of new Set(a.hostIds)) this.db.run('INSERT INTO slot_hosts (slot_id, user_id) VALUES (?,?)', id, u);
        this.db.logChange(userId, 'slot', id, a.id != null ? 'update' : 'create', 'štruktúra vysielania', null, `${a.day}/${a.startMin}`);
      });
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', 'V tomto dni už je slot s rovnakým začiatkom');
      if (String(e).includes('FOREIGN')) throw new AppError('BAD_REQUEST', 'Zvolená relácia alebo osoba neexistuje');
      throw e;
    }
    return this.structure(a.semesterId);
  }
  deleteSlot(id: number, userId: number): StructureSlot[] {
    const r = this.db.get<Row>('SELECT semester_id FROM structure_slots WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Slot neexistuje');
    this.db.run('DELETE FROM structure_slots WHERE id = ?', id);
    this.db.logChange(userId, 'slot', id, 'delete', null, null, null);
    return this.structure(Number(r.semester_id));
  }

  /* ----- plán vysielania ----- */
  private rowBroadcast(r: Row): Broadcast {
    return {
      id: Number(r.id), semesterId: Number(r.semester_id), slotId: Number(r.slot_id), date: String(r.date), week: Number(r.week), status: String(r.status) as BroadcastStatus,
      substituteUserId: num(r.substitute_user_id), recordingAssetId: num(r.recording_asset_id), note: String(r.note), playlistId: num(r.playlist_id),
    };
  }
  /** Doplní konkrétne dátumy pre všetky sloty so reláciou alebo Automatom. Už existujúce riadky nechá nedotknuté. */
  generate(semesterId: number, userId: number): { created: number; total: number } {
    const s = this.semester(semesterId);
    let created = 0;
    this.db.tx(() => {
      for (const slot of this.structure(semesterId)) {
        if (!slot.automat && slot.showId == null) continue;
        for (const { week, date } of slotDates(s.startDate, s.weekFrom, s.weekTo, slot.day)) {
          created += this.db.run('INSERT OR IGNORE INTO broadcasts (semester_id, slot_id, date, week) VALUES (?,?,?,?)', semesterId, slot.id, date, week).changes;
        }
      }
      if (created) this.db.logChange(userId, 'semester', semesterId, 'update', 'plán vysielania', null, `${created} termínov`);
    });
    const total = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM broadcasts WHERE semester_id = ?', semesterId)?.n ?? 0;
    return { created, total };
  }
  broadcasts(semesterId: number, from?: string, to?: string): Broadcast[] {
    this.semester(semesterId);
    return this.db.all<Row>(
      'SELECT b.* FROM broadcasts b JOIN structure_slots s ON s.id = b.slot_id WHERE b.semester_id = ? AND b.date >= ? AND b.date <= ? ORDER BY b.date, s.start_min',
      semesterId, from ?? '0000-00-00', to ?? '9999-99-99',
    ).map((r) => this.rowBroadcast(r));
  }
  private broadcast(id: number): Broadcast {
    const r = this.db.get<Row>('SELECT * FROM broadcasts WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Termín vysielania neexistuje');
    return this.rowBroadcast(r);
  }
  updateBroadcast(a: { id: number; status?: BroadcastStatus; substituteUserId?: number | null; recordingAssetId?: number | null; note?: string }, userId: number): Broadcast {
    const old = this.broadcast(a.id);
    const next = { status: a.status ?? old.status, substituteUserId: a.substituteUserId === undefined ? old.substituteUserId : a.substituteUserId, recordingAssetId: a.recordingAssetId === undefined ? old.recordingAssetId : a.recordingAssetId, note: a.note ?? old.note };
    if (!BROADCAST_STATUSES.includes(next.status)) throw new AppError('BAD_REQUEST', 'Neznámy stav termínu');
    if (next.status !== 'substitute') next.substituteUserId = null;
    if (next.status !== 'recorded') next.recordingAssetId = null;
    try {
      this.db.tx(() => {
        this.db.run('UPDATE broadcasts SET status=?, substitute_user_id=?, recording_asset_id=?, note=? WHERE id=?', next.status, next.substituteUserId, next.recordingAssetId, next.note, a.id);
        if (old.status !== next.status) this.db.logChange(userId, 'broadcast', a.id, 'update', 'stav', old.status, next.status);
        if (old.substituteUserId !== next.substituteUserId) this.db.logChange(userId, 'broadcast', a.id, 'update', 'záskok', String(old.substituteUserId ?? ''), String(next.substituteUserId ?? ''));
        if (old.recordingAssetId !== next.recordingAssetId) this.db.logChange(userId, 'broadcast', a.id, 'update', 'záznam', String(old.recordingAssetId ?? ''), String(next.recordingAssetId ?? ''));
        if (old.note !== next.note) this.db.logChange(userId, 'broadcast', a.id, 'update', 'poznámka', old.note, next.note);
      });
    } catch (e) {
      if (String(e).includes('FOREIGN')) throw new AppError('BAD_REQUEST', 'Zvolená osoba alebo nahrávka neexistuje');
      throw e;
    }
    return this.broadcast(a.id);
  }

  private slotOf(b: Broadcast): StructureSlot {
    return this.structure(b.semesterId).find((s) => s.id === b.slotId)!;
  }
  /** Čas začiatku a konca termínu v ms miestneho času. */
  window(b: Broadcast): { startMs: number; endMs: number } {
    const s = this.slotOf(b);
    return { startMs: slotMs(b.date, s.startMin), endMs: slotMs(b.date, s.endMin) };
  }

  /** Pripraví playlist termínu: zvučka, jingel, programové prvky a hudba z formátovej hodiny relácie. */
  prepare(id: number, userId: number): { playlistId: number; inserted: number; skipped: string[] } {
    const b = this.broadcast(id);
    if (b.status === 'cancelled') throw new AppError('CONFLICT', 'Termín je zrušený');
    if (b.playlistId != null && this.db.get('SELECT id FROM playlists WHERE id = ?', b.playlistId)) throw new AppError('CONFLICT', 'Playlist pre tento termín už je pripravený');
    const slot = this.slotOf(b);
    const { startMs, endMs } = this.window(b);
    const show = slot.showId != null ? this.show(slot.showId) : null;
    const skipped: string[] = [];
    const seq: { assetId: number; dur: number; fixedMs?: number }[] = [];
    const add = (assetId: number | null, label: string, fixedMs?: number) => {
      if (assetId == null) { skipped.push(`${label} (bez zvukového súboru)`); return; }
      const a = this.library.get(assetId);
      if (!a) { skipped.push(`${label} (súbor už neexistuje)`); return; }
      seq.push({ assetId, dur: a.durationMs, fixedMs });
    };
    if (show) { add(show.tuneAssetId, 'Zvučka relácie'); add(show.jingleAssetId, 'Jingel relácie'); }
    if (b.status === 'recorded') {
      add(b.recordingAssetId, 'Záznam');
    } else if (show) {
      const els = this.elements(show.id);
      const head = els.filter((e) => e.offsetMin == null);
      const timed = els.filter((e) => e.offsetMin != null);
      for (const e of head) add(e.assetId, e.label || e.kind);
      const used = seq.reduce((t, x) => t + x.dur, 0);
      const music = show.clockId != null ? this.planner.musicFor(show.clockId, startMs, endMs - startMs - used) : [];
      const songs = music.map((assetId) => ({ assetId, dur: this.library.get(assetId)?.durationMs ?? 0 }));
      const pending = [...timed].sort((x, y) => (x.offsetMin ?? 0) - (y.offsetMin ?? 0));
      let cursor = startMs + seq.reduce((t, x) => t + x.dur, 0);
      const flush = (until: number) => {
        while (pending.length && startMs + (pending[0]!.offsetMin ?? 0) * 60_000 <= until) {
          const e = pending.shift()!;
          add(e.assetId, e.label || e.kind, startMs + (e.offsetMin ?? 0) * 60_000);
          cursor += seq[seq.length - 1]?.dur ?? 0;
        }
      };
      for (const song of songs) {
        flush(cursor);
        seq.push(song);
        cursor += song.dur;
      }
      flush(Number.MAX_SAFE_INTEGER);
    }
    if (seq.length === 0) throw new AppError('BAD_REQUEST', 'Termín nemá čo zaradiť do playlistu. Doplň zvučku, programové prvky alebo formátovú hodinu relácie.');
    const hh = `${String(Math.floor(slot.startMin / 60) % 24).padStart(2, '0')}:${String(slot.startMin % 60).padStart(2, '0')}`;
    const name = `${show?.name ?? 'Automat'} ${b.date} ${hh}`;
    return this.db.tx(() => {
      const pl = this.playlist.create(name, userId);
      for (const it of seq) {
        const itemId = this.playlist.insert(pl.id, it.assetId, null, userId);
        if (it.fixedMs != null) this.playlist.update(itemId, { fixedTimeMs: it.fixedMs }, userId);
      }
      this.db.run('UPDATE broadcasts SET playlist_id = ? WHERE id = ?', pl.id, id);
      this.db.logChange(userId, 'broadcast', id, 'update', 'playlist', null, name);
      return { playlistId: pl.id, inserted: seq.length, skipped };
    });
  }

  /** Skutočný playlist termínu z as-run logu. */
  asrunOf(id: number): { broadcast: Broadcast; rows: AsRunEntry[] } {
    const b = this.broadcast(id);
    const { startMs, endMs } = this.window(b);
    return { broadcast: b, rows: this.asrun.range(startMs, endMs) };
  }

  /* ----- súťaže ----- */
  private entries(contestId: number): ContestEntry[] {
    return this.db.all<Row>('SELECT * FROM contest_entries WHERE contest_id = ? ORDER BY id', contestId).map((r) => ({
      id: Number(r.id), contestId, name: String(r.name), contact: String(r.contact), note: String(r.note), recordingAssetId: num(r.recording_asset_id), sentAt: num(r.sent_at), isWinner: Number(r.is_winner) === 1,
    }));
  }
  contests(): Contest[] {
    return this.db.all<Row>('SELECT * FROM contests ORDER BY CASE state WHEN \'running\' THEN 0 WHEN \'planned\' THEN 1 ELSE 2 END, date DESC, id DESC').map((r) => ({
      id: Number(r.id), title: String(r.title), mechanism: String(r.mechanism), showId: num(r.show_id), date: String(r.date), state: String(r.state) as Contest['state'], note: String(r.note), entries: this.entries(Number(r.id)),
    }));
  }
  private contest(id: number): Contest {
    const c = this.contests().find((x) => x.id === id);
    if (!c) throw new AppError('NOT_FOUND', 'Súťaž neexistuje');
    return c;
  }
  saveContest(a: { id?: number; title: string; mechanism: string; showId: number | null; date: string; state: 'planned' | 'running' | 'done'; note?: string }, userId: number): Contest {
    return this.db.tx(() => {
      let id = a.id;
      try {
        if (id != null) {
          this.contest(id);
          this.db.run('UPDATE contests SET title=?, mechanism=?, show_id=?, date=?, state=?, note=? WHERE id=?', a.title.trim(), a.mechanism, a.showId, a.date, a.state, a.note ?? '', id);
        } else {
          id = this.db.run('INSERT INTO contests (title, mechanism, show_id, date, state, note) VALUES (?,?,?,?,?,?)', a.title.trim(), a.mechanism, a.showId, a.date, a.state, a.note ?? '').lastId;
        }
      } catch (e) {
        if (String(e).includes('FOREIGN')) throw new AppError('BAD_REQUEST', 'Zvolená relácia neexistuje');
        throw e;
      }
      this.db.logChange(userId, 'contest', id, a.id != null ? 'update' : 'create', 'súťaž', null, a.title.trim());
      return this.contest(id);
    });
  }
  deleteContest(id: number, userId: number) {
    const c = this.contest(id);
    this.db.run('DELETE FROM contests WHERE id = ?', id);
    this.db.logChange(userId, 'contest', id, 'delete', null, c.title, null);
  }
  saveEntry(a: { id?: number; contestId: number; name: string; contact: string; note?: string; recordingAssetId?: number | null }, userId: number): Contest {
    this.contest(a.contestId);
    try {
      this.db.tx(() => {
        if (a.id != null) {
          if (!this.db.get('SELECT id FROM contest_entries WHERE id = ? AND contest_id = ?', a.id, a.contestId)) throw new AppError('NOT_FOUND', 'Účastník neexistuje');
          this.db.run('UPDATE contest_entries SET name=?, contact=?, note=?, recording_asset_id=? WHERE id=?', a.name.trim(), a.contact, a.note ?? '', a.recordingAssetId ?? null, a.id);
        } else {
          this.db.run('INSERT INTO contest_entries (contest_id, name, contact, note, recording_asset_id) VALUES (?,?,?,?,?)', a.contestId, a.name.trim(), a.contact, a.note ?? '', a.recordingAssetId ?? null);
        }
        this.db.logChange(userId, 'contest', a.contestId, 'update', 'účastník', null, a.name.trim());
      });
    } catch (e) {
      if (String(e).includes('FOREIGN')) throw new AppError('BAD_REQUEST', 'Zvolená nahrávka neexistuje');
      throw e;
    }
    return this.contest(a.contestId);
  }
  deleteEntry(id: number, userId: number): Contest {
    const r = this.db.get<Row>('SELECT contest_id, name FROM contest_entries WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Účastník neexistuje');
    this.db.run('DELETE FROM contest_entries WHERE id = ?', id);
    this.db.logChange(userId, 'contest', Number(r.contest_id), 'update', 'účastník', String(r.name), null);
    return this.contest(Number(r.contest_id));
  }
  setWinner(contestId: number, entryId: number | null, userId: number): Contest {
    this.contest(contestId);
    if (entryId != null && !this.db.get('SELECT id FROM contest_entries WHERE id = ? AND contest_id = ?', entryId, contestId)) throw new AppError('NOT_FOUND', 'Účastník neexistuje');
    this.db.tx(() => {
      this.db.run('UPDATE contest_entries SET is_winner = 0 WHERE contest_id = ?', contestId);
      if (entryId != null) this.db.run('UPDATE contest_entries SET is_winner = 1 WHERE id = ?', entryId);
      this.db.logChange(userId, 'contest', contestId, 'update', 'výherca', null, String(entryId ?? ''));
    });
    return this.contest(contestId);
  }

  /* ----- SMTP ----- */
  private smtp(): SmtpConfig {
    const r = this.db.get<{ json: string }>('SELECT json FROM smtp_settings WHERE id = 1');
    return r ? { ...EMPTY_SMTP, ...(JSON.parse(r.json) as Partial<SmtpConfig>) } : { ...EMPTY_SMTP };
  }
  smtpInfo(): SmtpInfo {
    const c = this.smtp();
    return { host: c.host, port: c.port, secure: c.secure, user: c.user, from: c.from, to: c.to, hasPassword: c.password !== '' };
  }
  setSmtp(a: { host: string; port: number; secure: boolean; user: string; password?: string; from: string; to: string }, userId: number): SmtpInfo {
    const old = this.smtp();
    const next: SmtpConfig = { host: a.host.trim(), port: a.port, secure: a.secure, user: a.user.trim(), password: a.password === undefined || a.password === '' ? old.password : a.password, from: a.from.trim(), to: a.to.trim() };
    this.db.tx(() => {
      this.db.run('INSERT INTO smtp_settings (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json', JSON.stringify(next));
      for (const k of ['host', 'port', 'secure', 'user', 'from', 'to'] as const) if (old[k] !== next[k]) this.db.logChange(userId, 'settings', null, 'update', `smtp.${k}`, String(old[k]), String(next[k]));
      if (old.password !== next.password) this.db.logChange(userId, 'settings', null, 'update', 'smtp.password', null, 'zmenené');
    });
    return this.smtpInfo();
  }
  private requireSmtp(): SmtpConfig {
    const c = this.smtp();
    if (!c.host || !c.to) throw new AppError('BAD_REQUEST', 'Najprv vyplň server a adresu príjemcu v nastaveniach e-mailu');
    return c;
  }
  async testSmtp() {
    const c = this.requireSmtp();
    await this.send(c, { subject: 'R9 Playout: skúšobný e-mail', text: 'Odosielanie e-mailov z R9 Playout funguje.' });
  }
  private async send(c: SmtpConfig, m: MailMessage) {
    try { await this.mailer(c, m); } catch (e) { throw new AppError('BAD_REQUEST', `E-mail sa nepodarilo odoslať: ${e instanceof Error ? e.message : String(e)}`); }
  }
  /** Odošle nahrávku súťažného hovoru na nastavenú adresu. */
  async sendEntry(entryId: number, userId: number): Promise<Contest> {
    const r = this.db.get<Row>('SELECT * FROM contest_entries WHERE id = ?', entryId);
    if (!r) throw new AppError('NOT_FOUND', 'Účastník neexistuje');
    if (r.recording_asset_id == null) throw new AppError('BAD_REQUEST', 'Účastník nemá priradenú nahrávku');
    const c = this.requireSmtp();
    const a = this.db.get<{ file_path: string; title: string; format: string }>('SELECT file_path, title, format FROM assets WHERE id = ?', Number(r.recording_asset_id));
    if (!a) throw new AppError('NOT_FOUND', 'Nahrávka už neexistuje');
    const contest = this.contest(Number(r.contest_id));
    const ext = path.extname(a.file_path) || '.audio';
    const safe = String(r.name).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'hovor';
    await this.send(c, {
      subject: `Súťaž ${contest.title}: nahrávka od ${r.name}`,
      text: `Súťaž: ${contest.title}\nÚčastník: ${r.name}\nKontakt: ${r.contact}\nPoznámka: ${r.note}\n`,
      attachments: [{ filename: `${safe}${ext}`, path: path.resolve(a.file_path) }],
    });
    this.db.run('UPDATE contest_entries SET sent_at = ? WHERE id = ?', Date.now(), entryId);
    this.db.logChange(userId, 'contest', contest.id, 'update', 'odoslaná nahrávka', null, String(r.name));
    return this.contest(contest.id);
  }

  /* ----- import z tabuliek ----- */
  private async loadCsv(a: { csv?: string; url?: string }): Promise<string> {
    if (a.csv && a.csv.trim()) return a.csv;
    if (!a.url) throw new AppError('BAD_REQUEST', 'Vlož CSV alebo odkaz na tabuľku');
    const u = new URL(a.url);
    if (u.protocol !== 'https:' || !/(^|\.)(docs\.google\.com|googleusercontent\.com)$/.test(u.hostname)) throw new AppError('BAD_REQUEST', 'Podporovaný je iba odkaz na Google Sheets (docs.google.com)');
    let target = a.url;
    const m = u.pathname.match(/\/spreadsheets\/d\/([^/]+)/);
    if (m && !u.pathname.includes('/export') && !u.pathname.includes('/pub')) {
      const gid = (u.hash.match(/gid=(\d+)/) ?? u.search.match(/gid=(\d+)/))?.[1];
      target = `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
    }
    const res = await this.fetchFn(target, {});
    if (!res.ok) throw new AppError('BAD_REQUEST', `Tabuľku sa nepodarilo stiahnuť (stav ${res.status}). Skontroluj, či je zdieľaná na čítanie.`);
    return new TextDecoder('utf-8').decode(await res.arrayBuffer());
  }

  async importSheets(a: { semesterId: number; kind: 'structure' | 'plan'; csv?: string; url?: string; apply: boolean }, userId: number): Promise<ImportReport> {
    const sem = this.semester(a.semesterId);
    const rows = parseCsv(await this.loadCsv(a));
    const users = this.userNames();
    const findUser = (name: string) => users.find((u) => norm(u.name) === norm(name)) ?? users.find((u) => norm(u.name).startsWith(norm(name)) && norm(name).length >= 3);
    const unknownHosts = new Set<string>();
    const unknownShows = new Set<string>();
    const report: ImportReport = { slots: 0, entries: 0, created: 0, updated: 0, unknownHosts: [], unknownShows: [], problems: [], applied: a.apply };
    const showByName = (name: string) => this.shows().find((s) => norm(s.name) === norm(name));

    if (a.kind === 'structure') {
      const parsed = parseStructure(rows);
      report.problems.push(...parsed.problems);
      report.slots = parsed.slots.length;
      const byDay = new Map<number, number[]>();
      for (const s of parsed.slots) byDay.set(s.day, [...(byDay.get(s.day) ?? []), s.startMin]);
      const exec = () => {
        for (const s of parsed.slots) {
          const starts = [...new Set(byDay.get(s.day) ?? [])].sort((x, y) => x - y);
          const next = starts.find((x) => x > s.startMin);
          const endMin = s.endMin ?? (next !== undefined ? Math.min(next, s.startMin + 60) : s.startMin + 60);
          let show = s.cell.automat ? null : showByName(s.cell.show) ?? null;
          if (!s.cell.automat && !show) {
            unknownShows.add(s.cell.show);
            if (a.apply) show = this.saveShow({ name: s.cell.show, tuneAssetId: null, jingleAssetId: null, clockId: null }, userId);
          }
          const hostIds: number[] = [];
          for (const h of s.cell.hosts) { const u = findUser(h); if (u) hostIds.push(u.id); else unknownHosts.add(h); }
          const responsible = s.cell.automat ? hostIds[0] ?? null : null;
          if (s.cell.automat && responsible == null) { report.problems.push(`Automat v ${s.day}. dni o ${s.startMin} min nemá rozpoznanú zodpovednú osobu`); continue; }
          const existing = this.db.get<{ id: number }>('SELECT id FROM structure_slots WHERE semester_id = ? AND day = ? AND start_min = ?', a.semesterId, s.day, s.startMin);
          if (existing) report.updated++; else report.created++;
          if (a.apply) this.saveSlot({ id: existing?.id, semesterId: a.semesterId, day: s.day, startMin: s.startMin, endMin, showId: show?.id ?? null, automat: s.cell.automat, responsibleId: responsible, hostIds: s.cell.automat ? [] : hostIds }, userId);
        }
      };
      if (a.apply) this.db.tx(exec); else exec();
    } else {
      const parsed = parsePlan(rows);
      report.problems.push(...parsed.problems);
      report.entries = parsed.entries.length;
      const slots = this.structure(a.semesterId);
      const exec = () => {
        for (const e of parsed.entries) {
          const dow = ((parseIso(e.date).getDay() + 6) % 7) + 1;
          const slot = slots.find((s) => s.day === dow && s.startMin === e.startMin);
          if (!slot) { report.problems.push(`${e.date} ${Math.floor(e.startMin / 60)}:${String(e.startMin % 60).padStart(2, '0')}: v štruktúre nie je taký slot`); continue; }
          const sub = e.substitute ? findUser(e.substitute) : undefined;
          if (e.substitute && !sub) unknownHosts.add(e.substitute);
          const found = slotDates(sem.startDate, sem.weekFrom, sem.weekTo, slot.day).find((d) => d.date === e.date);
          if (!found) { report.problems.push(`${e.date}: dátum je mimo týždňov semestra`); continue; }
          const existing = this.db.get<{ id: number }>('SELECT id FROM broadcasts WHERE slot_id = ? AND date = ?', slot.id, e.date);
          if (existing) report.updated++; else report.created++;
          if (a.apply) {
            const id = existing?.id ?? this.db.run('INSERT INTO broadcasts (semester_id, slot_id, date, week) VALUES (?,?,?,?)', a.semesterId, slot.id, e.date, found.week).lastId;
            this.updateBroadcast({ id, status: e.status, substituteUserId: sub?.id ?? null, note: e.note }, userId);
          }
        }
      };
      if (a.apply) this.db.tx(exec); else exec();
    }
    report.unknownHosts = [...unknownHosts];
    report.unknownShows = [...unknownShows];
    return report;
  }
}
