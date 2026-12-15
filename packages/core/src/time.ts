/** Jedna vzorka merania posunu hodín (NTP štýl). */
export interface SyncSample {
  /** čas klienta pri odoslaní pingu */
  c0: number;
  /** čas enginu pri odpovedi */
  s: number;
  /** čas klienta pri prijatí pongu */
  c1: number;
}

/**
 * Odhad posunu: čas enginu = čas klienta + offset.
 * Berie sa medián z troch vzoriek s najkratším RTT (krátky RTT = najpresnejší odhad).
 */
export function estimateOffset(samples: SyncSample[]): { offset: number; rtt: number } | null {
  if (samples.length === 0) return null;
  const withRtt = samples
    .map((x) => ({ rtt: x.c1 - x.c0, offset: x.s - (x.c0 + x.c1) / 2 }))
    .filter((x) => x.rtt >= 0)
    .sort((a, b) => a.rtt - b.rtt)
    .slice(0, 3);
  if (withRtt.length === 0) return null;
  const offsets = withRtt.map((x) => x.offset).sort((a, b) => a - b);
  const offset = offsets[Math.floor(offsets.length / 2)] as number;
  return { offset, rtt: (withRtt[0] as { rtt: number }).rtt };
}

/** Pozícia v súbore z kotvy; kotva sa obnovuje, takže chyba nenarastá. */
export function positionAt(anchorPosMs: number, anchorAt: number, nowMs: number, durationMs: number): number {
  return Math.min(durationMs, Math.max(0, anchorPosMs + (nowMs - anchorAt)));
}

export function remainingAt(anchorPosMs: number, anchorAt: number, nowMs: number, durationMs: number): number {
  return Math.max(0, durationMs - positionAt(anchorPosMs, anchorAt, nowMs, durationMs));
}
