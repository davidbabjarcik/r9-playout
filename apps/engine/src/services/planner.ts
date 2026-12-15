import {
  DEFAULT_RULES, type AssetKind, type FormatClock, type Plan, type PlanItem, type Rules, type SlotSpec, type StatsResult, type ViolationCode,
} from '@r9/protocol';
import { Tracker, generate, revalidate, type Cand, type PastPlay, type TimelineSlot } from '@r9/core';
import type { Db } from '../db/db';
import { AppError } from './library';

type Row = Record<string, unknown>;

const CAND_SQL = 'SELECT id, artist, title, kind, category_id, duration_ms, tempo_bpm, energy, vocal, era, mood FROM assets';
const toCand = (r: Row): Cand => ({
  id: Number(r.id), artist: String(r.artist), title: String(r.title), kind: String(r.kind), categoryId: r.category_id == null ? null : Number(r.category_id),
  durationMs: Number(r.duration_ms), tempoBpm: r.tempo_bpm == null ? null : Number(r.tempo_bpm), energy: r.energy == null ? null : Number(r.energy),
  vocal: String(r.vocal ?? ''), era: r.era == null ? null : Number(r.era), mood: String(r.mood ?? ''),
});

const dayStart = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
};
const hourStart = (iso: string, h: number): number => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, h, 0, 0, 0).getTime();
};
const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Hudobné plánovanie: pravidlá, formátové hodiny, generovanie plánov a štatistiky. */
export class PlannerService {
  constructor(private db: Db) {}

  /* ----- pravidlá ----- */
  rules(): Rules {
    const r = this.db.get<{ json: string }>('SELECT json FROM sched_rules WHERE id = 1');
    return r ? { ...DEFAULT_RULES, ...(JSON.parse(r.json) as Partial<Rules>) } : { ...DEFAULT_RULES };
  }
  setRules(rules: Rules, userId: number): Rules {
    const old = this.rules();
    this.db.tx(() => {
      this.db.run('INSERT INTO sched_rules (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json', JSON.stringify(rules));
      for (const k of Object.keys(rules) as (keyof Rules)[]) {
        if (old[k] !== rules[k]) this.db.logChange(userId, 'setting', 1, 'update', `pravidlá.${k}`, String(old[k]), String(rules[k]));
      }
    });
    return rules;
  }

  /* ----- formátové hodiny ----- */
  clocks(): FormatClock[] {
    return this.db.all<Row>('SELECT * FROM format_clocks ORDER BY name').map((r) => ({
      id: Number(r.id), name: String(r.name), note: String(r.note), slots: JSON.parse(String(r.slots_json)) as SlotSpec[],
    }));
  }
  saveClock(a: { id?: number; name: string; note?: string; slots: SlotSpec[] }, userId: number): FormatClock {
    try {
      return this.db.tx(() => {
        let id = a.id;
        const json = JSON.stringify(a.slots);
        if (id != null) {
          if (!this.db.get('SELECT id FROM format_clocks WHERE id = ?', id)) throw new AppError('NOT_FOUND', 'Formátová hodina neexistuje');
          this.db.run('UPDATE format_clocks SET name = ?, note = ?, slots_json = ? WHERE id = ?', a.name.trim(), a.note ?? '', json, id);
          this.db.logChange(userId, 'setting', id, 'update', 'formátová hodina', null, a.name.trim());
        } else {
          id = this.db.run('INSERT INTO format_clocks (name, note, slots_json) VALUES (?,?,?)', a.name.trim(), a.note ?? '', json).lastId;
          this.db.logChange(userId, 'setting', id, 'create', 'formátová hodina', null, a.name.trim());
        }
        return this.clocks().find((c) => c.id === id)!;
      });
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', 'Formátová hodina s týmto názvom už existuje');
      throw e;
    }
  }
  deleteClock(id: number, userId: number) {
    if (this.db.run('DELETE FROM format_clocks WHERE id = ?', id).changes === 0) throw new AppError('NOT_FOUND', 'Formátová hodina neexistuje');
    this.db.logChange(userId, 'setting', id, 'delete', 'formátová hodina', null, null);
  }

