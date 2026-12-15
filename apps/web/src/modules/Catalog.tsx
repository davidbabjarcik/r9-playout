import { useCallback, useEffect, useState } from 'react';
import { roleIn, type Asset, type Category, type Cd } from '@r9/protocol';
import { client } from '../net/client';
import { refreshCatalog } from '../net/catalog';
import { toast, useStore } from '../net/store';
import { formatMs } from '../ui/format';

function CdSection() {
  const cds = useStore((s) => s.cds);
  const role = useStore((s) => s.user?.role);
  const canEdit = roleIn(role, 'library');
  const canDelete = role === 'admin' || role === 'music_director';
  const [sel, setSel] = useState<Cd | null>(null);
  const [tracks, setTracks] = useState<Asset[]>([]);
  const [f, setF] = useState({ title: '', barcode: '', shelfCode: '', note: '' });
  const [q, setQ] = useState('');

  const loadTracks = useCallback(async (id: number) => {
    const r = await client.run('cd.tracks', { cdId: id });
    if (r) setTracks(r.rows);
  }, []);
  useEffect(() => { if (sel) void loadTracks(sel.id); else setTracks([]); }, [sel, loadTracks]);
  useEffect(() => { setSel((s) => (s ? cds.find((c) => c.id === s.id) ?? null : null)); }, [cds]);

  const shown = cds.filter((c) => !q.trim() || `${c.title} ${c.barcode} ${c.shelfCode}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <section className="panel">
      <h2>Katalóg CD</h2>
      <p className="muted">Na ktorom fyzickom CD je ktorá skladba. Skladbu priradíš k CD v jej editore v Knižnici.</p>
      <div className="two-col">
        <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
          <input type="search" placeholder="Hľadaj podľa názvu, kódu alebo políčka" value={q} onChange={(e) => setQ(e.target.value)} />
          <table className="tbl">
            <thead><tr><th>CD</th><th>Polica</th><th>Čiarový kód</th><th className="num">Skladieb</th></tr></thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id} className="row" data-sel={sel?.id === c.id} onClick={() => { setSel(c); setF({ title: c.title, barcode: c.barcode, shelfCode: c.shelfCode, note: c.note }); }}>
                  <td><b>{c.title}</b></td><td className="mono">{c.shelfCode}</td><td className="mono">{c.barcode}</td><td className="num mono">{c.tracks}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={4} className="muted">Žiadne CD.</td></tr>}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
          <h3>{sel ? 'Úprava CD' : 'Nové CD'}</h3>
          <div className="row-form">
            <label>Názov<input type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} disabled={!canEdit} /></label>
            <label>Polica<input type="text" value={f.shelfCode} onChange={(e) => setF({ ...f, shelfCode: e.target.value })} maxLength={40} disabled={!canEdit} /></label>
            <label>Čiarový kód<input type="text" value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} maxLength={40} disabled={!canEdit} /></label>
          </div>
          <label className="grid-label">Poznámka<input type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={500} disabled={!canEdit} /></label>
          {canEdit && (
            <div className="inline">
              <button className="btn primary" disabled={!f.title.trim()} onClick={async () => {
                const r = await client.run('cd.save', { id: sel?.id, ...f });
                if (r) { toast('CD uložené', 'info'); await refreshCatalog(); if (!sel) setF({ title: '', barcode: '', shelfCode: '', note: '' }); }
              }}>{sel ? 'Uložiť zmeny' : 'Pridať CD'}</button>
              {sel && <button className="btn" onClick={() => { setSel(null); setF({ title: '', barcode: '', shelfCode: '', note: '' }); }}>Nové CD</button>}
              {sel && canDelete && <button className="btn stop" onClick={async () => {
                if (confirm(`Zmazať CD „${sel.title}“ z katalógu? Skladby ostanú v knižnici bez priradenia k CD.`)) {
                  if (await client.run('cd.delete', { id: sel.id })) { setSel(null); await refreshCatalog(); }
                }
              }}>Zmazať CD</button>}
            </div>
          )}
          {sel && (
            <>
              <h3>Skladby na tomto CD</h3>
              <table className="tbl">
                <thead><tr><th className="num">Stopa</th><th>Interpret</th><th>Názov</th><th className="num">Dĺžka</th></tr></thead>
                <tbody>
                  {tracks.map((t) => <tr key={t.id}><td className="num mono">{t.cdTrack ?? ''}</td><td>{t.artist}</td><td><b>{t.title}</b></td><td className="num mono">{formatMs(t.durationMs)}</td></tr>)}
                  {tracks.length === 0 && <tr><td colSpan={4} className="muted">Zatiaľ žiadne skladby.</td></tr>}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function CategorySection() {
  const categories = useStore((s) => s.categories);
  const role = useStore((s) => s.user?.role);
  const canEdit = roleIn(role, 'library');
  const canDelete = role === 'admin' || role === 'music_director';
  const [name, setName] = useState('');
  const [color, setColor] = useState('#3a6ea5');
  const [kind, setKind] = useState<'music' | 'graphics'>('music');

  const save = async (c: Partial<Category> & { name: string; color: string }) => {
    const r = await client.run('category.save', { id: c.id, name: c.name, color: c.color, kind: c.kind });
    if (r) await refreshCatalog();
    return !!r;
  };

  return (
    <section className="panel">
      <h2>Kategórie</h2>
      <table className="tbl">
        <thead><tr><th>Názov</th><th>Druh</th><th>Farba</th><th /></tr></thead>
        <tbody>
          {categories.map((c) => (
            <tr key={c.id}>
              <td><b>{c.name}</b></td>
              <td>{c.kind === 'music' ? 'Hudobná' : 'Grafická'}</td>
              <td><span className="swatch" style={{ background: c.color }} aria-label={c.color} /> <span className="mono muted">{c.color}</span></td>
              <td><div className="actions">
                {canDelete && <button className="btn small" onClick={async () => { if (confirm(`Zmazať kategóriu „${c.name}“?`) && await client.run('category.delete', { id: c.id })) await refreshCatalog(); }}>Zmazať</button>}
              </div></td>
            </tr>
          ))}
          {categories.length === 0 && <tr><td colSpan={4} className="muted">Zatiaľ nie sú žiadne kategórie.</td></tr>}
        </tbody>
      </table>
      {canEdit && (
        <form className="row-form" onSubmit={async (e) => { e.preventDefault(); if (await save({ name, color, kind })) setName(''); }}>
          <label>Názov<input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
          <label>Druh<select value={kind} onChange={(e) => setKind(e.target.value as 'music' | 'graphics')}><option value="music">Hudobná</option><option value="graphics">Grafická</option></select></label>
          <label>Farba<input type="color" value={color} onChange={(e) => setColor(e.target.value)} /></label>
          <button className="btn" type="submit" disabled={!name.trim()}>Pridať kategóriu</button>
        </form>
      )}
    </section>
  );
}

export function CatalogView() {
  useEffect(() => { void refreshCatalog(); }, []);
  return (
    <div className="page wide">
      <CdSection />
      <CategorySection />
    </div>
  );
}
