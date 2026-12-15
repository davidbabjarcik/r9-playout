import { useCallback, useEffect, useState } from 'react';
import type { HistoryRow } from '@r9/protocol';
import { client } from '../net/client';
import { clockTime } from '../ui/format';

const ENTITY: Record<string, string> = {
  asset: 'Skladba', user: 'Používateľ', profile: 'Rozloženie', playlist: 'Playlist', item: 'Položka playlistu', playlist_item: 'Položka playlistu', jingle_button: 'Tlačidlo jingle', jingle_page: 'Strana jingle', settings: 'Nastavenia', jingle: 'Jingle', onair: 'Vysielanie',
};
const ACTION: Record<string, string> = { create: 'vytvorené', update: 'zmenené', delete: 'zmazané', setPin: 'zmena PIN-u', import: 'import', insert: 'vložené', remove: 'odstránené', move: 'presunuté' };

const pad = (n: number) => String(n).padStart(2, '0');
const dayText = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}. ${pad(d.getMonth() + 1)}. ${d.getFullYear()}`; };
const short = (v: string | null) => (v === null ? '' : v.length > 80 ? v.slice(0, 80) + '…' : v);

export function HistoryView() {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [entities, setEntities] = useState<string[]>([]);
  const [entity, setEntity] = useState('');
  const [user, setUser] = useState('');
  const [field, setField] = useState('');
  const [since, setSince] = useState('');

  const load = useCallback(async () => {
    const r = await client.run('history.query', {
      entity: entity || undefined,
      user: user.trim() || undefined,
      field: field.trim() || undefined,
      since: since ? new Date(since + 'T00:00:00').getTime() : undefined,
      limit: 300,
    });
    if (r) { setRows(r.rows); setEntities(r.entities); }
  }, [entity, user, field, since]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="page wide">
      <div className="filters">
        <label>Čo<select value={entity} onChange={(e) => setEntity(e.target.value)}>
          <option value="">Všetko</option>
          {entities.map((e) => <option key={e} value={e}>{ENTITY[e] ?? e}</option>)}
        </select></label>
        <label>Kto<input type="text" value={user} onChange={(e) => setUser(e.target.value)} placeholder="Meno používateľa" /></label>
        <label>Pole<input type="text" value={field} onChange={(e) => setField(e.target.value)} placeholder="napr. intro_end_ms" /></label>
        <label>Od dňa<input type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
        <button className="btn" onClick={() => void load()}>Obnoviť</button>
      </div>
      <table className="tbl">
        <thead><tr><th>Kedy</th><th>Kto</th><th>Čo</th><th>Akcia</th><th>Pole</th><th>Pôvodná hodnota</th><th>Nová hodnota</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="mono">{dayText(r.ts)} {clockTime(r.ts)}</td>
              <td>{r.user ?? 'systém'}</td>
              <td>{ENTITY[r.entity] ?? r.entity}{r.entity_id != null ? ` #${r.entity_id}` : ''}</td>
              <td>{ACTION[r.action] ?? r.action}</td>
              <td className="mono">{r.field ?? ''}</td>
              <td className="old">{short(r.old_value)}</td>
              <td>{short(r.new_value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="muted">Žiadne zmeny podľa filtra.</p>}
    </div>
  );
}