  /* ----- plány ----- */
  plans(): Plan[] {
    return this.db.all<Row>(
      `SELECT p.*, (SELECT COUNT(*) FROM plan_items i WHERE i.plan_id = p.id) AS items,
        (SELECT COUNT(*) FROM plan_items i WHERE i.plan_id = p.id AND i.violations != '') AS bad
       FROM plans p ORDER BY p.created_at DESC, p.id DESC`,
    ).map((r) => ({ id: Number(r.id), name: String(r.name), fromMs: Number(r.from_ms), toMs: Number(r.to_ms), createdAt: Number(r.created_at), items: Number(r.items), violations: Number(r.bad) }));
  }

  private plan(id: number): Plan {
    const p = this.plans().find((x) => x.id === id);
    if (!p) throw new AppError('NOT_FOUND', 'Plán neexistuje');
    return p;
  }

  getPlan(planId: number): { plan: Plan; items: PlanItem[] } {
    const plan = this.plan(planId);
    const rows = this.db.all<Row>(
      `SELECT i.*, a.title, a.artist, a.kind, a.duration_ms, a.category_id FROM plan_items i
       LEFT JOIN assets a ON a.id = i.asset_id WHERE i.plan_id = ? ORDER BY i.hour_ms, i.pos`, planId,
    );
    return {
      plan,
      items: rows.map((r) => ({
        id: Number(r.id), planId, atMs: Number(r.at_ms), hourMs: Number(r.hour_ms), pos: Number(r.pos), slot: JSON.parse(String(r.slot_json)) as SlotSpec,
        assetId: r.asset_id == null ? null : Number(r.asset_id), title: String(r.title ?? ''), artist: String(r.artist ?? ''), kind: (r.kind ?? null) as AssetKind | null,
        durationMs: Number(r.duration_ms ?? 0), categoryId: r.category_id == null ? null : Number(r.category_id),
        violations: String(r.violations) === '' ? [] : (String(r.violations).split(',') as ViolationCode[]),
      })),
    };
  }

  deletePlan(planId: number, userId: number) {
    const p = this.plan(planId);
    this.db.run('DELETE FROM plans WHERE id = ?', planId);
    this.db.logChange(userId, 'setting', planId, 'delete', 'plán', p.name, null);
  }

  private candidates(): Cand[] {
    return this.db.all<Row>(CAND_SQL).map(toCand);
  }

  private past(beforeMs: number): PastPlay[] {
    return this.db.all<Row>(
      "SELECT asset_id, artist, started_at FROM asrun WHERE kind = 'song' AND started_at >= ? AND started_at < ? ORDER BY started_at",
      beforeMs - 48 * 3_600_000, beforeMs,
    ).map((r) => ({ assetId: r.asset_id == null ? null : Number(r.asset_id), artist: String(r.artist), atMs: Number(r.started_at) }));
  }

  generate(a: { name: string; days: string[]; hours: (number | null)[]; seed?: number }, userId: number): { plan: Plan; items: PlanItem[] } {
    const clocks = new Map(this.clocks().map((c) => [c.id, c]));
    for (const id of a.hours) if (id != null && !clocks.has(id)) throw new AppError('NOT_FOUND', 'Zvolená formátová hodina neexistuje');
    if (a.hours.every((h) => h == null)) throw new AppError('BAD_REQUEST', 'Vyber aspoň jednu hodinu, ktorú sa má plánovať');
    const days = [...new Set(a.days)].sort();
    const timeline: TimelineSlot[] = [];
    for (const day of days) {
      for (let h = 0; h < 24; h++) {
        const cid = a.hours[h];
        if (cid == null) continue;
        const hourMs = hourStart(day, h);
        for (const slot of clocks.get(cid)!.slots) timeline.push({ hourMs, slot });
      }
    }
    const fromMs = dayStart(days[0]!);
    const toMs = dayStart(days[days.length - 1]!) + 86_400_000;
    const placed = generate(timeline, this.candidates(), this.past(fromMs), this.rules(), a.seed ?? Math.floor(Math.random() * 2 ** 31));
    return this.db.tx(() => {
      const planId = this.db.run('INSERT INTO plans (name, from_ms, to_ms, created_at, created_by) VALUES (?,?,?,?,?)', a.name.trim(), fromMs, toMs, Date.now(), userId).lastId;
      const posIn = new Map<number, number>();
      for (const p of placed) {
        const pos = posIn.get(p.hourMs) ?? 0;
        posIn.set(p.hourMs, pos + 1);
        this.db.run('INSERT INTO plan_items (plan_id, hour_ms, pos, slot_json, asset_id, at_ms, violations) VALUES (?,?,?,?,?,?,?)',
          planId, p.hourMs, pos, JSON.stringify(p.slot), p.assetId, p.atMs, p.violations.join(','));
      }
      this.db.logChange(userId, 'setting', planId, 'create', 'plán', null, a.name.trim());
      return this.getPlan(planId);
    });
  }

