import { useEffect, useMemo, useRef, useState } from 'react';
import { computeSchedule } from '@r9/core';
import { PLAYER_IDS, type PlaylistItem } from '@r9/protocol';
import { client } from '../net/client';
import { useStore } from '../net/store';
import { useNow } from '../ui/hooks';
import { KIND_SHORT, clockTime, formatMs } from '../ui/format';

interface Props {
  selectedId: number | null;
  onSelect: (id: number | null) => void;
}

export function Playlist({ selectedId, onSelect }: Props) {
  const items = useStore((s) => s.items);
  const clock = useStore((s) => s.clock);
  const players = useStore((s) => s.players);
  const now = useNow(500);
  const [dropBefore, setDropBefore] = useState<number | 'end' | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const sched = useMemo(() => {
    const live = items.filter((x) => x.status !== 'played' && x.status !== 'skipped');
    const rows = computeSchedule(
      live.map((x) => ({
        id: x.id, status: x.status, effectiveMs: x.effectiveMs, overlapInMs: x.overlapInMs,
        fixedTimeMs: x.fixedTimeMs, fixedPolicy: x.fixedPolicy, startedAt: x.startedAt,
      })),
      now,
    );
    return new Map(rows.map((r) => [r.id, r]));
  }, [items, now]);

  const firstPending = items.find((x) => x.status !== 'played' && x.status !== 'skipped')?.id;
  useEffect(() => {
    // posúva sa iba zoznam, nie celé okno (scrollIntoView by posunul aj nadradené prvky)
    const box = body.current;
    const el = box?.querySelector<HTMLElement>(`[data-id="${firstPending}"]`);
    if (box && el) box.scrollTop = Math.max(0, el.offsetTop - box.clientHeight / 3);
  }, [firstPending]);

  const mainId = clock?.mainPlaylistId ?? 1;
  const mode = clock?.mode ?? 'live_assist';
  const prevOf = (id: number | 'end'): number | null => {
    if (id === 'end') return items.length ? (items[items.length - 1] as PlaylistItem).id : null;
    const i = items.findIndex((x) => x.id === id);
    return i > 0 ? (items[i - 1] as PlaylistItem).id : null;
  };

  const onDrop = (e: React.DragEvent, target: number | 'end') => {
    e.preventDefault();
    setDropBefore(null);
    const after = prevOf(target);
    const moving = e.dataTransfer.getData('application/x-r9-item');
    const asset = e.dataTransfer.getData('application/x-r9-asset');
    if (moving) {
      const id = Number(moving);
      if (id !== target && id !== after) void client.run('playlist.move', { itemId: id, afterItemId: after });
    } else if (asset) {
      void client.run('playlist.insert', { playlistId: mainId, assetId: Number(asset), afterItemId: after });
    }
  };

  const loadToFree = (id: number) => {
    const free = PLAYER_IDS.find((p) => players[p].phase === 'empty');
    if (!free) return void client.run('player.load', { player: 'A', itemId: id });
    void client.run('player.load', { player: free, itemId: id });
  };

  return (
    <section className="pane playlist" aria-label="Playlist">
      <div className="pane-head">
        <h2>Playlist</h2>
        <div className="seg" role="group" aria-label="Režim vysielania">
          {([['live_assist', 'Live assist'], ['auto', 'Auto'], ['manual', 'Manuál']] as const).map(([m, label]) => (
            <button key={m} aria-pressed={mode === m} onClick={() => client.run('onair.setMode', { mode: m })}>{label}</button>
          ))}
        </div>
        <div className="spacer" />
        <button className="btn small" onClick={() => client.run('playlist.clearPlayed', { playlistId: mainId })}>Vyčistiť odohrané</button>
      </div>
      <div className="pane-body" ref={body}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => onDrop(e, 'end')}>
        <table className="table">
          <thead>
            <tr><th>Čas</th><th>Typ</th><th>Interpret a názov</th><th className="num">Dĺžka</th><th>Poznámka</th><th /></tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const r = sched.get(it.id);
              const notes: React.ReactNode[] = [];
              if (it.fixedPolicy !== 'none' && it.fixedTimeMs != null) notes.push(<span key="f" className="flag fixed">{it.fixedPolicy === 'hard' ? 'Pevne' : 'Najskôr'} {clockTime(it.fixedTimeMs)}</span>);
              if (r && r.lateByMs > 1000) notes.push(<span key="l" className="flag late">Mešká o {formatMs(r.lateByMs)}</span>);
              if (r && r.gapBeforeMs > 1000) notes.push(<span key="g" className="flag gap">Ticho {formatMs(r.gapBeforeMs)}</span>);
              if (it.cutAtMs != null) notes.push(<span key="c" className="flag">Skrátené na {formatMs(it.cutAtMs)}</span>);
              if (it.pauseAfter) notes.push(<span key="p" className="flag">Pauza po</span>);
              if (it.overlapInMs > 0) notes.push(<span key="o" className="flag">Mix {formatMs(it.overlapInMs, true)}</span>);
              const holder = PLAYER_IDS.find((p) => players[p].itemId === it.id);
              return (
                <tr
                  key={it.id}
                  className="row"
                  data-id={it.id}
                  data-sel={selectedId === it.id}
                  data-status={it.status}
                  data-dropbefore={dropBefore === it.id}
                  draggable={it.status !== 'playing'}
                  onDragStart={(e) => { e.dataTransfer.setData('application/x-r9-item', String(it.id)); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDropBefore(it.id); }}
                  onDragLeave={() => setDropBefore((d) => (d === it.id ? null : d))}
                  onDrop={(e) => { e.stopPropagation(); onDrop(e, it.id); }}
                  onClick={() => onSelect(it.id)}
                >
                  <td className="mono">{it.status === 'playing' && it.startedAt ? clockTime(it.startedAt) : r?.plannedStartMs != null ? clockTime(r.plannedStartMs) : ''}</td>
                  <td><span className="flag kind">{KIND_SHORT[it.kind] ?? it.kind}</span></td>
                  <td className="cell-title"><b>{it.title}</b>{it.artist ? <span className="muted">, {it.artist}</span> : null}</td>
                  <td className="num mono">{formatMs(it.effectiveMs)}</td>
                  <td>{holder ? <span className="flag">V prehrávači {holder}</span> : notes.length ? <span style={{ display: 'inline-flex', gap: 6 }}>{notes}</span> : null}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="btn small" disabled={it.status === 'playing' || it.status === 'loaded' || it.status === 'played'} onClick={(e) => { e.stopPropagation(); loadToFree(it.id); }}>Načítať</button>
                    {' '}
                    <button className="btn small" disabled={it.status === 'playing'} onClick={(e) => { e.stopPropagation(); void client.run('playlist.remove', { itemId: it.id }); }}>Odstrániť</button>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr><td colSpan={6} className="muted" style={{ padding: '2rem 1rem' }}>Playlist je prázdny. Nájdi skladby v paneli Hľadať vpravo a pretiahni ich sem, alebo ich zaraď tlačidlom.</td></tr>
            )}
            <tr onDragOver={(e) => { e.preventDefault(); setDropBefore('end'); }} onDrop={(e) => { e.stopPropagation(); onDrop(e, 'end'); }}>
              <td colSpan={6} style={{ height: '3rem', boxShadow: dropBefore === 'end' ? 'inset 0 3px 0 var(--focus)' : undefined }} />
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
