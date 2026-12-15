import type { Rules, SlotSpec, ViolationCode } from '@r9/protocol';

/** Skladba alebo grafika, ktorú môže generátor vybrať. */
export interface Cand {
  id: number;
  artist: string;
  title: string;
  kind: string;
  categoryId: number | null;
  durationMs: number;
  tempoBpm: number | null;
  energy: number | null;
  vocal: string;
  era: number | null;
  mood: string;
}

export interface PastPlay { assetId: number | null; artist: string; atMs: number }

/** Jedna pozícia na časovej osi plánu: začiatok hodiny a čo tam patrí. */
export interface TimelineSlot { hourMs: number; slot: SlotSpec }

export interface Placed { slot: SlotSpec; hourMs: number; atMs: number; assetId: number | null; violations: ViolationCode[] }

const DAY_KEY = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};
const norm = (s: string) => s.trim().toLowerCase();

export function matchesSlot(c: Cand, s: SlotSpec): boolean {
  if (s.type === 'music') {
    if (c.kind !== 'song') return false;
  } else {
    if (c.kind === 'song') return false;
    if (s.assetKind && c.kind !== s.assetKind) return false;
  }
  if (s.categoryId != null && c.categoryId !== s.categoryId) return false;
  if (s.vocal && c.vocal !== s.vocal) return false;
  if (s.energyMin != null && (c.energy == null || c.energy < s.energyMin)) return false;
  if (s.energyMax != null && (c.energy == null || c.energy > s.energyMax)) return false;
  if (s.tempoMin != null && (c.tempoBpm == null || c.tempoBpm < s.tempoMin)) return false;
  if (s.tempoMax != null && (c.tempoBpm == null || c.tempoBpm > s.tempoMax)) return false;
  if (s.era != null && c.era !== s.era) return false;
  if (s.mood && norm(c.mood) !== norm(s.mood)) return false;
  return true;
}

/**
 * Sleduje, čo už v pláne zaznelo, a kontroluje pravidlá voči všetkému, čo bolo skôr.
 * Položky sa musia pridávať v časovom poradí.
 */
export class Tracker {
  private lastAsset = new Map<number, number>();
  private lastArtist = new Map<string, number>();
  private perDay = new Map<string, number>();
  private prev: Cand | null = null;
  private run = 0;

  constructor(private rules: Rules, past: PastPlay[] = []) {
    for (const p of [...past].sort((a, b) => a.atMs - b.atMs)) {
      if (p.assetId != null) {
        this.lastAsset.set(p.assetId, p.atMs);
        const k = `${p.assetId}|${DAY_KEY(p.atMs)}`;
        this.perDay.set(k, (this.perDay.get(k) ?? 0) + 1);
      }
      if (p.artist.trim()) this.lastArtist.set(norm(p.artist), p.atMs);
    }
  }

  lastPlayed(assetId: number): number | undefined {
    return this.lastAsset.get(assetId);
  }

  check(c: Cand | null, slot: SlotSpec, atMs: number): ViolationCode[] {
    if (!c) return ['no_candidate'];
    const v: ViolationCode[] = [];
    const r = this.rules;
    if (!matchesSlot(c, slot)) v.push('slot_mismatch');
    if (c.kind !== 'song') return v;
    const artist = norm(c.artist);
    if (r.artistGapMin > 0 && artist) {
      const t = this.lastArtist.get(artist);
      if (t !== undefined && atMs - t < r.artistGapMin * 60_000) v.push('artist_gap');
    }
    if (r.trackGapHours > 0) {
      const t = this.lastAsset.get(c.id);
      if (t !== undefined && atMs - t < r.trackGapHours * 3_600_000) v.push('track_gap');
    }
    if (r.maxPlaysPerDay > 0 && (this.perDay.get(`${c.id}|${DAY_KEY(atMs)}`) ?? 0) >= r.maxPlaysPerDay) v.push('daily_max');
    if (this.prev) {
      if (r.maxSameCategoryRun > 0 && c.categoryId != null && this.prev.categoryId === c.categoryId && this.run >= r.maxSameCategoryRun) v.push('category_run');
      if (r.maxTempoDelta > 0 && c.tempoBpm != null && this.prev.tempoBpm != null && Math.abs(c.tempoBpm - this.prev.tempoBpm) > r.maxTempoDelta) v.push('tempo_jump');
      if (r.maxEnergyDelta > 0 && c.energy != null && this.prev.energy != null && Math.abs(c.energy - this.prev.energy) > r.maxEnergyDelta) v.push('energy_jump');
    }
    return v;
  }

