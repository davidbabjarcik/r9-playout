import { describe, expect, it } from 'vitest';
import { computeSchedule, estimateOffset, positionAt, suggestFit, type ScheduleInput } from './index';

const item = (id: number, effectiveMs: number, extra: Partial<ScheduleInput> = {}): ScheduleInput => ({
  id, status: 'planned', effectiveMs, overlapInMs: 0, fixedTimeMs: null, fixedPolicy: 'none', ...extra,
});

describe('estimateOffset', () => {
  it('vyberie vzorky s najkratším RTT a zistí posun', () => {
    const real = 5000; // engine je o 5 s vpred
    const samples = [
      { c0: 1000, s: 1000 + real + 200, c1: 1400 }, // zlá asymetria
      { c0: 2000, s: 2000 + real + 5, c1: 2010 },
      { c0: 3000, s: 3000 + real + 6, c1: 3012 },
      { c0: 4000, s: 4000 + real + 4, c1: 4008 },
    ];
    const r = estimateOffset(samples)!;
    expect(Math.abs(r.offset - real)).toBeLessThan(2);
    expect(r.rtt).toBe(8);
  });
  it('vráti null bez vzoriek', () => expect(estimateOffset([])).toBeNull());
});

describe('positionAt', () => {
  it('po hodine nedriftuje, pretože sa počíta z kotvy', () => {
    const anchorAt = 1_000_000;
    expect(positionAt(0, anchorAt, anchorAt + 3_600_000, 4_000_000)).toBe(3_600_000);
  });
  it('neprekročí dĺžku', () => expect(positionAt(0, 0, 9999, 100)).toBe(100));
});

describe('computeSchedule', () => {
  it('reťazí položky za sebou', () => {
    const r = computeSchedule([item(1, 1000), item(2, 2000)], 10_000);
    expect(r[0]!.plannedStartMs).toBe(10_000);
    expect(r[1]!.plannedStartMs).toBe(11_000);
    expect(r[1]!.plannedEndMs).toBe(13_000);
  });
  it('mix prekrýva položky', () => {
    const r = computeSchedule([item(1, 10_000), item(2, 5000, { overlapInMs: 3000 })], 0);
    expect(r[1]!.plannedStartMs).toBe(7000);
  });
  it('pevný čas vytvorí ticho, ak sa stíha', () => {
    const r = computeSchedule([item(1, 1000), item(2, 1000, { fixedTimeMs: 5000, fixedPolicy: 'hard' })], 0);
    expect(r[1]!.plannedStartMs).toBe(5000);
    expect(r[1]!.gapBeforeMs).toBe(4000);
  });
  it('tvrdý pevný čas hlási meškanie', () => {
    const r = computeSchedule([item(1, 9000), item(2, 1000, { fixedTimeMs: 5000, fixedPolicy: 'hard' })], 0);
    expect(r[1]!.lateByMs).toBe(4000);
  });
  it('hrajúca položka kotví plán na skutočný štart', () => {
    const r = computeSchedule([item(1, 10_000, { status: 'playing', startedAt: 1000 }), item(2, 1000)], 4000);
    expect(r[1]!.plannedStartMs).toBe(11_000);
  });
  it('odohrané položky preskočí', () => {
    const r = computeSchedule([item(1, 1000, { status: 'played' }), item(2, 1000)], 500);
    expect(r[0]!.plannedStartMs).toBeNull();
    expect(r[1]!.plannedStartMs).toBe(500);
  });
});

describe('suggestFit', () => {
  it('navrhne skrátenie poslednej položky pred správami', () => {
    const items = [item(1, 200_000), item(2, 180_000), item(3, 60_000, { fixedTimeMs: 300_000, fixedPolicy: 'hard' })];
    const s = suggestFit(items, 3, 0)!;
    expect(s.targetItemId).toBe(2);
    expect(s.overrunMs).toBe(80_000);
    expect(s.cutAtMs).toBe(100_000);
    expect(s.tooShort).toBe(false);
  });
  it('označí príliš krátky zostatok', () => {
    const items = [item(1, 200_000), item(2, 20_000), item(3, 60_000, { fixedTimeMs: 205_000, fixedPolicy: 'hard' })];
    const s = suggestFit(items, 3, 0)!;
    expect(s.tooShort).toBe(true);
  });
  it('bez prekročenia netreba skracovať', () => {
    const items = [item(1, 10_000), item(2, 60_000, { fixedTimeMs: 100_000, fixedPolicy: 'hard' })];
    expect(suggestFit(items, 2, 0)!.cutAtMs).toBeNull();
  });
});
