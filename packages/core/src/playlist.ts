export interface ScheduleInput {
  id: number;
  status: 'planned' | 'loaded' | 'playing' | 'played' | 'skipped';
  /** Skutočná dĺžka prehrania v ms (po skrátení). */
  effectiveMs: number;
  /** O koľko ms sa táto položka začne pred koncom predchádzajúcej (mix). */
  overlapInMs: number;
  fixedTimeMs: number | null;
  fixedPolicy: 'none' | 'hard' | 'soft';
  /** Pri hrajúcej položke: kedy sa rozozvučala. */
  startedAt?: number | null;
  /** Pri položke s pauzou po nej sa plánovanie ďalej predpokladá bez čakania. */
  pauseAfter?: boolean;
}

export interface ScheduleRow {
  id: number;
  plannedStartMs: number | null;
  plannedEndMs: number | null;
  /** > 0: pred pevným časom ostane ticho (ms). */
  gapBeforeMs: number;
  /** > 0: pevný čas sa nestihne, o toľko ms meškáme. */
  lateByMs: number;
}

export function computeSchedule(items: ScheduleInput[], nowMs: number): ScheduleRow[] {
  const out: ScheduleRow[] = [];
  let cursor = nowMs;
  for (const it of items) {
    if (it.status === 'played' || it.status === 'skipped') {
      out.push({ id: it.id, plannedStartMs: null, plannedEndMs: null, gapBeforeMs: 0, lateByMs: 0 });
      continue;
    }
    if (it.status === 'playing' && it.startedAt != null) {
      const end = it.startedAt + it.effectiveMs;
      out.push({ id: it.id, plannedStartMs: it.startedAt, plannedEndMs: end, gapBeforeMs: 0, lateByMs: 0 });
      cursor = Math.max(nowMs, end);
      continue;
    }
    let start = Math.max(nowMs, cursor - it.overlapInMs);
    let gap = 0;
    let late = 0;
    if (it.fixedTimeMs != null && it.fixedPolicy !== 'none') {
      if (start < it.fixedTimeMs) {
        gap = it.fixedTimeMs - start;
        start = it.fixedTimeMs;
      } else if (it.fixedPolicy === 'hard') {
        late = start - it.fixedTimeMs;
      }
    }
    const end = start + it.effectiveMs;
    out.push({ id: it.id, plannedStartMs: start, plannedEndMs: end, gapBeforeMs: gap, lateByMs: late });
    cursor = end;
  }
  return out;
}

export interface FitSuggestion {
  /** Položka, ktorú treba skrátiť (posledná pred pevným časom). */
  targetItemId: number;
  /** O koľko ms by sme inak prekročili pevný čas (> 0), alebo ticho pred ním (< 0). */
  overrunMs: number;
  /** Navrhnuté skrátenie: položka sa vyfaduje v tomto čase od svojho začiatku. null = netreba. */
  cutAtMs: number | null;
  /** true, ak by skrátenie bolo menšie než minimum a treba položku radšej vynechať. */
  tooShort: boolean;
}

export const MIN_CUT_MS = 8000;

/**
 * Návrh skrátenia, aby položka s pevným časom začala presne.
 * `items` sú iba čakajúce a hrajúce položky v poradí; `fixedItemId` je položka s pevným časom.
 */
export function suggestFit(items: ScheduleInput[], fixedItemId: number, nowMs: number): FitSuggestion | null {
  const idx = items.findIndex((x) => x.id === fixedItemId);
  if (idx <= 0) return null;
  const fixed = items[idx] as ScheduleInput;
  if (fixed.fixedTimeMs == null) return null;
  // Rozvrh bez pevných časov: kedy by položka začala, keby nič nečakalo.
  const free = items.map((x) => ({ ...x, fixedTimeMs: null, fixedPolicy: 'none' as const }));
  const sched = computeSchedule(free, nowMs);
  const prev = items[idx - 1] as ScheduleInput;
  const prevRow = sched[idx - 1];
  const fixedRow = sched[idx];
  if (!prevRow || !fixedRow || prevRow.plannedStartMs == null || fixedRow.plannedStartMs == null) return null;
  const overrun = fixedRow.plannedStartMs - fixed.fixedTimeMs;
  if (overrun <= 0) {
    return { targetItemId: prev.id, overrunMs: overrun, cutAtMs: null, tooShort: false };
  }
  const cut = prev.effectiveMs - overrun;
  return { targetItemId: prev.id, overrunMs: overrun, cutAtMs: cut, tooShort: cut < MIN_CUT_MS };
}