  add(c: Cand | null, atMs: number) {
    if (!c || c.kind !== 'song') return;
    this.lastAsset.set(c.id, atMs);
    if (c.artist.trim()) this.lastArtist.set(norm(c.artist), atMs);
    const k = `${c.id}|${DAY_KEY(atMs)}`;
    this.perDay.set(k, (this.perDay.get(k) ?? 0) + 1);
    this.run = this.prev && c.categoryId != null && this.prev.categoryId === c.categoryId ? this.run + 1 : 1;
    this.prev = c;
  }
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Vygeneruje plán pre zadané pozície. Pre každú pozíciu vyberie skladbu, ktorá nerobí žiadne porušenie pravidiel,
 * a spomedzi nich uprednostní tie, čo dlho nezazneli. Ak takú nenájde, vezme tú s najmenším počtom porušení a porušenia vyznačí.
 */
export function generate(timeline: TimelineSlot[], cands: Cand[], past: PastPlay[], rules: Rules, seed: number): Placed[] {
  const rnd = mulberry32(seed);
  const tracker = new Tracker(rules, past);
  const out: Placed[] = [];
  let hour = -1;
  let cursor = 0;
  for (const t of timeline) {
    if (t.hourMs !== hour) { hour = t.hourMs; cursor = t.hourMs; }
    const atMs = cursor;
    const pool = cands.filter((c) => matchesSlot(c, t.slot));
    let best: { c: Cand; v: ViolationCode[] } | null = null;
    if (pool.length > 0) {
      const clean: { c: Cand; w: number }[] = [];
      let worst: { c: Cand; v: ViolationCode[] }[] = [];
      let min = Infinity;
      for (const c of pool) {
        const v = tracker.check(c, t.slot, atMs);
        if (v.length === 0) {
          const last = tracker.lastPlayed(c.id);
          const agoH = last === undefined ? 24 * 14 : Math.min(24 * 14, (atMs - last) / 3_600_000);
          clean.push({ c, w: Math.sqrt(agoH + 1) });
        } else if (v.length < min) { min = v.length; worst = [{ c, v }]; } else if (v.length === min) worst.push({ c, v });
      }
      if (clean.length > 0) {
        const total = clean.reduce((s, x) => s + x.w, 0);
        let r = rnd() * total;
        const pick = clean.find((x) => (r -= x.w) <= 0) ?? (clean[clean.length - 1] as { c: Cand; w: number });
        best = { c: pick.c, v: [] };
      } else {
        best = worst[Math.floor(rnd() * worst.length)] ?? null;
      }
    }
    if (best) {
      out.push({ slot: t.slot, hourMs: t.hourMs, atMs, assetId: best.c.id, violations: best.v });
      tracker.add(best.c, atMs);
      cursor += best.c.durationMs;
    } else {
      out.push({ slot: t.slot, hourMs: t.hourMs, atMs, assetId: null, violations: ['no_candidate'] });
    }
  }
  return out;
}

/** Prepočíta časy a porušenia po ručnej úprave. Položky sú v poradí plánu. */
export function revalidate(
  items: { hourMs: number; slot: SlotSpec; assetId: number | null }[],
  cands: Map<number, Cand>,
  past: PastPlay[],
  rules: Rules,
): { atMs: number; violations: ViolationCode[] }[] {
  const tracker = new Tracker(rules, past);
  let hour = -1;
  let cursor = 0;
  return items.map((it) => {
    if (it.hourMs !== hour) { hour = it.hourMs; cursor = it.hourMs; }
    const c = it.assetId == null ? null : cands.get(it.assetId) ?? null;
    const atMs = cursor;
    const violations = tracker.check(c, it.slot, atMs);
    tracker.add(c, atMs);
    cursor += c?.durationMs ?? 0;
    return { atMs, violations };
  });
}
