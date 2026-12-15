import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BROADCAST_LABELS, BROADCAST_STATUSES, DAY_NAMES, ELEMENT_KINDS, ELEMENT_LABELS, roleIn,
  type Asset, type Broadcast, type BroadcastStatus, type Contest, type ElementKind, type FormatClock, type ImportReport, type Semester, type Show,
  type ShowElement, type SmtpInfo, type StructureSlot, type UserName,
} from '@r9/protocol';
import { client } from '../net/client';
import { toast, useStore } from '../net/store';
import { formatMs } from '../ui/format';

const two = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => `${two(Math.floor(min / 60) % 24)}:${two(min % 60)}`;
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); };
const dateInput = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const dayOf = (iso: string) => ((new Date(iso + 'T12:00:00').getDay() + 6) % 7) + 1;
const skDate = (iso: string) => { const [y, m, d] = iso.split('-'); return `${Number(d)}. ${Number(m)}. ${y}`; };

function useCanProgram() {
  return roleIn(useStore((s) => s.user?.role), 'program');
}

/** Vyhľadanie zvukovej položky (zvučka, jingel, nahrávka) s ukážkou vybranej. */
function AssetPick({ value, onChange, disabled, label }: { value: number | null; onChange: (id: number | null) => void; disabled?: boolean; label: string }) {
  const [cur, setCur] = useState<Asset | null>(null);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Asset[]>([]);
  useEffect(() => {
    if (value == null) { setCur(null); return; }
    void client.cmd('asset.get', { assetId: value }).then((r) => setCur(r.asset)).catch(() => setCur(null));
  }, [value]);
  useEffect(() => {
    if (!q.trim()) { setRows([]); return; }
    const t = setTimeout(() => { void client.cmd('asset.list', { q, limit: 6 }).then((r) => setRows(r.rows)).catch(() => {}); }, 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="asset-pick">
      <span className="muted">{label}</span>
      <div className="inline">
        <b>{cur ? `${cur.title}${cur.artist ? `, ${cur.artist}` : ''}` : value != null ? 'Načítavam' : 'Nezvolené'}</b>
        {cur && <span className="mono muted">{formatMs(cur.durationMs)}</span>}
        {value != null && !disabled && <button className="btn small" onClick={() => onChange(null)}>Odobrať</button>}
      </div>
      {!disabled && <input type="search" placeholder="Vyhľadaj v knižnici" value={q} onChange={(e) => setQ(e.target.value)} />}
      {rows.map((a) => (
        <div key={a.id} className="result" style={{ cursor: 'default' }}>
          <span>{a.title}<span className="muted">, {a.artist}</span></span>
          <button className="btn small" onClick={() => { onChange(a.id); setQ(''); setRows([]); }}>Vybrať</button>
        </div>
      ))}
    </div>
  );
}

interface Data {
  semesters: Semester[]; shows: Show[]; users: UserName[]; clocks: FormatClock[];
}

function useData() {
  const [d, setD] = useState<Data>({ semesters: [], shows: [], users: [], clocks: [] });
  const reload = useCallback(async () => {
    const [s, sh, u, c] = await Promise.all([client.cmd('semester.list'), client.cmd('show.list'), client.cmd('user.names'), client.cmd('clock.list')]).catch(() => [null, null, null, null] as const);
    if (s && sh && u && c) setD({ semesters: s.semesters, shows: sh.shows, users: u.users, clocks: c.clocks });
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { ...d, reload };
}

function useSemesterData(semesterId: number | null) {
  const [slots, setSlots] = useState<StructureSlot[]>([]);
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const reload = useCallback(async () => {
    if (semesterId == null) { setSlots([]); setBroadcasts([]); return; }
    const [s, b] = await Promise.all([client.cmd('structure.get', { semesterId }), client.cmd('broadcast.list', { semesterId })]).catch(() => [null, null] as const);
    if (s && b) { setSlots(s.slots); setBroadcasts(b.broadcasts); }
  }, [semesterId]);
  useEffect(() => { void reload(); }, [reload]);
  return { slots, broadcasts, reload, setSlots, setBroadcasts };
}

const nameOf = (users: UserName[], id: number | null) => users.find((u) => u.id === id)?.name ?? '';

/** Kto v termíne naozaj vysiela: záskok nahrádza pôvodných moderátorov. */
function whoText(b: Broadcast, slot: StructureSlot | undefined, users: UserName[]): string {
  if (!slot) return '';
  if (b.status === 'cancelled') return 'Zrušené';
  const base = slot.automat ? `Automat (${nameOf(users, slot.responsibleId)})` : slot.hostIds.map((h) => nameOf(users, h)).join(', ');
  if (b.status === 'substitute') return `Záskok: ${nameOf(users, b.substituteUserId) || 'bez mena'} namiesto ${base || 'nikoho'}`;
  if (b.status === 'recorded') return `Záznam${base ? `, pôvodne ${base}` : ''}`;
  return base || 'Bez moderátora';
}

/* ------------------------------------------------------------- Prehľady */

function OverviewView({ sem, slots, broadcasts, shows, users }: { sem: Semester; slots: StructureSlot[]; broadcasts: Broadcast[]; shows: Show[]; users: UserName[] }) {
  const today = dateInput(new Date());
  const weeks = useMemo(() => Array.from({ length: sem.weekTo - sem.weekFrom + 1 }, (_, i) => sem.weekFrom + i), [sem]);
  const current = broadcasts.find((b) => b.date >= today)?.week ?? weeks[0] ?? 1;
  const [week, setWeek] = useState(current);
  const [host, setHost] = useState('');
  useEffect(() => setWeek(current), [current]);
  const showName = (id: number | null) => shows.find((s) => s.id === id)?.name ?? '';
  const slotMap = new Map(slots.map((s) => [s.id, s]));
  const times = [...new Map(slots.map((s) => [`${s.startMin}-${s.endMin}`, s])).values()].sort((a, b) => a.startMin - b.startMin);
  const inWeek = broadcasts.filter((b) => b.week === week);
  const todays = broadcasts.filter((b) => b.date === today);
  const hostRows = host === '' ? [] : broadcasts.filter((b) => {
    const s = slotMap.get(b.slotId);
    if (!s || b.date < today) return false;
    return b.status === 'substitute' ? b.substituteUserId === Number(host) : s.hostIds.includes(Number(host)) || s.responsibleId === Number(host);
  });
  const noHost = slots.filter((s) => !s.automat && s.hostIds.length === 0);
  const needSub = broadcasts.filter((b) => b.date >= today && b.status === 'substitute' && b.substituteUserId == null);

  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <section className="panel">
        <h2>Čo vysiela dnes</h2>
        {todays.length === 0 && <p className="muted">Dnes ({skDate(today)}) nie je naplánované žiadne vysielanie.</p>}
        <table className="tbl"><tbody>
          {todays.map((b) => { const s = slotMap.get(b.slotId); return (
            <tr key={b.id}><td className="mono">{s ? `${hhmm(s.startMin)} až ${hhmm(s.endMin)}` : ''}</td><td><b>{s?.automat ? 'Automat' : showName(s?.showId ?? null)}</b></td><td className={b.status === 'cancelled' ? 'err-text' : ''}>{whoText(b, s, users)}</td></tr>
          ); })}
        </tbody></table>
      </section>

      <section className="panel">
        <div className="inline">
          <h2>Týždeň</h2>
          <label>Týždeň semestra
            <select value={week} onChange={(e) => setWeek(Number(e.target.value))}>{weeks.map((w) => <option key={w} value={w}>{w}</option>)}</select>
          </label>
        </div>
        {slots.length === 0 && <p className="muted">Štruktúra semestra je zatiaľ prázdna.</p>}
        {slots.length > 0 && (
          <table className="tbl week-grid">
            <thead><tr><th>Čas</th>{DAY_NAMES.map((d) => <th key={d}>{d}</th>)}</tr></thead>
            <tbody>
              {times.map((t) => (
                <tr key={`${t.startMin}-${t.endMin}`}>
                  <td className="mono">{hhmm(t.startMin)} až {hhmm(t.endMin)}</td>
                  {DAY_NAMES.map((_, di) => {
                    const slot = slots.find((s) => s.day === di + 1 && s.startMin === t.startMin && s.endMin === t.endMin);
                    if (!slot) return <td key={di} />;
                    const b = inWeek.find((x) => x.slotId === slot.id);
                    return (
                      <td key={di} className={b?.status === 'cancelled' ? 'err-text' : ''}>
                        <b>{slot.automat ? 'Automat' : showName(slot.showId)}</b>
                        <div className="muted">{b ? <>{skDate(b.date).slice(0, -5)} {whoText(b, slot, users)}</> : whoText({ status: 'normal' } as Broadcast, slot, users)}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="two-col">
        <section className="panel">
          <h3>Rozpis moderátora</h3>
          <label>Moderátor
            <select value={host} onChange={(e) => setHost(e.target.value)}>
              <option value="">Vyber moderátora</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          {host !== '' && hostRows.length === 0 && <p className="muted">Od dnes nemá žiadne vysielanie.</p>}
          <table className="tbl"><tbody>
            {hostRows.slice(0, 40).map((b) => { const s = slotMap.get(b.slotId); return (
              <tr key={b.id}><td className="mono">{skDate(b.date)}</td><td className="mono">{s ? hhmm(s.startMin) : ''}</td><td><b>{showName(s?.showId ?? null) || 'Automat'}</b></td><td className="muted">{BROADCAST_LABELS[b.status]}</td></tr>
            ); })}
          </tbody></table>
        </section>
        <section className="panel">
          <h3>Voľné miesta</h3>
          {noHost.length === 0 && needSub.length === 0 && <p className="muted">Každý slot má moderátora a každý záskok má meno.</p>}
          {noHost.map((s) => <div key={s.id}>Bez moderátora: <b>{showName(s.showId)}</b>, {DAY_NAMES[s.day - 1]} {hhmm(s.startMin)}</div>)}
          {needSub.map((b) => { const s = slotMap.get(b.slotId); return <div key={b.id} className="err-text">Záskok bez mena: {skDate(b.date)} {s ? hhmm(s.startMin) : ''} {showName(s?.showId ?? null)}</div>; })}
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- Štruktúra */

function StructureView({ sem, slots, shows, users, reload }: { sem: Semester; slots: StructureSlot[]; shows: Show[]; users: UserName[]; reload: () => void }) {
  const can = useCanProgram();
  const blank = { id: undefined as number | undefined, day: 1, start: '11:00', end: '12:00', showId: '', automat: false, responsibleId: '', hostIds: [] as number[] };
  const [f, setF] = useState(blank);
  const edit = (s: StructureSlot) => setF({ id: s.id, day: s.day, start: hhmm(s.startMin), end: hhmm(s.endMin), showId: s.showId == null ? '' : String(s.showId), automat: s.automat, responsibleId: s.responsibleId == null ? '' : String(s.responsibleId), hostIds: s.hostIds });
  const showName = (id: number | null) => shows.find((s) => s.id === id)?.name ?? '';
  const save = async () => {
    let end = toMin(f.end);
    if (end <= toMin(f.start)) end += 1440; // slot cez polnoc
    const r = await client.run('structure.save', {
      id: f.id, semesterId: sem.id, day: f.day, startMin: toMin(f.start), endMin: end, showId: f.automat || f.showId === '' ? null : Number(f.showId),
      automat: f.automat, responsibleId: f.automat && f.responsibleId !== '' ? Number(f.responsibleId) : null, hostIds: f.automat ? [] : f.hostIds,
    });
    if (r) { toast('Slot uložený', 'info'); setF(blank); reload(); }
  };
  return (
    <div className="two-col plan-cols">
      <section className="panel">
        <h2>Vysielacia štruktúra</h2>
        <p className="muted">Týždenná mriežka: deň, čas, relácia a moderátori. Slot môže byť aj Automat so zodpovednou osobou.</p>
        <table className="tbl">
          <thead><tr><th>Deň</th><th>Čas</th><th>Relácia</th><th>Moderátori</th></tr></thead>
          <tbody>
            {slots.map((s) => (
              <tr key={s.id} className="row" data-sel={f.id === s.id} onClick={() => edit(s)}>
                <td>{DAY_NAMES[s.day - 1]}</td><td className="mono">{hhmm(s.startMin)} až {hhmm(s.endMin)}</td>
                <td><b>{s.automat ? 'Automat' : showName(s.showId)}</b></td>
                <td>{s.automat ? nameOf(users, s.responsibleId) : s.hostIds.map((h) => nameOf(users, h)).join(', ')}</td>
              </tr>
            ))}
            {slots.length === 0 && <tr><td colSpan={4} className="muted">Zatiaľ žiadne sloty. Pridaj ich vpravo alebo ich importuj z tabuľky.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <h2>{f.id ? 'Úprava slotu' : 'Nový slot'}</h2>
        <div className="inline">
          <label>Deň<select value={f.day} disabled={!can} onChange={(e) => setF({ ...f, day: Number(e.target.value) })}>{DAY_NAMES.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>
          <label>Od<input type="time" value={f.start} disabled={!can} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
          <label>Do<input type="time" value={f.end} disabled={!can} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
        </div>
        <label className="inline"><input type="checkbox" checked={f.automat} disabled={!can} onChange={(e) => setF({ ...f, automat: e.target.checked })} /> Automat (bez moderátora)</label>
        {!f.automat && (
          <>
            <label>Relácia<select value={f.showId} disabled={!can} onChange={(e) => setF({ ...f, showId: e.target.value })}><option value="">Vyber reláciu</option>{shows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <fieldset className="checks"><legend>Moderátori</legend>
              {users.map((u) => (
                <label key={u.id} className="inline"><input type="checkbox" checked={f.hostIds.includes(u.id)} disabled={!can}
                  onChange={(e) => setF({ ...f, hostIds: e.target.checked ? [...f.hostIds, u.id] : f.hostIds.filter((x) => x !== u.id) })} />{u.name}</label>
              ))}
            </fieldset>
          </>
        )}
        {f.automat && <label>Zodpovedná osoba<select value={f.responsibleId} disabled={!can} onChange={(e) => setF({ ...f, responsibleId: e.target.value })}><option value="">Vyber osobu</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>}
        {can && (
          <div className="inline">
            <button className="btn primary" onClick={() => void save()}>{f.id ? 'Uložiť zmeny' : 'Pridať slot'}</button>
            {f.id && <button className="btn" onClick={() => setF(blank)}>Nový slot</button>}
            {f.id && <button className="btn stop" onClick={async () => { if (confirm('Zmazať slot aj všetky jeho termíny v pláne vysielania?') && await client.run('structure.delete', { id: f.id as number })) { setF(blank); reload(); } }}>Zmazať slot</button>}
          </div>
        )}
        <p className="muted">Po zmene štruktúry doplníš termíny v záložke Plán vysielania.</p>
      </section>
    </div>
  );
}

/* --------------------------------------------------------------- Relácie */

function ShowsView({ shows, clocks, reload }: { shows: Show[]; clocks: FormatClock[]; reload: () => void }) {
  const can = useCanProgram();
  const blank = { id: undefined as number | undefined, name: '', note: '', tune: null as number | null, jingle: null as number | null, clock: '' };
  const [f, setF] = useState(blank);
  const [els, setEls] = useState<ShowElement[]>([]);
  const [ne, setNe] = useState({ kind: 'news' as ElementKind, label: '', asset: null as number | null, offset: '' });
  useEffect(() => { if (f.id) void client.cmd('element.list', { showId: f.id }).then((r) => setEls(r.elements)).catch(() => {}); else setEls([]); }, [f.id]);
  const pick = (s: Show) => setF({ id: s.id, name: s.name, note: s.note, tune: s.tuneAssetId, jingle: s.jingleAssetId, clock: s.clockId == null ? '' : String(s.clockId) });
  const save = async () => {
    const r = await client.run('show.save', { id: f.id, name: f.name.trim(), note: f.note, tuneAssetId: f.tune, jingleAssetId: f.jingle, clockId: f.clock === '' ? null : Number(f.clock) });
    if (r) { toast('Relácia uložená', 'info'); setF({ ...f, id: r.show.id }); reload(); }
  };
  const apply = (r: { elements: ShowElement[] } | undefined) => { if (r) setEls(r.elements); };
  return (
    <div className="two-col plan-cols">
      <section className="panel">
        <h2>Relácie</h2>
        <table className="tbl">
          <thead><tr><th>Názov</th><th>Formátová hodina</th></tr></thead>
          <tbody>
            {shows.map((s) => <tr key={s.id} className="row" data-sel={f.id === s.id} onClick={() => pick(s)}><td><b>{s.name}</b></td><td>{clocks.find((c) => c.id === s.clockId)?.name ?? ''}</td></tr>)}
            {shows.length === 0 && <tr><td colSpan={2} className="muted">Zatiaľ žiadne relácie.</td></tr>}
          </tbody>
        </table>
        {can && <div className="inline"><button className="btn" onClick={() => setF(blank)}>Nová relácia</button></div>}
      </section>
      <section className="panel">
        <h2>{f.id ? 'Úprava relácie' : 'Nová relácia'}</h2>
        <label>Názov<input type="text" value={f.name} maxLength={80} disabled={!can} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Poznámka<input type="text" value={f.note} maxLength={300} disabled={!can} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <AssetPick label="Zvučka relácie" value={f.tune} disabled={!can} onChange={(id) => setF({ ...f, tune: id })} />
        <AssetPick label="Jingel relácie" value={f.jingle} disabled={!can} onChange={(id) => setF({ ...f, jingle: id })} />
        <label>Formátová hodina pre hudbu
          <select value={f.clock} disabled={!can} onChange={(e) => setF({ ...f, clock: e.target.value })}><option value="">Bez hudby z plánovača</option>{clocks.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </label>
        {can && (
          <div className="inline">
            <button className="btn primary" disabled={!f.name.trim()} onClick={() => void save()}>Uložiť</button>
            {f.id && <button className="btn stop" onClick={async () => { if (confirm(`Zmazať reláciu „${f.name}“?`) && await client.run('show.delete', { id: f.id as number })) { setF(blank); reload(); } }}>Zmazať</button>}
          </div>
        )}
        {f.id && (
          <div className="subsection">
            <h3>Programové prvky</h3>
            <p className="muted">Prvky bez času sa zaradia hneď za zvučku a jingel v danom poradí. Prvok s časom sa zaradí tak, aby začal presne po zadanom počte minút od začiatku relácie.</p>
            {els.length === 0 && <p className="muted">Relácia zatiaľ nemá programové prvky.</p>}
            {els.map((e, i) => (
              <div key={e.id} className="inline hook-row">
                <b>{ELEMENT_LABELS[e.kind]}</b><span>{e.label}</span>
                <span className="mono muted">{e.offsetMin == null ? 'hneď na začiatku' : `po ${e.offsetMin} min`}</span>
                <span className="muted">{e.assetId == null ? 'bez zvukového súboru' : 'so súborom'}</span>
                {can && <>
                  <button className="btn small" disabled={i === 0} onClick={async () => apply(await client.run('element.move', { id: e.id, direction: 'up' }))}>Vyššie</button>
                  <button className="btn small" disabled={i === els.length - 1} onClick={async () => apply(await client.run('element.move', { id: e.id, direction: 'down' }))}>Nižšie</button>
                  <button className="btn small" onClick={async () => apply(await client.run('element.delete', { id: e.id }))}>Odobrať</button>
                </>}
              </div>
            ))}
            {can && (
              <div className="subsection">
                <div className="inline">
                  <label>Druh<select value={ne.kind} onChange={(e) => setNe({ ...ne, kind: e.target.value as ElementKind })}>{ELEMENT_KINDS.map((k) => <option key={k} value={k}>{ELEMENT_LABELS[k]}</option>)}</select></label>
                  <label>Označenie<input type="text" value={ne.label} maxLength={80} onChange={(e) => setNe({ ...ne, label: e.target.value })} /></label>
                  <label>Minúta od začiatku<input type="number" min={0} max={1440} value={ne.offset} placeholder="bez času" onChange={(e) => setNe({ ...ne, offset: e.target.value })} /></label>
                </div>
                <AssetPick label="Zvukový súbor prvku" value={ne.asset} onChange={(id) => setNe({ ...ne, asset: id })} />
                <div className="inline"><button className="btn" onClick={async () => { apply(await client.run('element.save', { showId: f.id as number, kind: ne.kind, label: ne.label, assetId: ne.asset, offsetMin: ne.offset === '' ? null : Number(ne.offset) })); setNe({ ...ne, label: '', asset: null, offset: '' }); }}>Pridať prvok</button></div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------ Plán vysielania */

function BroadcastsView({ sem, slots, broadcasts, shows, users, reload }: { sem: Semester; slots: StructureSlot[]; broadcasts: Broadcast[]; shows: Show[]; users: UserName[]; reload: () => void }) {
  const can = useCanProgram();
  const canPlaylist = roleIn(useStore((s) => s.user?.role), 'playlist');
  const [week, setWeek] = useState<number | ''>('');
  const slotMap = new Map(slots.map((s) => [s.id, s]));
  const rows = broadcasts.filter((b) => week === '' || b.week === week);
  const upd = async (id: number, patch: Record<string, unknown>) => { if (await client.run('broadcast.update', { id, ...patch })) reload(); };
  const token = client.token ?? '';
  return (
    <section className="panel">
      <h2>Plán vysielania</h2>
      <div className="inline">
        <label>Týždeň
          <select value={week} onChange={(e) => setWeek(e.target.value === '' ? '' : Number(e.target.value))}>
            <option value="">Všetky</option>
            {Array.from({ length: sem.weekTo - sem.weekFrom + 1 }, (_, i) => sem.weekFrom + i).map((w) => <option key={w} value={w}>{w}</option>)}
          </select>
        </label>
        {can && <button className="btn" onClick={async () => { const r = await client.run('broadcast.generate', { semesterId: sem.id }); if (r) { toast(r.created ? `Doplnených termínov: ${r.created}` : 'Všetky termíny už sú doplnené', 'info'); reload(); } }}>Doplniť termíny zo štruktúry</button>}
      </div>
      <table className="tbl">
        <thead><tr><th>Dátum</th><th>Čas</th><th>Relácia</th><th>Kto vysiela</th><th>Stav</th><th>Poznámka</th><th /></tr></thead>
        <tbody>
          {rows.map((b) => {
            const s = slotMap.get(b.slotId);
            return (
              <tr key={b.id} className={b.status === 'cancelled' ? 'dim-row' : ''}>
                <td className="mono">{skDate(b.date)}<div className="muted">{DAY_NAMES[dayOf(b.date) - 1]}</div></td>
                <td className="mono">{s ? hhmm(s.startMin) : ''}</td>
                <td><b>{s?.automat ? 'Automat' : shows.find((x) => x.id === s?.showId)?.name}</b></td>
                <td>
                  {whoText(b, s, users)}
                  {b.status === 'substitute' && can && (
                    <select aria-label="Kto zaskakuje" value={b.substituteUserId ?? ''} onChange={(e) => void upd(b.id, { substituteUserId: e.target.value === '' ? null : Number(e.target.value) })}>
                      <option value="">Vyber zastupujúceho</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                  )}
                  {b.status === 'recorded' && can && <AssetPick label="Nahrávka namiesto živého vysielania" value={b.recordingAssetId} onChange={(id) => void upd(b.id, { recordingAssetId: id })} />}
                </td>
                <td>
                  <select aria-label="Stav termínu" value={b.status} disabled={!can} onChange={(e) => void upd(b.id, { status: e.target.value as BroadcastStatus })}>
                    {BROADCAST_STATUSES.map((st) => <option key={st} value={st}>{BROADCAST_LABELS[st]}</option>)}
                  </select>
                </td>
                <td><input type="text" aria-label="Poznámka" defaultValue={b.note} disabled={!can} maxLength={300} onBlur={(e) => { if (e.target.value !== b.note) void upd(b.id, { note: e.target.value }); }} /></td>
                <td><div className="actions">
                  {canPlaylist && b.status !== 'cancelled' && <button className="btn small" disabled={b.playlistId != null} onClick={async () => {
                    const r = await client.run('broadcast.prepare', { id: b.id });
                    if (r) { toast(`Playlist pripravený, ${r.inserted} položiek${r.skipped.length ? `. Vynechané: ${r.skipped.join(', ')}` : ''}`, 'info'); reload(); }
                  }}>{b.playlistId != null ? 'Playlist je pripravený' : 'Pripraviť playlist'}</button>}
                  <a className="btn small" style={{ textDecoration: 'none', display: 'grid', placeItems: 'center' }} href={`/export/relacia.csv?broadcastId=${b.id}&token=${token}`} download>Playlist z vysielania</a>
                </div></td>
              </tr>
            );
          })}
          {rows.length === 0 && <tr><td colSpan={7} className="muted">Žiadne termíny. Doplň ich zo štruktúry.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

/* ---------------------------------------------------------------- Súťaže */

function ContestsView({ shows }: { shows: Show[] }) {
  const can = useCanProgram();
  const role = useStore((s) => s.user?.role);
  const canEntries = can || role === 'host';
  const rec = useStore((s) => s.recording);
  const [list, setList] = useState<Contest[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const blank = { title: '', mechanism: '', showId: '', date: dateInput(new Date()), state: 'planned' as Contest['state'] };
  const [f, setF] = useState(blank);
  const [en, setEn] = useState({ name: '', contact: '' });
  const [recFor, setRecFor] = useState<number | null>(null);
  const load = useCallback(async () => { const r = await client.run('contest.list'); if (r) setList(r.contests); }, []);
  useEffect(() => { void load(); }, [load]);
  const cur = list.find((c) => c.id === sel) ?? null;
  const open = (c: Contest | null) => { setSel(c?.id ?? null); setF(c ? { title: c.title, mechanism: c.mechanism, showId: c.showId == null ? '' : String(c.showId), date: c.date, state: c.state } : blank); };
  const sync = (r: { contest: Contest } | undefined) => { if (r) void load(); };
  const STATE: Record<Contest['state'], string> = { planned: 'Plánovaná', running: 'Prebieha', done: 'Skončená' };

  const startCall = async (entryId: number) => {
    const dev = await client.run('record.devices');
    const device = dev?.devices[0]?.id;
    if (!device) { toast('Nenašiel sa žiadny vstup na nahrávanie', 'err'); return; }
    if (await client.run('record.start', { device, kind: 'voice' })) setRecFor(entryId);
  };
  const stopCall = async (entry: Contest['entries'][number]) => {
    const r = await client.run('record.stop', { title: `Súťaž: ${entry.name}` });
    setRecFor(null);
    if (r && cur) { sync(await client.run('entry.save', { id: entry.id, contestId: cur.id, name: entry.name, contact: entry.contact, note: entry.note, recordingAssetId: r.asset.id })); toast('Hovor je nahraný a priradený', 'info'); }
  };

  return (
    <div className="two-col plan-cols">
      <section className="panel">
        <h2>Súťaže</h2>
        <table className="tbl">
          <thead><tr><th>Súťaž</th><th>Stav</th><th className="num">Účastníkov</th></tr></thead>
          <tbody>
            {list.map((c) => <tr key={c.id} className="row" data-sel={sel === c.id} onClick={() => open(c)}><td><b>{c.title}</b><div className="muted">{c.entries.find((e) => e.isWinner) ? `Výherca: ${c.entries.find((e) => e.isWinner)?.name}` : ''}</div></td><td>{STATE[c.state]}</td><td className="num mono">{c.entries.length}</td></tr>)}
            {list.length === 0 && <tr><td colSpan={3} className="muted">Zatiaľ žiadne súťaže.</td></tr>}
          </tbody>
        </table>
        {can && <div className="inline"><button className="btn" onClick={() => open(null)}>Nová súťaž</button></div>}
      </section>
      <section className="panel">
        <h2>{cur ? 'Súťaž' : 'Nová súťaž'}</h2>
        <label>Názov<input type="text" value={f.title} maxLength={120} disabled={!can} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label>Popis mechanizmu<textarea rows={3} value={f.mechanism} maxLength={2000} disabled={!can} onChange={(e) => setF({ ...f, mechanism: e.target.value })} /></label>
        <div className="inline">
          <label>Relácia<select value={f.showId} disabled={!can} onChange={(e) => setF({ ...f, showId: e.target.value })}><option value="">Žiadna</option>{shows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Dátum<input type="date" value={f.date} disabled={!can} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <label>Stav<select value={f.state} disabled={!can} onChange={(e) => setF({ ...f, state: e.target.value as Contest['state'] })}>{(Object.keys(STATE) as Contest['state'][]).map((k) => <option key={k} value={k}>{STATE[k]}</option>)}</select></label>
        </div>
        {can && (
          <div className="inline">
            <button className="btn primary" disabled={!f.title.trim()} onClick={async () => { const r = await client.run('contest.save', { id: cur?.id, title: f.title.trim(), mechanism: f.mechanism, showId: f.showId === '' ? null : Number(f.showId), date: f.date, state: f.state }); if (r) { toast('Súťaž uložená', 'info'); setSel(r.contest.id); void load(); } }}>Uložiť</button>
            {cur && <button className="btn stop" onClick={async () => { if (confirm(`Zmazať súťaž „${cur.title}“ aj s účastníkmi?`) && await client.run('contest.delete', { id: cur.id })) { open(null); void load(); } }}>Zmazať</button>}
          </div>
        )}
        {cur && (
          <div className="subsection">
            <h3>Účastníci</h3>
            {rec.error && <p className="err-text" role="alert">Nahrávanie sa zastavilo: {rec.error}</p>}
            <table className="tbl">
              <thead><tr><th>Meno</th><th>Kontakt</th><th>Nahrávka</th><th /></tr></thead>
              <tbody>
                {cur.entries.map((e) => (
                  <tr key={e.id}>
                    <td><b>{e.name}</b>{e.isWinner && <span className="ok-text"> Výherca</span>}</td>
                    <td>{e.contact}</td>
                    <td>{e.recordingAssetId == null ? 'Žiadna' : e.sentAt ? `Odoslaná ${new Date(e.sentAt).toLocaleString('sk-SK')}` : 'Nahraná'}</td>
                    <td><div className="actions wrap">
                      {canEntries && (recFor === e.id && rec.state === 'recording'
                        ? <button className="btn small stop" onClick={() => void stopCall(e)}>Ukončiť nahrávanie</button>
                        : <button className="btn small" disabled={rec.state !== 'idle'} onClick={() => void startCall(e.id)}>Nahrať hovor</button>)}
                      {canEntries && e.recordingAssetId != null && <button className="btn small" onClick={async () => { const r = await client.run('contest.send', { entryId: e.id }); if (r) { toast('Nahrávka bola odoslaná e-mailom', 'info'); sync(r); } }}>Odoslať e-mailom</button>}
                      {canEntries && <button className="btn small" onClick={async () => sync(await client.run('contest.winner', { contestId: cur.id, entryId: e.isWinner ? null : e.id }))}>{e.isWinner ? 'Zrušiť výhercu' : 'Určiť za výhercu'}</button>}
                      {can && <button className="btn small" onClick={async () => sync(await client.run('entry.delete', { id: e.id }))}>Odobrať</button>}
                    </div></td>
                  </tr>
                ))}
                {cur.entries.length === 0 && <tr><td colSpan={4} className="muted">Zatiaľ nikto nesúťaží.</td></tr>}
              </tbody>
            </table>
            {canEntries && (
              <div className="inline">
                <input type="text" placeholder="Meno účastníka" value={en.name} maxLength={120} onChange={(e) => setEn({ ...en, name: e.target.value })} />
                <input type="text" placeholder="Telefón alebo e-mail" value={en.contact} maxLength={200} onChange={(e) => setEn({ ...en, contact: e.target.value })} />
                <button className="btn" disabled={!en.name.trim()} onClick={async () => { const r = await client.run('entry.save', { contestId: cur.id, name: en.name.trim(), contact: en.contact }); if (r) { setEn({ name: '', contact: '' }); sync(r); } }}>Pridať účastníka</button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- Import */

function ImportView({ sem, reload }: { sem: Semester; reload: () => void }) {
  const can = useCanProgram();
  const [kind, setKind] = useState<'structure' | 'plan'>('structure');
  const [csv, setCsv] = useState('');
  const [url, setUrl] = useState('');
  const [rep, setRep] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (apply: boolean) => {
    setBusy(true);
    const r = await client.run('import.sheets', { semesterId: sem.id, kind, csv: csv.trim() ? csv : undefined, url: !csv.trim() && url.trim() ? url.trim() : undefined, apply });
    setBusy(false);
    if (r) { setRep(r.report); if (apply) { toast('Import je hotový', 'info'); reload(); } }
  };
  return (
    <section className="panel" style={{ maxWidth: 900 }}>
      <h2>Import z Google Sheets</h2>
      <p className="muted">Importuje sa do semestra {sem.name}. Exportuj hárok ako CSV a vlož ho sem, alebo vlož odkaz na tabuľku zdieľanú na čítanie. Stiahnutie sa deje iba po kliknutí a len z docs.google.com.</p>
      <div className="inline" role="group" aria-label="Druh tabuľky">
        <label className="inline"><input type="radio" name="ik" checked={kind === 'structure'} onChange={() => setKind('structure')} /> Vysielacia štruktúra</label>
        <label className="inline"><input type="radio" name="ik" checked={kind === 'plan'} onChange={() => setKind('plan')} /> Plán vysielania</label>
      </div>
      <p className="muted">{kind === 'structure'
        ? 'Prvý riadok sú dni (Po, Ut, St, Št, Pi, So, Ne), prvý stĺpec časy (11:00 alebo 18:00-19:00). Bunka obsahuje reláciu a moderátorov, napríklad „Ranná káva (Anna, Peter)“, alebo „Automat (Jana)“.'
        : 'Stĺpce Dátum, Čas, Relácia, Moderátori a Poznámka. V poznámke môže byť „záskok: Meno“, „záznam“ alebo „zrušené“. Sloty musia byť predtým v štruktúre.'}</p>
      <label>Odkaz na tabuľku<input type="url" value={url} placeholder="https://docs.google.com/spreadsheets/d/..." onChange={(e) => setUrl(e.target.value)} /></label>
      <label>Alebo vložené CSV<textarea rows={8} className="mono" value={csv} onChange={(e) => setCsv(e.target.value)} /></label>
      {can ? (
        <div className="inline">
          <button className="btn" disabled={busy || (!csv.trim() && !url.trim())} onClick={() => void run(false)}>Náhľad</button>
          <button className="btn primary" disabled={busy || (!csv.trim() && !url.trim())} onClick={() => void run(true)}>Importovať</button>
        </div>
      ) : <p className="muted">Import môže spustiť editor programu alebo administrátor.</p>}
      {rep && (
        <div className="subsection" role="status">
          <h3>{rep.applied ? 'Výsledok importu' : 'Náhľad, zatiaľ sa nič nezapísalo'}</h3>
          <p>Prečítané: {rep.slots} slotov, {rep.entries} termínov. Nových: <b className="mono">{rep.created}</b>, aktualizovaných: <b className="mono">{rep.updated}</b>.</p>
          {rep.unknownShows.length > 0 && <p>{rep.applied ? 'Vytvorené nové relácie' : 'Vytvoria sa nové relácie'}: {rep.unknownShows.join(', ')}.</p>}
          {rep.unknownHosts.length > 0 && <p className="err-text">Nenašli sa medzi používateľmi: {rep.unknownHosts.join(', ')}. Najprv ich vytvor v záložke Používatelia a import zopakuj.</p>}
          {rep.problems.map((p, i) => <p key={i} className="err-text">{p}</p>)}
        </div>
      )}
    </section>
  );
}

/* --------------------------------------------------------------- Semestre */

function SemestersView({ semesters, reload, select }: { semesters: Semester[]; reload: () => void; select: (id: number) => void }) {
  const can = useCanProgram();
  const isAdmin = useStore((s) => s.user?.role) === 'admin';
  const blank = { id: undefined as number | undefined, name: '', kind: 'ZS' as 'ZS' | 'LS', startDate: dateInput(new Date()), weekFrom: 2, weekTo: 13 };
  const [f, setF] = useState(blank);
  const cur = semesters.find((s) => s.id === f.id);
  return (
    <div className="two-col">
      <section className="panel">
        <h2>Semestre</h2>
        <table className="tbl">
          <thead><tr><th>Názov</th><th>Začiatok</th><th>Týždne</th><th>Stav</th></tr></thead>
          <tbody>
            {semesters.map((s) => (
              <tr key={s.id} className="row" data-sel={f.id === s.id} onClick={() => { setF({ id: s.id, name: s.name, kind: s.kind, startDate: s.startDate, weekFrom: s.weekFrom, weekTo: s.weekTo }); select(s.id); }}>
                <td><b>{s.name}</b></td><td className="mono">{skDate(s.startDate)}</td><td className="mono">{s.weekFrom} až {s.weekTo}</td><td>{s.archived ? 'Archív' : 'Aktuálny'}</td>
              </tr>
            ))}
            {semesters.length === 0 && <tr><td colSpan={4} className="muted">Zatiaľ žiadny semester.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <h2>{f.id ? 'Úprava semestra' : 'Nový semester'}</h2>
        <div className="inline">
          <label>Názov<input type="text" value={f.name} maxLength={80} disabled={!can} placeholder="ZS 2026" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label>Druh<select value={f.kind} disabled={!can} onChange={(e) => setF({ ...f, kind: e.target.value as 'ZS' | 'LS' })}><option value="ZS">Zimný (ZS)</option><option value="LS">Letný (LS)</option></select></label>
        </div>
        <div className="inline">
          <label>Začiatok semestra<input type="date" value={f.startDate} disabled={!can} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></label>
          <label>Od týždňa<input type="number" min={1} max={30} value={f.weekFrom} disabled={!can} onChange={(e) => setF({ ...f, weekFrom: Number(e.target.value) })} /></label>
          <label>Do týždňa<input type="number" min={1} max={30} value={f.weekTo} disabled={!can} onChange={(e) => setF({ ...f, weekTo: Number(e.target.value) })} /></label>
        </div>
        <p className="muted">Týždeň 1 je týždeň, v ktorom je začiatok semestra. Plán vysielania sa vygeneruje len pre týždne v zadanom rozsahu.</p>
        {can && (
          <div className="inline">
            <button className="btn primary" disabled={!f.name.trim()} onClick={async () => { const r = await client.run('semester.save', { id: f.id, name: f.name.trim(), kind: f.kind, startDate: f.startDate, weekFrom: f.weekFrom, weekTo: f.weekTo }); if (r) { toast('Semester uložený', 'info'); setF({ ...f, id: r.semester.id }); select(r.semester.id); reload(); } }}>{f.id ? 'Uložiť zmeny' : 'Vytvoriť semester'}</button>
            {f.id && <button className="btn" onClick={() => setF(blank)}>Nový semester</button>}
            {cur && <button className="btn" onClick={async () => { if (await client.run('semester.archive', { id: cur.id, archived: !cur.archived })) reload(); }}>{cur.archived ? 'Vrátiť z archívu' : 'Archivovať'}</button>}
            {cur && isAdmin && <button className="btn stop" onClick={async () => { if (confirm(`Zmazať semester „${cur.name}“ aj s jeho štruktúrou a plánom? Radšej ho archivuj.`) && await client.run('semester.delete', { id: cur.id })) { setF(blank); reload(); } }}>Zmazať</button>}
          </div>
        )}
      </section>
    </div>
  );
}

/* ----------------------------------------------------------------- SMTP */

/** Nastavenie odosielania e-mailov (súťažné nahrávky). Heslo sa ukladá na engine a klient ho už nedostane späť. */
export function SmtpSettings() {
  const [info, setInfo] = useState<SmtpInfo | null>(null);
  const [f, setF] = useState({ host: '', port: 587, secure: false, user: '', password: '', from: '', to: '' });
  useEffect(() => { void client.cmd('smtp.get').then((r) => { setInfo(r.smtp); setF({ host: r.smtp.host, port: r.smtp.port, secure: r.smtp.secure, user: r.smtp.user, password: '', from: r.smtp.from, to: r.smtp.to }); }).catch(() => {}); }, []);
  return (
    <section className="section">
      <h2>Odosielanie e-mailov</h2>
      <p className="muted">Používa sa na odoslanie nahrávky súťažného hovoru. Pošta sa odosiela iba po kliknutí na Odoslať e-mailom.</p>
      <div className="row-form">
        <label>Server SMTP<input type="text" value={f.host} maxLength={200} onChange={(e) => setF({ ...f, host: e.target.value })} /></label>
        <label>Port<input type="number" min={1} max={65535} value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></label>
        <label className="inline"><input type="checkbox" checked={f.secure} onChange={(e) => setF({ ...f, secure: e.target.checked })} /> Šifrované spojenie (TLS)</label>
      </div>
      <div className="row-form">
        <label>Používateľ<input type="text" value={f.user} maxLength={200} autoComplete="off" onChange={(e) => setF({ ...f, user: e.target.value })} /></label>
        <label>Heslo<input type="password" value={f.password} maxLength={200} autoComplete="new-password" placeholder={info?.hasPassword ? 'Uložené, nechaj prázdne' : ''} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
      </div>
      <div className="row-form">
        <label>Odosielateľ<input type="text" value={f.from} maxLength={200} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label>Príjemca nahrávok<input type="text" value={f.to} maxLength={200} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      </div>
      <div className="inline">
        <button className="btn primary" onClick={async () => { const r = await client.run('smtp.set', { ...f, password: f.password || undefined }); if (r) { setInfo(r.smtp); setF({ ...f, password: '' }); toast('Nastavenie e-mailu uložené', 'info'); } }}>Uložiť</button>
        <button className="btn" onClick={async () => { if (await client.run('smtp.test')) toast('Skúšobný e-mail bol odoslaný', 'info'); }}>Poslať skúšobný e-mail</button>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- Shell */

const SUB = [
  { id: 'overview', label: 'Prehľady' },
  { id: 'structure', label: 'Štruktúra' },
  { id: 'shows', label: 'Relácie' },
  { id: 'plan', label: 'Plán vysielania' },
  { id: 'contests', label: 'Súťaže' },
  { id: 'import', label: 'Import' },
  { id: 'semesters', label: 'Semestre' },
] as const;

export function ProgramView() {
  const d = useData();
  const [sub, setSub] = useState<(typeof SUB)[number]['id']>('overview');
  const [semId, setSemId] = useState<number | null>(null);
  useEffect(() => { if (semId == null || !d.semesters.some((s) => s.id === semId)) setSemId(d.semesters.find((s) => !s.archived)?.id ?? d.semesters[0]?.id ?? null); }, [d.semesters, semId]);
  const sem = d.semesters.find((s) => s.id === semId) ?? null;
  const sd = useSemesterData(semId);
  const reloadAll = () => { void d.reload(); void sd.reload(); };
  const needsSem = sub !== 'shows' && sub !== 'contests' && sub !== 'semesters';

  return (
    <div className="page wide">
      <div className="inline">
        <div className="subtabs" role="tablist" aria-label="Plánovanie programu">
          {SUB.map((s) => <button key={s.id} className="tab" role="tab" aria-selected={sub === s.id} onClick={() => setSub(s.id)}>{s.label}</button>)}
        </div>
        <label className="inline">Semester
          <select value={semId ?? ''} onChange={(e) => setSemId(Number(e.target.value))} disabled={d.semesters.length === 0}>
            {d.semesters.length === 0 && <option value="">Žiadny</option>}
            {d.semesters.map((s) => <option key={s.id} value={s.id}>{s.name}{s.archived ? ' (archív)' : ''}</option>)}
          </select>
        </label>
        {sem?.archived && <span className="err-text">Archivovaný semester, iba na čítanie a spätné kontroly.</span>}
      </div>
      {needsSem && !sem && <section className="panel"><p className="muted">Najprv vytvor semester v záložke Semestre.</p></section>}
      {sub === 'overview' && sem && <OverviewView sem={sem} slots={sd.slots} broadcasts={sd.broadcasts} shows={d.shows} users={d.users} />}
      {sub === 'structure' && sem && <StructureView sem={sem} slots={sd.slots} shows={d.shows} users={d.users} reload={reloadAll} />}
      {sub === 'shows' && <ShowsView shows={d.shows} clocks={d.clocks} reload={reloadAll} />}
      {sub === 'plan' && sem && <BroadcastsView sem={sem} slots={sd.slots} broadcasts={sd.broadcasts} shows={d.shows} users={d.users} reload={reloadAll} />}
      {sub === 'contests' && <ContestsView shows={d.shows} />}
      {sub === 'import' && sem && <ImportView sem={sem} reload={reloadAll} />}
      {sub === 'semesters' && <SemestersView semesters={d.semesters} reload={reloadAll} select={setSemId} />}
    </div>
  );
}
