import { useCallback, useState } from 'react';
import { PLAYER_IDS, type PlayerState } from '@r9/protocol';
import { positionAt } from '@r9/core';
import { client } from '../net/client';
import { engineNow, useStore } from '../net/store';
import { useNow } from '../ui/hooks';
import { formatMs } from '../ui/format';
import { Wave } from '../ui/Wave';

const STATE_WORD: Record<PlayerState['phase'], string> = {
  empty: 'Prázdny', loading: 'Načítavam', ready: 'Pripravený', playing: 'Hrá', ending: 'Končí', error: 'Chyba',
};

function PlayerView({ p }: { p: PlayerState }) {
  const now = useNow(100);
  const [drop, setDrop] = useState(false);
  const playing = p.phase === 'playing' && p.anchorAt != null;
  const pos = playing ? positionAt(p.anchorPosMs, p.anchorAt as number, now, p.durationMs) : 0;
  const remain = playing ? p.durationMs - pos : p.durationMs;
  const ending = playing && remain <= 10_000;
  const introLeft = playing && p.introEndMs != null ? p.introEndMs - pos : null;
  const outroIn = playing && p.outroStartMs != null ? p.outroStartMs - pos : null;
  const cue = useStore((s) => s.items.find((x) => x.id === p.itemId));
  const getPos = useCallback(() => {
    if (p.phase !== 'playing' || p.anchorAt == null) return null;
    return p.cueInMs + positionAt(p.anchorPosMs, p.anchorAt, engineNow(), p.durationMs);
  }, [p.phase, p.anchorAt, p.anchorPosMs, p.durationMs, p.cueInMs]);

  const stateText = p.phase === 'playing' ? (ending ? `Končí o ${formatMs(Math.ceil(remain / 1000) * 1000)}` : 'Hrá') : p.phase === 'error' ? `Chyba: ${p.error ?? ''}` : STATE_WORD[p.phase];

  return (
    <section
      className="player"
      data-phase={p.phase}
      data-ending={ending}
      data-drop={drop}
      aria-label={`Prehrávač ${p.id}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-r9-item')) { e.preventDefault(); setDrop(true); } }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        setDrop(false);
        const id = Number(e.dataTransfer.getData('application/x-r9-item'));
        if (id) { e.preventDefault(); void client.run('player.load', { player: p.id, itemId: id }); }
      }}
    >
      <div className="player-top">
        <span className="player-id">{p.id}</span>
        <span className="player-state">{stateText}</span>
      </div>
      <div className="player-title">
        <div className="t">{p.title || (p.phase === 'empty' ? 'Pretiahni sem položku z playlistu' : '')}</div>
        <div className="a">{p.artist}</div>
      </div>
      <div className="remain" aria-live="off">{playing || p.phase === 'ready' ? formatMs(Math.max(0, Math.ceil(remain / 1000) * 1000)) : '-:--'}</div>
      <div className="sub-times">
        {introLeft != null && introLeft > 0 && <span>Intro {formatMs(Math.ceil(introLeft / 1000) * 1000)}</span>}
        {introLeft != null && introLeft <= 0 && outroIn != null && outroIn > 0 && <span>Outro o {formatMs(Math.ceil(outroIn / 1000) * 1000)}</span>}
        {outroIn != null && outroIn <= 0 && <span>Outro</span>}
        {p.phase === 'ready' && p.introEndMs != null && <span>Intro {formatMs(p.introEndMs)}</span>}
        {cue?.pauseAfter && <span className="warn-text">Pauza po položke</span>}
      </div>
      <Wave className="wave" assetId={p.assetId} durationMs={Math.max(1, p.fileDurationMs)} getPos={getPos} />
      <div className="player-actions">
        {p.phase === 'playing'
          ? <button className="btn stop" onClick={() => client.run('player.stop', { player: p.id })}>Stop</button>
          : <button className="btn go" disabled={p.phase !== 'ready'} onClick={() => client.run('player.start', { player: p.id })}>Štart</button>}
        <button className="btn" disabled={p.phase === 'playing' || p.phase === 'empty'} onClick={() => client.run('player.eject', { player: p.id })}>Vybrať</button>
        {p.phase === 'empty' && <button className="btn" onClick={() => client.run('player.cueNext', { player: p.id })}>Načítať ďalšiu</button>}
      </div>
    </section>
  );
}

export function Players() {
  const players = useStore((s) => s.players);
  return (
    <div className="players">
      {PLAYER_IDS.map((id) => <PlayerView key={id} p={players[id]} />)}
    </div>
  );
}
