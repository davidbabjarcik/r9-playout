import { useState } from 'react';
import { client } from '../net/client';
import { useStore } from '../net/store';
import { KIND_SHORT, clockTime, formatMs } from '../ui/format';

const dateInput = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inline = { display: 'flex', gap: 8, alignItems: 'center' } as const;

export function AsRunView() {
  const rows = useStore((s) => s.asrun);
  const [from, setFrom] = useState(dateInput(new Date()));
  const [to, setTo] = useState(dateInput(new Date()));
  const fromMs = new Date(from + 'T00:00:00').getTime();
  const toMs = new Date(to + 'T00:00:00').getTime() + 86_400_000;
  const href = `/export/asrun.csv?from=${fromMs}&to=${toMs}&token=${client.token ?? ''}`;
  return (
    <section className="pane" style={{ height: '100%' }}>
      <div className="toolbar">
        <h2>As-run log</h2>
        <label style={inline}>Od<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label style={inline}>Do<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <a className="btn" href={href} download style={{ display: 'grid', placeItems: 'center', textDecoration: 'none' }}>Stiahnuť CSV</a>
      </div>
      <div className="pane-body">
        <table className="table">
          <thead><tr><th>Začiatok</th><th>Koniec</th><th>Typ</th><th>Interpret a názov</th><th>Prehrávač</th><th className="num">Odohrané</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="row" style={{ cursor: 'default' }}>
                <td className="mono">{clockTime(r.startedAt)}</td>
                <td className="mono">{r.endedAt ? clockTime(r.endedAt) : 'hrá'}</td>
                <td>{KIND_SHORT[r.kind]}</td>
                <td className="cell-title"><b>{r.title}</b>{r.artist ? <span className="muted">, {r.artist}</span> : null}</td>
                <td>{r.player === 'J' ? 'Jingle panel' : r.player}</td>
                <td className="num mono">{r.playedMs != null ? formatMs(r.playedMs) : ''}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="muted" style={{ padding: '2rem 1rem' }}>Zatiaľ nič nebolo odvysielané.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
