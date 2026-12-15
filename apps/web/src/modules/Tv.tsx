import { useMemo } from 'react';
import { PLAYER_IDS } from '@r9/protocol';
import { computeSchedule, positionAt } from '@r9/core';
import { useStore } from '../net/store';
import { useNow } from '../ui/hooks';
import { KIND_SHORT, clockTime, formatMs, longDate } from '../ui/format';

/** Obrazovka pre televízor v štúdiu: čas, čo hrá, čo bude nasledovať. Iba na čítanie, bez ovládania. */
export function Tv() {
  const now = useNow(100);
  const players = useStore((s) => s.players);
  const items = useStore((s) => s.items);
  const clock = useStore((s) => s.clock);

  const playing = PLAYER_IDS.map((id) => players[id]).filter((p) => p.phase === 'playing' && p.anchorAt != null);
  const cur = playing.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0] ?? null;
  const pos = cur ? positionAt(cur.anchorPosMs, cur.anchorAt as number, now, cur.durationMs) : 0;
  const remain = cur ? Math.max(0, cur.durationMs - pos) : 0;
  const ending = cur != null && remain <= 10_000;
  const pct = cur && cur.durationMs > 0 ? Math.min(100, (pos / cur.durationMs) * 100) : 0;

  const upcoming = useMemo(() => {
    const live = items.filter((x) => x.status !== 'played' && x.status !== 'skipped' && x.status !== 'playing');
    const rows = computeSchedule(
      items.filter((x) => x.status !== 'played' && x.status !== 'skipped').map((x) => ({
        id: x.id, status: x.status, effectiveMs: x.effectiveMs, overlapInMs: x.overlapInMs,
        fixedTimeMs: x.fixedTimeMs, fixedPolicy: x.fixedPolicy, startedAt: x.startedAt,
      })),
      now,
    );
    const by = new Map(rows.map((r) => [r.id, r]));
    return live.slice(0, 5).map((x) => ({ item: x, start: by.get(x.id)?.plannedStartMs ?? null }));
  }, [items, now]);

  const next = clock?.nextFixed ?? null;
  const left = next ? next.atMs - now : null;
  const nextUrgent = left != null && left <= 60_000;
  const onAir = clock?.onAir ?? false;

  return (
    <div className="tv">
      <header className="tv-top">
        <div className="tv-brand"><img src="/favicon.svg" alt="" />R9 Playout</div>
        <div className="tv-onair" data-on={onAir}>{onAir ? 'ON AIR' : 'MIMO VYSIELANIA'}</div>
        <div className="tv-clock">
          <div className="tv-time">{clockTime(now)}</div>
          <div className="tv-date">{longDate(now)}</div>
        </div>
      </header>

      <section className="tv-now" data-ending={ending} data-idle={!cur}>
        <div className="tv-state">
          {cur ? (ending ? `Končí o ${formatMs(Math.ceil(remain / 1000) * 1000)}` : KIND_SHORT[cur.kind ?? 'song'] === 'Pesnička' ? 'Práve hrá' : `Práve hrá, ${(KIND_SHORT[cur.kind ?? 'song'] ?? '').toLowerCase()}`) : 'Teraz nič nehrá'}
        </div>
        <div className="tv-title">{cur?.title ?? ''}</div>
        <div className="tv-artist">{cur?.artist ?? ''}</div>
        <div className="tv-remain">{cur ? formatMs(Math.ceil(remain / 1000) * 1000) : '-:--'}</div>
        <div className="tv-bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${pct}%` }} />
        </div>
      </section>

      <section className="tv-next">
        <h2>Ďalej</h2>
        {upcoming.length === 0 && <p className="tv-empty">Playlist je prázdny</p>}
        <ol>
          {upcoming.map(({ item, start }) => (
            <li key={item.id}>
              <span className="tv-when">{start != null ? clockTime(start) : '--:--:--'}</span>
              <span className="tv-what"><b>{item.title}</b>{item.artist ? `, ${item.artist}` : ''}</span>
              {item.kind !== 'song' && <span className="tv-kind">{KIND_SHORT[item.kind]}</span>}
            </li>
          ))}
        </ol>
        <div className="tv-fixed" data-urgent={nextUrgent}>
          {next && left != null ? (left > 0 ? `${next.title} o ${formatMs(Math.ceil(left / 1000) * 1000)}` : `${next.title} teraz`) : ''}
        </div>
      </section>
    </div>
  );
}
