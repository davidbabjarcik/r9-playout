import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ASSET_KINDS, ASSET_KIND_LABELS, DEFAULT_RULES, EMPTY_SLOT, VIOLATION_LABELS, VOCALS, VOCAL_LABELS, roleIn,
  type AssetKind, type FormatClock, type Plan, type PlanItem, type Rules, type SlotSpec, type StatsResult, type ViolationCode, type Vocal,
} from '@r9/protocol';
import { client } from '../net/client';
import { toast, useStore } from '../net/store';
import { clockTime, formatMs } from '../ui/format';

const two = (n: number) => String(n).padStart(2, '0');
const dateInput = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const addDays = (iso: string, n: number) => { const [y, m, d] = iso.split('-').map(Number) as [number, number, number]; return dateInput(new Date(y, m - 1, d + n)); };
const dayLabel = (ms: number) => new Date(ms).toLocaleDateString('sk-SK', { weekday: 'long', day: 'numeric', month: 'numeric' });

type Suggest = { itemId: number; rows: { assetId: number; artist: string; title: string; durationMs: number; violations: ViolationCode[] }[] };

function useCanPlan() {
  const role = useStore((s) => s.user?.role);
  return role === 'admin' || role === 'music_director';
}
function useClocks() {
  const [clocks, setClocks] = useState<FormatClock[]>([]);
  const reload = useCallback(async () => { const r = await client.run('clock.list'); if (r) setClocks(r.clocks); }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { clocks, reload };
}

/* ---------------------------------------------------------------- Plány */

function PlansView() {
  const canPlan = useCanPlan();
  const canApply = roleIn(useStore((s) => s.user?.role), 'playlist');
  const categories = useStore((s) => s.categories);
  const { clocks } = useClocks();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [open, setOpen] = useState<{ plan: Plan; items: PlanItem[] } | null>(null);
  const [name, setName] = useState('');
  const [from, setFrom] = useState(dateInput(new Date(Date.now() + 86_400_000)));
  const [count, setCount] = useState(1);
  const [hours, setHours] = useState<(number | null)[]>(Array(24).fill(null));
  const [range, setRange] = useState({ from: 6, to: 22, clock: '' });
  const [busy, setBusy] = useState(false);
  const [suggest, setSuggest] = useState<Suggest | null>(null);

  const loadPlans = useCallback(async () => { const r = await client.run('plan.list'); if (r) setPlans(r.plans); }, []);
  useEffect(() => { void loadPlans(); }, [loadPlans]);
  const show = async (id: number) => { const r = await client.run('plan.get', { planId: id }); if (r) { setOpen(r); setSuggest(null); } };
  const upd = (r: { plan: Plan; items: PlanItem[] } | undefined) => { if (r) { setOpen(r); setSuggest(null); void loadPlans(); } };

  const generate = async () => {
    setBusy(true);
    const days = Array.from({ length: count }, (_, i) => addDays(from, i));
    const r = await client.run('plan.generate', { name: name.trim(), days, hours });
    setBusy(false);
    if (r) { setOpen(r); setName(''); void loadPlans(); toast(r.plan.violations ? 'Plán je hotový, niektoré pozície porušujú pravidlá' : 'Plán je hotový', 'info'); }
  };

  const byHour = useMemo(() => {
    const m = new Map<number, PlanItem[]>();
    for (const i of open?.items ?? []) m.set(i.hourMs, [...(m.get(i.hourMs) ?? []), i]);
    return [...m];
  }, [open]);
  const bad = open?.items.filter((i) => i.violations.length).length ?? 0;
  const catName = (id: number | null) => categories.find((c) => c.id === id)?.name ?? '';

  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div className="two-col plan-cols">
      <section className="panel">
        <h2>Nový plán</h2>
        {!canPlan && <p className="muted">Plány vytvára hudobný riaditeľ alebo administrátor. Môžeš si ich pozrieť a preniesť do playlistu.</p>}
        {canPlan && (
          <div style={{ display: 'grid', gap: 10 }}>
            <label className="grid-label">Názov plánu<input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Napríklad Týždeň 7. až 13. septembra" /></label>
            <div className="inline">
              <label>Od dňa<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label>Počet dní<input type="number" min={1} max={7} value={count} onChange={(e) => setCount(Math.min(7, Math.max(1, Number(e.target.value) || 1)))} /></label>
            </div>
            <div className="inline">
              <label>Hodiny od<input type="number" min={0} max={23} value={range.from} onChange={(e) => setRange({ ...range, from: Number(e.target.value) })} /></label>
              <label>do<input type="number" min={0} max={23} value={range.to} onChange={(e) => setRange({ ...range, to: Number(e.target.value) })} /></label>
              <label>Formátová hodina
                <select value={range.clock} onChange={(e) => setRange({ ...range, clock: e.target.value })}>
                  <option value="">Žiadna (vypnúť)</option>
                  {clocks.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <button className="btn small" onClick={() => setHours(hours.map((h, i) => (i >= range.from && i <= range.to ? (range.clock === '' ? null : Number(range.clock)) : h)))}>Použiť na rozsah</button>
            </div>
            <div className="hour-grid" role="group" aria-label="Formátová hodina pre každú hodinu dňa">
              {hours.map((h, i) => (
                <label key={i} className="hour-cell">
                  <span className="mono">{two(i)}:00</span>
                  <select value={h ?? ''} onChange={(e) => setHours(hours.map((x, j) => (j === i ? (e.target.value === '' ? null : Number(e.target.value)) : x)))}>
                    <option value="">Vypnuté</option>
                    {clocks.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {clocks.length === 0 && <p className="muted">Najprv vytvor formátovú hodinu v záložke Formátové hodiny.</p>}
            <div className="inline">
              <button className="btn primary" disabled={busy || !name.trim() || hours.every((h) => h == null)} onClick={() => void generate()}>{busy ? 'Generujem' : 'Vygenerovať plán'}</button>
            </div>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>Uložené plány</h2>
        <table className="tbl">
          <thead><tr><th>Názov</th><th>Dni</th><th className="num">Položiek</th><th className="num">Upozornení</th></tr></thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id} className="row" data-sel={open?.plan.id === p.id} onClick={() => void show(p.id)}>
                <td><b>{p.name}</b></td>
                <td>{dayLabel(p.fromMs)}{p.toMs - p.fromMs > 86_400_000 ? ` až ${dayLabel(p.toMs - 1)}` : ''}</td>
                <td className="num mono">{p.items}</td>
                <td className={`num mono${p.violations ? ' err-text' : ''}`}>{p.violations}</td>
              </tr>
            ))}
            {plans.length === 0 && <tr><td colSpan={4} className="muted">Zatiaľ žiadne plány.</td></tr>}
          </tbody>
        </table>
      </section>
      </div>

      <section className="panel">
        {!open && <p className="muted">Vyber plán vľavo alebo vytvor nový.</p>}
        {open && (
          <>
            <div className="toolbar" style={{ padding: 0 }}>
              <h2>{open.plan.name}</h2>
              <span className={bad ? 'err-text' : 'muted'} role="status">{bad ? `Porušuje pravidlá: ${bad} z ${open.items.length} položiek` : `${open.items.length} položiek, bez porušenia pravidiel`}</span>
            </div>
            <div className="inline" style={{ margin: '8px 0' }}>
              {canApply && <button className="btn primary" onClick={async () => {
                const r = await client.run('plan.apply', { planId: open.plan.id });
                if (r) toast(`Do nového playlistu som preniesol ${r.inserted} položiek`, 'info');
              }}>Preniesť do playlistu</button>}
              {canPlan && <button className="btn" onClick={async () => { if (confirm(`Zmazať plán „${open.plan.name}“?`) && await client.run('plan.delete', { planId: open.plan.id })) { setOpen(null); void loadPlans(); } }}>Zmazať plán</button>}
            </div>
            <table className="tbl">
              <thead><tr><th>Čas</th><th>Pozícia</th><th>Interpret</th><th>Názov</th><th>Kategória</th><th className="num">Dĺžka</th><th>Upozornenia</th>{canPlan && <th />}</tr></thead>
              <tbody>
                {byHour.map(([hourMs, items]) => (
                  <HourRows key={hourMs} hourMs={hourMs} items={items} canPlan={canPlan} catName={catName} suggest={suggest}
                    onSuggest={async (id) => { if (suggest?.itemId === id) { setSuggest(null); return; } const r = await client.run('plan.suggest', { itemId: id }); if (r) setSuggest({ itemId: id, rows: r.candidates }); }}
                    onPick={async (itemId, assetId) => upd(await client.run('plan.replace', { itemId, assetId }))}
                    onRemove={async (id) => upd(await client.run('plan.remove', { itemId: id }))}
                    onMove={async (id, d) => upd(await client.run('plan.move', { itemId: id, direction: d }))} />
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
}

function HourRows(p: {
  hourMs: number; items: PlanItem[]; canPlan: boolean; catName: (id: number | null) => string; suggest: Suggest | null;
  onSuggest: (id: number) => void; onPick: (itemId: number, assetId: number) => void; onRemove: (id: number) => void; onMove: (id: number, d: 'up' | 'down') => void;
}) {
  const cols = p.canPlan ? 8 : 7;
  return (
    <>
      <tr className="hour-head"><td colSpan={cols}><b className="mono">{clockTime(p.hourMs).slice(0, 5)}</b> <span className="muted">{dayLabel(p.hourMs)}</span></td></tr>
      {p.items.map((i, idx) => (
        <Frag key={i.id}>
          <tr>
            <td className="mono">{clockTime(i.atMs)}</td>
            <td className="muted">{i.slot.label || (i.slot.type === 'graphics' ? 'Grafika' : 'Hudba')}</td>
            <td>{i.artist}</td>
            <td><b>{i.assetId == null ? 'Nenašla sa skladba' : i.title}</b></td>
            <td>{p.catName(i.categoryId)}</td>
            <td className="num mono">{i.assetId == null ? '' : formatMs(i.durationMs)}</td>
            <td className={i.violations.length ? 'err-text' : ''}>{i.violations.map((v) => VIOLATION_LABELS[v]).join('. ')}</td>
            {p.canPlan && (
              <td><div className="actions">
                <button className="btn small" onClick={() => p.onSuggest(i.id)}>Vymeniť</button>
                <button className="btn small" disabled={idx === 0} onClick={() => p.onMove(i.id, 'up')}>Vyššie</button>
                <button className="btn small" disabled={idx === p.items.length - 1} onClick={() => p.onMove(i.id, 'down')}>Nižšie</button>
                <button className="btn small" onClick={() => p.onRemove(i.id)}>Odobrať</button>
              </div></td>
            )}
          </tr>
          {p.suggest?.itemId === i.id && (
            <tr><td colSpan={cols}>
              <div className="cands">
                <span className="muted">Skladby, ktoré sa na túto pozíciu hodia, od najvhodnejšej:</span>
                {p.suggest.rows.length === 0 && <span className="muted">Nič iné nevyhovuje vlastnostiam pozície.</span>}
                {p.suggest.rows.map((c) => (
                  <div key={c.assetId} className="result" style={{ cursor: 'default' }}>
                    <span><b>{c.title}</b>, {c.artist}<span className="muted"> {formatMs(c.durationMs)}</span>{c.violations.length > 0 && <span className="err-text"> {c.violations.map((v) => VIOLATION_LABELS[v]).join('. ')}</span>}</span>
                    <button className="btn small primary" onClick={() => p.onPick(i.id, c.assetId)}>Použiť</button>
                  </div>
                ))}
              </div>
            </td></tr>
          )}
        </Frag>
      ))}
    </>
  );
}
function Frag({ children }: { children: React.ReactNode }) { return <>{children}</>; }

/* ------------------------------------------------------ Formátové hodiny */

function SlotEditor({ slot, onChange, onRemove, onUp, onDown }: { slot: SlotSpec; onChange: (s: SlotSpec) => void; onRemove: () => void; onUp?: () => void; onDown?: () => void }) {
  const categories = useStore((s) => s.categories);
  const set = (p: Partial<SlotSpec>) => onChange({ ...slot, ...p });
  const num = (v: string) => (v === '' ? null : Number(v));
  const isMusic = slot.type === 'music';
  return (
    <div className="slot-row">
      <label>Druh
        <select value={slot.type} onChange={(e) => set({ type: e.target.value as 'music' | 'graphics', categoryId: null, assetKind: e.target.value === 'graphics' ? 'jingle' : null })}>
          <option value="music">Hudba</option><option value="graphics">Zvuková grafika</option>
        </select>
      </label>
      <label>Označenie<input type="text" value={slot.label} maxLength={60} onChange={(e) => set({ label: e.target.value })} /></label>
      {isMusic ? (
        <label>Kategória
          <select value={slot.categoryId ?? ''} onChange={(e) => set({ categoryId: num(e.target.value) })}>
            <option value="">Akákoľvek</option>
            {categories.filter((c) => c.kind === 'music').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      ) : (
        <>
          <label>Druh grafiky
            <select value={slot.assetKind ?? ''} onChange={(e) => set({ assetKind: (e.target.value || null) as AssetKind | null })}>
              {ASSET_KINDS.filter((k) => k !== 'song').map((k) => <option key={k} value={k}>{ASSET_KIND_LABELS[k]}</option>)}
            </select>
          </label>
          <label>Kategória
            <select value={slot.categoryId ?? ''} onChange={(e) => set({ categoryId: num(e.target.value) })}>
              <option value="">Akákoľvek</option>
              {categories.filter((c) => c.kind === 'graphics').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </>
      )}
      {isMusic && (
        <>
          <label>Vokál
            <select value={slot.vocal ?? ''} onChange={(e) => set({ vocal: (e.target.value || null) as Vocal | null })}>
              <option value="">Akýkoľvek</option>
              {VOCALS.map((v) => <option key={v} value={v}>{VOCAL_LABELS[v]}</option>)}
            </select>
          </label>
          <label>Energia od<input type="number" min={1} max={5} value={slot.energyMin ?? ''} onChange={(e) => set({ energyMin: num(e.target.value) })} /></label>
          <label>Energia do<input type="number" min={1} max={5} value={slot.energyMax ?? ''} onChange={(e) => set({ energyMax: num(e.target.value) })} /></label>
          <label>Tempo od<input type="number" min={30} max={300} value={slot.tempoMin ?? ''} onChange={(e) => set({ tempoMin: num(e.target.value) })} /></label>
          <label>Tempo do<input type="number" min={30} max={300} value={slot.tempoMax ?? ''} onChange={(e) => set({ tempoMax: num(e.target.value) })} /></label>
          <label>Obdobie<input type="number" min={1900} max={2090} value={slot.era ?? ''} onChange={(e) => set({ era: num(e.target.value) })} /></label>
          <label>Nálada<input type="text" value={slot.mood} maxLength={60} onChange={(e) => set({ mood: e.target.value })} /></label>
        </>
      )}
      <div className="actions">
        <button className="btn small" disabled={!onUp} onClick={onUp}>Vyššie</button>
        <button className="btn small" disabled={!onDown} onClick={onDown}>Nižšie</button>
        <button className="btn small" onClick={onRemove}>Odobrať</button>
      </div>
    </div>
  );
}

function ClocksView() {
  const canPlan = useCanPlan();
  const { clocks, reload } = useClocks();
  const [sel, setSel] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [slots, setSlots] = useState<SlotSpec[]>([{ ...EMPTY_SLOT, label: 'Hit' }]);
  const load = (c: FormatClock | null) => { setSel(c?.id ?? null); setName(c?.name ?? ''); setNote(c?.note ?? ''); setSlots(c ? c.slots : [{ ...EMPTY_SLOT, label: 'Hit' }]); };
  const swap = (i: number, j: number) => setSlots((s) => { const n = [...s]; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  return (
    <div className="two-col plan-cols">
      <section className="panel">
        <h2>Formátové hodiny</h2>
        <p className="muted">Formátová hodina je poradie pozícií v jednej hodine vysielania. Pozícia je hudobná kategória s vlastnosťami skladby alebo druh zvukovej grafiky.</p>
        <table className="tbl">
          <thead><tr><th>Názov</th><th className="num">Pozícií</th></tr></thead>
          <tbody>
            {clocks.map((c) => <tr key={c.id} className="row" data-sel={sel === c.id} onClick={() => load(c)}><td><b>{c.name}</b> <span className="muted">{c.note}</span></td><td className="num mono">{c.slots.length}</td></tr>)}
            {clocks.length === 0 && <tr><td colSpan={2} className="muted">Zatiaľ žiadne formátové hodiny.</td></tr>}
          </tbody>
        </table>
        {canPlan && <div className="inline" style={{ marginTop: 8 }}><button className="btn" onClick={() => load(null)}>Nová formátová hodina</button></div>}
      </section>
      <section className="panel">
        <h2>{sel ? 'Úprava formátovej hodiny' : 'Nová formátová hodina'}</h2>
        <div className="inline">
          <label>Názov<input type="text" value={name} maxLength={80} disabled={!canPlan} onChange={(e) => setName(e.target.value)} /></label>
          <label style={{ flex: 1 }}>Poznámka<input type="text" value={note} maxLength={300} disabled={!canPlan} onChange={(e) => setNote(e.target.value)} /></label>
        </div>
        {slots.map((s, i) => (
          <SlotEditor key={i} slot={s} onChange={(n) => setSlots(slots.map((x, j) => (j === i ? n : x)))} onRemove={() => setSlots(slots.filter((_, j) => j !== i))}
            onUp={i > 0 ? () => swap(i, i - 1) : undefined} onDown={i < slots.length - 1 ? () => swap(i, i + 1) : undefined} />
        ))}
        {canPlan && (
          <div className="inline" style={{ marginTop: 8 }}>
            <button className="btn" disabled={slots.length >= 60} onClick={() => setSlots([...slots, { ...EMPTY_SLOT, label: 'Hit' }])}>Pridať pozíciu</button>
            <button className="btn primary" disabled={!name.trim() || slots.length === 0} onClick={async () => {
              const r = await client.run('clock.save', { id: sel ?? undefined, name: name.trim(), note, slots });
              if (r) { toast('Formátová hodina uložená', 'info'); setSel(r.clock.id); void reload(); }
            }}>Uložiť</button>
            {sel && <button className="btn stop" onClick={async () => { if (confirm(`Zmazať formátovú hodinu „${name}“?`) && await client.run('clock.delete', { id: sel })) { load(null); void reload(); } }}>Zmazať</button>}
          </div>
        )}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------- Pravidlá */

const RULE_FIELDS: { key: keyof Rules; label: string; unit: string; hint: string; max: number }[] = [
  { key: 'artistGapMin', label: 'Rozostup interpreta', unit: 'minút', hint: 'Rovnaký interpret sa nezopakuje skôr. Nula pravidlo vypne.', max: 1440 },
  { key: 'trackGapHours', label: 'Rozostup skladby', unit: 'hodín', hint: 'Rovnaká skladba sa nezopakuje skôr. Nula pravidlo vypne.', max: 168 },
  { key: 'maxPlaysPerDay', label: 'Najviac odohraní za deň', unit: 'krát', hint: 'Najviac koľkokrát môže jedna skladba zaznieť v jednom dni. Nula pravidlo vypne.', max: 50 },
  { key: 'maxSameCategoryRun', label: 'Rovnaká kategória za sebou', unit: 'skladieb', hint: 'Najviac skladieb tej istej kategórie po sebe. Nula pravidlo vypne.', max: 50 },
  { key: 'maxTempoDelta', label: 'Skok tempa', unit: 'BPM', hint: 'Najväčší rozdiel tempa dvoch skladieb po sebe. Nula pravidlo vypne.', max: 300 },
  { key: 'maxEnergyDelta', label: 'Skok energie', unit: 'stupňov', hint: 'Najväčší rozdiel energie (škála 1 až 5) dvoch skladieb po sebe. Nula pravidlo vypne.', max: 4 },
];

function RulesView() {
  const canPlan = useCanPlan();
  const [rules, setRules] = useState<Rules>(DEFAULT_RULES);
  useEffect(() => { void client.run('rules.get').then((r) => { if (r) setRules(r.rules); }); }, []);
  return (
    <section className="panel" style={{ maxWidth: 760 }}>
      <h2>Pravidlá výberu</h2>
      <p className="muted">Pravidlá platia pre generátor aj pre ručné úpravy plánu. Keď sa nedajú splniť, generátor vyberie najmenej zlú skladbu a porušenie vyznačí.</p>
      <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
        {RULE_FIELDS.map((f) => (
          <div key={f.key} className="rule-row">
            <label>{f.label}
              <span className="inline"><input type="number" min={0} max={f.max} value={rules[f.key]} disabled={!canPlan} onChange={(e) => setRules({ ...rules, [f.key]: Math.max(0, Math.min(f.max, Math.round(Number(e.target.value) || 0))) })} /> {f.unit}</span>
            </label>
            <span className="muted">{f.hint}</span>
          </div>
        ))}
      </div>
      {canPlan && <div className="inline" style={{ marginTop: 14 }}>
        <button className="btn primary" onClick={async () => { if (await client.run('rules.set', rules)) toast('Pravidlá uložené', 'info'); }}>Uložiť pravidlá</button>
        <button className="btn" onClick={() => setRules(DEFAULT_RULES)}>Predvolené hodnoty</button>
      </div>}
    </section>
  );
}

/* ------------------------------------------------------------ Štatistiky */

function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div key={r.label} className="bar-row">
          <span className="bar-label">{r.label}</span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="mono bar-val">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

function RangePick({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (s: string) => void; setTo: (s: string) => void }) {
  const preset = (days: number) => { setTo(dateInput(new Date())); setFrom(addDays(dateInput(new Date()), -(days - 1))); };
  return (
    <div className="inline">
      <label>Od<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>Do<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <button className="btn small" onClick={() => preset(7)}>Posledných 7 dní</button>
      <button className="btn small" onClick={() => preset(30)}>Posledných 30 dní</button>
      <button className="btn small" onClick={() => preset(365)}>Posledný rok</button>
    </div>
  );
}
const rangeMs = (from: string, to: string) => ({ from: new Date(from + 'T00:00:00').getTime(), to: new Date(to + 'T00:00:00').getTime() + 86_400_000 });

function StatsView() {
  const [to, setTo] = useState(dateInput(new Date()));
  const [from, setFrom] = useState(addDays(dateInput(new Date()), -29));
  const [st, setSt] = useState<StatsResult | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => { void client.cmd('stats.query', rangeMs(from, to)).then((r) => { setSt(r); setErr(false); }).catch(() => setErr(true)); }, 150);
    return () => clearTimeout(t);
  }, [from, to]);
  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <section className="panel">
        <h2>Štatistiky odohraní</h2>
        <RangePick from={from} to={to} setFrom={setFrom} setTo={setTo} />
        {err && <p className="err-text" role="alert">Štatistiky sa nepodarilo načítať.</p>}
        {st && (
          <>
            <p style={{ margin: '12px 0' }}>Za zvolené obdobie sa odohralo <b className="mono">{st.totalPlays}</b> položiek, z toho <b className="mono">{st.songPlays}</b> skladieb.</p>
            {st.totalPlays === 0 && <p className="muted">V tomto období nie je v as-run logu nič odvysielané.</p>}
          </>
        )}
      </section>
      {st && st.songPlays > 0 && (
        <div className="two-col">
          <section className="panel">
            <h3>Najhranejšie skladby</h3>
            <table className="tbl"><thead><tr><th>Interpret</th><th>Názov</th><th className="num">Odohraní</th></tr></thead>
              <tbody>{st.topTracks.map((t) => <tr key={`${t.assetId}${t.title}`}><td>{t.artist}</td><td><b>{t.title}</b></td><td className="num mono">{t.plays}</td></tr>)}</tbody></table>
          </section>
          <section className="panel">
            <h3>Najhranejší interpreti</h3>
            <Bars rows={st.topArtists.slice(0, 15).map((a) => ({ label: a.artist, value: a.plays }))} />
          </section>
          <section className="panel">
            <h3>Rotácia kategórií</h3>
            <Bars rows={st.categories.map((c) => ({ label: c.name, value: c.plays }))} />
          </section>
          <section className="panel">
            <h3>Skladby podľa hodiny dňa</h3>
            <Bars rows={st.perHour.filter((h) => h.plays > 0).map((h) => ({ label: `${two(h.hour)}:00`, value: h.plays }))} />
            {st.perDay.length > 1 && (<><h3 style={{ marginTop: 16 }}>Skladby podľa dňa</h3><Bars rows={st.perDay.map((d) => ({ label: d.day, value: d.plays }))} /></>)}
          </section>
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- Výkazy */

function ReportsView() {
  const [to, setTo] = useState(dateInput(new Date()));
  const [from, setFrom] = useState(addDays(dateInput(new Date()), -29));
  const [n, setN] = useState<number | null>(null);
  const r = rangeMs(from, to);
  useEffect(() => {
    const t = setTimeout(() => { void client.cmd('stats.query', rangeMs(from, to)).then((x) => setN(x.songPlays)).catch(() => setN(null)); }, 150);
    return () => clearTimeout(t);
  }, [from, to]);
  const q = `from=${r.from}&to=${r.to}&token=${client.token ?? ''}`;
  const link = { display: 'grid', placeItems: 'center', textDecoration: 'none' } as const;
  return (
    <section className="panel" style={{ maxWidth: 760 }}>
      <h2>Výkaz odohraných diel pre SOZA</h2>
      <p className="muted">Výkaz vzniká z as-run logu, teda zo skutočného času odvysielania. Obsahuje iba hudobné skladby: dátum, čas, interpreta, názov, skladateľa, vydavateľa, ISRC a odohranú dĺžku. Zvučky, reklamy a správy sa do neho nedostanú.</p>
      <RangePick from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <p style={{ margin: '12px 0' }}>{n == null ? 'Počítam skladby' : <>Vo výkaze bude <b className="mono">{n}</b> skladieb.</>}</p>
      <div className="inline">
        <a className="btn primary" style={link} href={`/export/soza.xlsx?${q}`} download>Stiahnuť XLSX</a>
        <a className="btn" style={link} href={`/export/soza.csv?${q}`} download>Stiahnuť CSV</a>
      </div>
      <p className="muted" style={{ marginTop: 12 }}>Chýbajúci skladateľ, vydavateľ alebo ISRC sa vo výkaze ukáže ako prázdne pole. Doplníš ich v editore skladby v Knižnici.</p>
    </section>
  );
}

/* ----------------------------------------------------------------- Shell */

const SUB = [
  { id: 'plans', label: 'Plány' },
  { id: 'clocks', label: 'Formátové hodiny' },
  { id: 'rules', label: 'Pravidlá' },
  { id: 'stats', label: 'Štatistiky' },
  { id: 'reports', label: 'Výkazy SOZA' },
] as const;

export function PlannerView() {
  const [sub, setSub] = useState<(typeof SUB)[number]['id']>('plans');
  return (
    <div className="page wide">
      <div className="subtabs" role="tablist" aria-label="Hudobné plánovanie">
        {SUB.map((s) => <button key={s.id} className="tab" role="tab" aria-selected={sub === s.id} onClick={() => setSub(s.id)}>{s.label}</button>)}
      </div>
      {sub === 'plans' && <PlansView />}
      {sub === 'clocks' && <ClocksView />}
      {sub === 'rules' && <RulesView />}
      {sub === 'stats' && <StatsView />}
      {sub === 'reports' && <ReportsView />}
    </div>
  );
}
