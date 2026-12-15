import { useEffect, useState } from 'react';
import { FILTER_CMPS, type FilterCmp, type FilterField, type FilterNode, type SavedFilter } from '@r9/protocol';
import { client } from '../net/client';
import { toast } from '../net/store';

export const FIELD_LABELS: Record<FilterField, string> = {
  kind: 'Typ (song, jingle, ad, promo, news, voice)', title: 'Názov', artist: 'Interpret', album: 'Album', year: 'Rok', genre: 'Žáner', isrc: 'ISRC',
  composer: 'Skladateľ', publisher: 'Vydavateľ', bitrateKbps: 'Bitrate (kbps)', loudnessLufs: 'Hlasitosť (LUFS)', durationS: 'Dĺžka (s)',
  advertiser: 'Zadávateľ', adAuthor: 'Autor reklamy', tempoBpm: 'Tempo (BPM)', energy: 'Energia (1 až 5)', vocal: 'Vokál (male, female, group, none)', era: 'Obdobie (rok)', mood: 'Nálada', cdId: 'CD (číslo)', cdTrack: 'Stopa na CD', categoryId: 'Kategória (číslo)', lyrics: 'Text',
  lastEditor: 'Naposledy menil', introEditor: 'Intro naposledy menil', outroEditor: 'Outro naposledy menil',
};
const CMP_LABELS: Record<FilterCmp, string> = {
  eq: 'je', ne: 'nie je', lt: 'menej ako', lte: 'najviac', gt: 'viac ako', gte: 'aspoň', contains: 'obsahuje', empty: 'je prázdne', notEmpty: 'nie je prázdne',
};

export const PRESETS: { name: string; query: FilterNode }[] = [
  { name: 'Bitrate pod 128 kbps', query: { field: 'bitrateKbps', cmp: 'lt', value: 128 } },
  { name: 'Reklamy bez autora', query: { op: 'and', items: [{ field: 'kind', cmp: 'eq', value: 'ad' }, { field: 'adAuthor', cmp: 'empty' }] } },
  { name: 'Reklamy bez zadávateľa', query: { op: 'and', items: [{ field: 'kind', cmp: 'eq', value: 'ad' }, { field: 'advertiser', cmp: 'empty' }] } },
  { name: 'Skladby na CD', query: { field: 'cdId', cmp: 'notEmpty' } },
  { name: 'Pesničky bez CD', query: { op: 'and', items: [{ field: 'kind', cmp: 'eq', value: 'song' }, { field: 'cdId', cmp: 'empty' }] } },
  { name: 'Bez roku vydania', query: { op: 'and', items: [{ field: 'kind', cmp: 'eq', value: 'song' }, { field: 'year', cmp: 'empty' }] } },
];

interface Row { field: FilterField; cmp: FilterCmp; value: string }
const NEEDS_VALUE = (c: FilterCmp) => c !== 'empty' && c !== 'notEmpty';
const NUMERIC: FilterField[] = ['year', 'bitrateKbps', 'loudnessLufs', 'durationS', 'cdId', 'cdTrack', 'categoryId'];

function toNode(op: 'and' | 'or', rows: Row[]): FilterNode | undefined {
  const items = rows
    .filter((r) => !NEEDS_VALUE(r.cmp) || r.value.trim() !== '')
    .map((r): FilterNode => ({
      field: r.field, cmp: r.cmp,
      ...(NEEDS_VALUE(r.cmp) ? { value: NUMERIC.includes(r.field) || ['lt', 'lte', 'gt', 'gte'].includes(r.cmp) ? Number(r.value) : r.value.trim() } : {}),
    }));
  return items.length ? { op, items } : undefined;
}

function fromNode(n: FilterNode): { op: 'and' | 'or'; rows: Row[] } | null {
  const flat = 'op' in n ? n : { op: 'and' as const, items: [n] };
  const rows: Row[] = [];
  for (const i of flat.items) {
    if ('op' in i) return null; // vnorené skupiny sa v jednoduchom editore nezobrazia
    rows.push({ field: i.field, cmp: i.cmp, value: i.value === undefined ? '' : String(i.value) });
  }
  return { op: flat.op, rows };
}

interface Props { onChange: (f: FilterNode | undefined) => void }

