import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, EMPTY_SLOT, type Rules, type SlotSpec } from '@r9/protocol';
import { Tracker, generate, matchesSlot, revalidate, type Cand } from './scheduler';

const H = 3_600_000;
const t0 = new Date(2026, 8, 7, 8, 0, 0).getTime(); // 7. 9. 2026 08:00 miestneho času

const song = (id: number, p: Partial<Cand> = {}): Cand => ({
  id, artist: `Interpret ${id}`, title: `Pieseň ${id}`, kind: 'song', categoryId: 1, durationMs: 3 * 60_000, tempoBpm: 100, energy: 3, vocal: 'male', era: 2010, mood: '', ...p,
});
const music = (p: Partial<SlotSpec> = {}): SlotSpec => ({ ...EMPTY_SLOT, ...p });
const hourOf = (n: number, slot: SlotSpec = music()) => Array.from({ length: n }, () => ({ hourMs: t0, slot }));
const loose: Rules = { artistGapMin: 0, trackGapHours: 0, maxPlaysPerDay: 0, maxSameCategoryRun: 0, maxTempoDelta: 0, maxEnergyDelta: 0 };

describe('matchesSlot', () => {
  it('filtruje podľa kategórie, vokálu, energie, tempa, obdobia a nálady', () => {
    const c = song(1, { categoryId: 2, vocal: 'female', energy: 4, tempoBpm: 120, era: 1990, mood: 'Veselá' });
    expect(matchesSlot(c, music({ categoryId: 2, vocal: 'female', energyMin: 3, energyMax: 5, tempoMin: 100, tempoMax: 130, era: 1990, mood: 'veselá' }))).toBe(true);
    expect(matchesSlot(c, music({ categoryId: 3 }))).toBe(false);
    expect(matchesSlot(c, music({ vocal: 'male' }))).toBe(false);
    expect(matchesSlot(c, music({ energyMin: 5 }))).toBe(false);
    expect(matchesSlot(c, music({ tempoMax: 110 }))).toBe(false);
    expect(matchesSlot(c, music({ era: 2000 }))).toBe(false);
    expect(matchesSlot(song(2, { energy: null }), music({ energyMin: 1 }))).toBe(false); // chýbajúci údaj nevyhovuje obmedzeniu
  });
  it('grafika sa páruje podľa druhu a hudobná pozícia berie len pesničky', () => {
    const j = song(9, { kind: 'jingle' });
    expect(matchesSlot(j, music())).toBe(false);
    expect(matchesSlot(j, music({ type: 'graphics', assetKind: 'jingle' }))).toBe(true);
    expect(matchesSlot(j, music({ type: 'graphics', assetKind: 'promo' }))).toBe(false);
    expect(matchesSlot(song(1), music({ type: 'graphics' }))).toBe(false);
  });
});

describe('Tracker a pravidlá', () => {
  const rules: Rules = { artistGapMin: 60, trackGapHours: 2, maxPlaysPerDay: 1, maxSameCategoryRun: 2, maxTempoDelta: 30, maxEnergyDelta: 1 };
  it('zachytí opakovanie interpreta, skladby a dennú hranicu', () => {
    const tr = new Tracker(rules, [{ assetId: 5, artist: 'Rovnaký', atMs: t0 - 30 * 60_000 }]);
    expect(tr.check(song(1, { artist: 'rovnaký' }), music(), t0)).toContain('artist_gap');
    expect(tr.check(song(5), music(), t0)).toEqual(expect.arrayContaining(['track_gap', 'daily_max']));
    expect(tr.check(song(6), music(), t0)).toEqual([]);
    expect(tr.check(song(1, { artist: 'Rovnaký' }), music(), t0 + 2 * H)).toEqual([]);
  });
  it('maximum rovnakej kategórie za sebou, skoky tempa a energie', () => {
    const tr = new Tracker({ ...rules, artistGapMin: 0, trackGapHours: 0, maxPlaysPerDay: 0 }, []);
    tr.add(song(1), t0);
    tr.add(song(2), t0 + 1);
    expect(tr.check(song(3), music(), t0 + 2)).toContain('category_run');
    expect(tr.check(song(3, { categoryId: 2 }), music(), t0 + 2)).toEqual([]);
    expect(tr.check(song(3, { categoryId: 2, tempoBpm: 160 }), music(), t0 + 2)).toContain('tempo_jump');
    expect(tr.check(song(3, { categoryId: 2, energy: 5 }), music(), t0 + 2)).toContain('energy_jump');
  });
  it('grafika sa pravidlami pre pesničky neriadi a pesnička s prázdnym interpretom nehlási zhodu', () => {
    const tr = new Tracker(rules, []);
    tr.add(song(1, { kind: 'jingle' }), t0);
    expect(tr.check(song(1, { kind: 'jingle' }), music({ type: 'graphics' }), t0 + 1)).toEqual([]);
    tr.add(song(2, { artist: '' }), t0);
    expect(tr.check(song(3, { artist: '' }), music(), t0 + 1)).not.toContain('artist_gap');
  });
});