  private item(itemId: number): { id: number; plan_id: number; hour_ms: number; pos: number; slot_json: string; asset_id: number | null } {
    const r = this.db.get<{ id: number; plan_id: number; hour_ms: number; pos: number; slot_json: string; asset_id: number | null }>('SELECT * FROM plan_items WHERE id = ?', itemId);
    if (!r) throw new AppError('NOT_FOUND', 'Položka plánu neexistuje');
    return r;
  }

  /** Po ručnej úprave prepočíta časy a porušenia celého plánu. */
  private recheck(planId: number) {
    const plan = this.plan(planId);
    const rows = this.db.all<{ id: number; hour_ms: number; slot_json: string; asset_id: number | null }>(
      'SELECT id, hour_ms, slot_json, asset_id FROM plan_items WHERE plan_id = ? ORDER BY hour_ms, pos', planId,
    );
    const cands = new Map(this.candidates().map((c) => [c.id, c]));
    const res = revalidate(rows.map((r) => ({ hourMs: r.hour_ms, slot: JSON.parse(r.slot_json) as SlotSpec, assetId: r.asset_id })), cands, this.past(plan.fromMs), this.rules());
    rows.forEach((r, i) => this.db.run('UPDATE plan_items SET at_ms = ?, violations = ? WHERE id = ?', res[i]!.atMs, res[i]!.violations.join(','), r.id));
  }

  /** Hudba a grafika pre jeden termín podľa formátovej hodiny: poradie skladieb, ktoré sa zmestia do daného času. */
  musicFor(clockId: number, startMs: number, durationMs: number): number[] {
    const clock = this.clocks().find((c) => c.id === clockId);
    if (!clock || durationMs <= 0) return [];
    const hours = Math.max(1, Math.ceil(durationMs / 3_600_000));
    const timeline: TimelineSlot[] = [];
    for (let h = 0; h < hours; h++) for (const slot of clock.slots) timeline.push({ hourMs: startMs + h * 3_600_000, slot });
    const placed = generate(timeline, this.candidates(), this.past(startMs), this.rules(), Math.floor(Math.random() * 2 ** 31));
    const byId = new Map(this.candidates().map((c) => [c.id, c]));
    const out: number[] = [];
    let total = 0;
    for (const p of placed) {
      if (p.assetId == null) continue;
      if (total >= durationMs) break;
      out.push(p.assetId);
      total += byId.get(p.assetId)?.durationMs ?? 0;
    }
    return out;
  }

  /** Zoznam skladieb, ktoré by sa na danú pozíciu hodili, s ich prípadnými porušeniami. */
  suggest(itemId: number): { assetId: number; artist: string; title: string; durationMs: number; violations: ViolationCode[] }[] {
    const it = this.item(itemId);
    const plan = this.plan(it.plan_id);
    const slot = JSON.parse(it.slot_json) as SlotSpec;
    const all = this.getPlan(it.plan_id).items;
    const cands = this.candidates();
    const byId = new Map(cands.map((c) => [c.id, c]));
    const tracker = new Tracker(this.rules(), this.past(plan.fromMs));
    let atMs = it.hour_ms;
    for (const x of all) {
      if (x.id === itemId) { atMs = x.atMs; break; }
      tracker.add(x.assetId == null ? null : byId.get(x.assetId) ?? null, x.atMs);
    }
    const out = cands
      .filter((c) => c.id !== it.asset_id)
      .map((c) => ({ c, v: tracker.check(c, slot, atMs) }))
      .filter((x) => !x.v.includes('slot_mismatch'))
      .sort((a, b) => a.v.length - b.v.length || (tracker.lastPlayed(a.c.id) ?? 0) - (tracker.lastPlayed(b.c.id) ?? 0))
      .slice(0, 12);
    return out.map(({ c, v }) => ({ assetId: c.id, artist: c.artist, title: c.title, durationMs: c.durationMs, violations: v }));
  }

  replace(itemId: number, assetId: number, userId: number) {
    const it = this.item(itemId);
    if (!this.db.get('SELECT id FROM assets WHERE id = ?', assetId)) throw new AppError('NOT_FOUND', 'Skladba neexistuje');
    this.db.tx(() => {
      this.db.run('UPDATE plan_items SET asset_id = ? WHERE id = ?', assetId, itemId);
      this.db.logChange(userId, 'setting', it.plan_id, 'update', 'položka plánu', String(it.asset_id ?? ''), String(assetId));
      this.recheck(it.plan_id);
    });
    return this.getPlan(it.plan_id);
  }