export function LibraryFilters({ onChange }: Props) {
  const [saved, setSaved] = useState<SavedFilter[]>([]);
  const [choice, setChoice] = useState('');
  const [open, setOpen] = useState(false);
  const [op, setOp] = useState<'and' | 'or'>('and');
  const [rows, setRows] = useState<Row[]>([{ field: 'artist', cmp: 'contains', value: '' }]);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);

  const load = () => void client.cmd('filter.list').then((r) => setSaved(r.filters)).catch(() => {});
  useEffect(load, []);

  const apply = (n: FilterNode | undefined) => onChange(n);
  const selectedSaved = choice.startsWith('s:') ? saved.find((f) => `s:${f.id}` === choice) : undefined;

  const choose = (v: string) => {
    setChoice(v);
    if (v === '') { apply(undefined); return; }
    const q = v.startsWith('p:') ? PRESETS[Number(v.slice(2))]?.query : saved.find((f) => `s:${f.id}` === v)?.query;
    if (!q) return;
    apply(q);
    const parsed = fromNode(q);
    if (parsed) { setOp(parsed.op); setRows(parsed.rows); }
  };

  const current = toNode(op, rows);
  const run = () => { setChoice(''); apply(current); };

  const save = async () => {
    if (!current || !name.trim()) return;
    const r = await client.run('filter.save', { id: selectedSaved?.mine && selectedSaved.name === name.trim() ? selectedSaved.id : undefined, name: name.trim(), shared, query: current });
    if (r) { toast('Filter uložený', 'info'); setName(''); load(); setChoice(`s:${r.filter.id}`); }
  };

  const update = (i: number, p: Partial<Row>) => setRows((x) => x.map((r, j) => (j === i ? { ...r, ...p } : r)));

  return (
    <div className="filters-box">
      <div className="toolbar">
        <label className="inline">Filter
          <select value={choice} onChange={(e) => choose(e.target.value)}>
            <option value="">Bez filtra</option>
            <optgroup label="Hotové">
              {PRESETS.map((p, i) => <option key={p.name} value={`p:${i}`}>{p.name}</option>)}
            </optgroup>
            {saved.length > 0 && (
              <optgroup label="Uložené">
                {saved.map((f) => <option key={f.id} value={`s:${f.id}`}>{f.name}{f.shared && !f.mine ? ' (zdieľaný)' : ''}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <button className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'Skryť úpravu filtra' : 'Upraviť filter'}</button>
        {selectedSaved && (selectedSaved.mine) && (
          <button className="btn small" onClick={async () => { if (await client.run('filter.delete', { id: selectedSaved.id })) { choose(''); load(); } }}>Zmazať filter</button>
        )}
      </div>
      {open && (
        <div className="filter-editor">
          <div className="inline">
            Vyhovuje
            <select value={op} onChange={(e) => setOp(e.target.value as 'and' | 'or')} aria-label="Spojenie podmienok">
              <option value="and">všetkým podmienkam</option>
              <option value="or">aspoň jednej podmienke</option>
            </select>
          </div>
          {rows.map((r, i) => (
            <div key={i} className="inline filter-row">
              <select value={r.field} onChange={(e) => update(i, { field: e.target.value as FilterField })} aria-label="Pole">
                {(Object.keys(FIELD_LABELS) as FilterField[]).map((f) => <option key={f} value={f}>{FIELD_LABELS[f]}</option>)}
              </select>
              <select value={r.cmp} onChange={(e) => update(i, { cmp: e.target.value as FilterCmp })} aria-label="Porovnanie">
                {FILTER_CMPS.map((c) => <option key={c} value={c}>{CMP_LABELS[c]}</option>)}
              </select>
              {NEEDS_VALUE(r.cmp) && <input type="text" value={r.value} onChange={(e) => update(i, { value: e.target.value })} aria-label="Hodnota" />}
              <button className="btn small" disabled={rows.length === 1} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Odobrať</button>
            </div>
          ))}
          <div className="inline">
            <button className="btn small" onClick={() => setRows((x) => [...x, { field: 'artist', cmp: 'contains', value: '' }])}>Pridať podmienku</button>
            <button className="btn small primary" onClick={run}>Použiť</button>
          </div>
          <div className="inline">
            <input type="text" placeholder="Názov filtra" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            <label className="inline"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Zdieľať s ostatnými</label>
            <button className="btn small" disabled={!current || !name.trim()} onClick={() => void save()}>Uložiť filter</button>
          </div>
        </div>
      )}
    </div>
  );
}