describe('generate', () => {
  const pool = Array.from({ length: 40 }, (_, i) => song(i + 1));
  const rules: Rules = { artistGapMin: 120, trackGapHours: 12, maxPlaysPerDay: 1, maxSameCategoryRun: 0, maxTempoDelta: 0, maxEnergyDelta: 0 };

  it('je deterministické pre rovnaký seed a líši sa pri inom', () => {
    const tl = hourOf(8);
    const a = generate(tl, pool, [], rules, 42).map((p) => p.assetId);
    const b = generate(tl, pool, [], rules, 42).map((p) => p.assetId);
    const c = generate(tl, pool, [], rules, 43).map((p) => p.assetId);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
  it('pri dostatku skladieb nevznikne žiadne porušenie a nič sa neopakuje', () => {
    const out = generate(hourOf(12), pool, [], rules, 7);
    expect(out.every((p) => p.violations.length === 0)).toBe(true);
    expect(new Set(out.map((p) => p.assetId)).size).toBe(12);
  });
  it('časy v hodine nadväzujú podľa dĺžok a s novou hodinou sa vrátia na jej začiatok', () => {
    const tl = [...hourOf(3), ...Array.from({ length: 2 }, () => ({ hourMs: t0 + H, slot: music() }))];
    const out = generate(tl, pool, [], loose, 1);
    expect(out.map((p) => p.atMs - t0)).toEqual([0, 180_000, 360_000, H, H + 180_000]);
  });
  it('minulé odohrania sa rešpektujú (interpret hral pred 10 minútami)', () => {
    const only = [song(1, { artist: 'A' }), song(2, { artist: 'B' })];
    const out = generate(hourOf(1), only, [{ assetId: 1, artist: 'A', atMs: t0 - 10 * 60_000 }], rules, 3);
    expect(out[0]?.assetId).toBe(2);
  });
  it('keď pravidlá nejdú splniť, vyberie najmenej zlú skladbu a porušenie vyznačí', () => {
    const few = [song(1, { artist: 'A' }), song(2, { artist: 'A' })];
    const out = generate(hourOf(2), few, [], rules, 1);
    expect(out[0]?.violations).toEqual([]);
    expect(out[1]?.assetId).not.toBeNull();
    expect(out[1]?.violations).toContain('artist_gap');
  });
  it('bez skladby pre pozíciu vráti prázdnu položku s označením', () => {
    const out = generate(hourOf(1, music({ categoryId: 99 })), pool, [], loose, 1);
    expect(out[0]).toMatchObject({ assetId: null, violations: ['no_candidate'] });
  });
  it('pozíciu s kategóriou obsadí skladbou z tejto kategórie a grafiku grafikou', () => {
    const mixed = [song(1, { categoryId: 1 }), song(2, { categoryId: 2 }), song(3, { kind: 'jingle', categoryId: null })];
    const tl = [{ hourMs: t0, slot: music({ categoryId: 2 }) }, { hourMs: t0, slot: music({ type: 'graphics', assetKind: 'jingle' }) }];
    expect(generate(tl, mixed, [], loose, 5).map((p) => p.assetId)).toEqual([2, 3]);
  });
  it('rýchlo zvládne týždeň (7 dní po 24 hodín, 12 pozícií) nad tisícom skladieb', () => {
    const big = Array.from({ length: 1500 }, (_, i) => song(i + 1, { categoryId: (i % 5) + 1 }));
    const tl = Array.from({ length: 7 * 24 * 12 }, (_, i) => ({ hourMs: t0 + Math.floor(i / 12) * H, slot: music() }));
    const t = Date.now();
    const out = generate(tl, big, [], DEFAULT_RULES, 9);
    expect(out).toHaveLength(2016);
    expect(Date.now() - t).toBeLessThan(5000);
  });
});

describe('revalidate', () => {
  it('po ručnej výmene prepočíta časy a porušenia', () => {
    const cands = new Map([song(1, { artist: 'A' }), song(2, { artist: 'A' }), song(3, { artist: 'C' })].map((c) => [c.id, c]));
    const rules: Rules = { ...loose, artistGapMin: 60 };
    const res = revalidate([{ hourMs: t0, slot: music(), assetId: 1 }, { hourMs: t0, slot: music(), assetId: 2 }], cands, [], rules);
    expect(res[1]?.violations).toEqual(['artist_gap']);
    expect(res[1]?.atMs).toBe(t0 + 180_000);
    const fixed = revalidate([{ hourMs: t0, slot: music(), assetId: 1 }, { hourMs: t0, slot: music(), assetId: 3 }], cands, [], rules);
    expect(fixed[1]?.violations).toEqual([]);
    expect(revalidate([{ hourMs: t0, slot: music(), assetId: null }], cands, [], rules)[0]?.violations).toEqual(['no_candidate']);
  });
});