  remove(itemId: number, userId: number) {
    const it = this.item(itemId);
    this.db.tx(() => {
      this.db.run('DELETE FROM plan_items WHERE id = ?', itemId);
      this.db.logChange(userId, 'setting', it.plan_id, 'update', 'položka plánu', String(it.asset_id ?? ''), null);
      this.recheck(it.plan_id);
    });
    return this.getPlan(it.plan_id);
  }

  /** Vymení skladbu so susednou pozíciou v rámci tej istej hodiny (pozície si ponechávajú svoje vlastnosti). */
  move(itemId: number, direction: 'up' | 'down', userId: number) {
    const it = this.item(itemId);
    const other = this.db.get<{ id: number; asset_id: number | null }>(
      `SELECT id, asset_id FROM plan_items WHERE plan_id = ? AND hour_ms = ? AND pos ${direction === 'up' ? '<' : '>'} ? ORDER BY pos ${direction === 'up' ? 'DESC' : 'ASC'} LIMIT 1`,
      it.plan_id, it.hour_ms, it.pos,
    );
    if (!other) return this.getPlan(it.plan_id);
    this.db.tx(() => {
      this.db.run('UPDATE plan_items SET asset_id = ? WHERE id = ?', other.asset_id, itemId);
      this.db.run('UPDATE plan_items SET asset_id = ? WHERE id = ?', it.asset_id, other.id);
      this.db.logChange(userId, 'setting', it.plan_id, 'update', 'poradie v pláne', null, null);
      this.recheck(it.plan_id);
    });
    return this.getPlan(it.plan_id);
  }

  /* ----- štatistiky ----- */
  stats(from: number, to: number): StatsResult {
    const total = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM asrun WHERE started_at >= ? AND started_at < ?', from, to)?.n ?? 0;
    const songs = this.db.all<Row>("SELECT a.asset_id, a.artist, a.title, a.started_at, s.category_id FROM asrun a LEFT JOIN assets s ON s.id = a.asset_id WHERE a.kind = 'song' AND a.started_at >= ? AND a.started_at < ?", from, to);
    const cats = new Map(this.db.all<{ id: number; name: string }>('SELECT id, name FROM categories').map((c) => [c.id, c.name]));
    const tracks = new Map<string, { assetId: number | null; artist: string; title: string; plays: number }>();
    const artists = new Map<string, number>();
    const catCount = new Map<number | null, number>();
    const days = new Map<string, number>();
    const hours = new Array<number>(24).fill(0);
    for (const r of songs) {
      const key = r.asset_id == null ? `${r.artist}|${r.title}` : `#${r.asset_id}`;
      const t = tracks.get(key) ?? { assetId: r.asset_id == null ? null : Number(r.asset_id), artist: String(r.artist), title: String(r.title), plays: 0 };
      t.plays++;
      tracks.set(key, t);
      const art = String(r.artist).trim() || '(bez interpreta)';
      artists.set(art, (artists.get(art) ?? 0) + 1);
      const c = r.category_id == null ? null : Number(r.category_id);
      catCount.set(c, (catCount.get(c) ?? 0) + 1);
      const at = Number(r.started_at);
      days.set(dayKey(at), (days.get(dayKey(at)) ?? 0) + 1);
      hours[new Date(at).getHours()]!++;
    }
    return {
      totalPlays: total,
      songPlays: songs.length,
      topTracks: [...tracks.values()].sort((a, b) => b.plays - a.plays || a.title.localeCompare(b.title)).slice(0, 25),
      topArtists: [...artists].map(([artist, plays]) => ({ artist, plays })).sort((a, b) => b.plays - a.plays || a.artist.localeCompare(b.artist)).slice(0, 25),
      categories: [...catCount].map(([categoryId, plays]) => ({ categoryId, name: categoryId == null ? 'Bez kategórie' : cats.get(categoryId) ?? 'Neznáma', plays })).sort((a, b) => b.plays - a.plays),
      perDay: [...days].map(([day, plays]) => ({ day, plays })).sort((a, b) => a.day.localeCompare(b.day)),
      perHour: hours.map((plays, hour) => ({ hour, plays })),
    };
  }
}
