import { useEffect, useRef, useState } from 'react';
import type { Asset, JingleButton, PlaylistItem } from '@r9/protocol';
import { client } from '../net/client';
import { useStore } from '../net/store';
import { useNow } from '../ui/hooks';
import { KIND_SHORT, clockTime, formatMs, longDate } from '../ui/format';

export function ClockBox() {
  const now = useNow(100);
  const next = useStore((s) => s.clock?.nextFixed);
  const left = next ? next.atMs - now : null;
  const urgent = left != null && left <= 60_000;
  return (
    <div className="clockbox">
      <div className="bigclock" aria-label="Čas">{clockTime(now)}</div>
      <div className="date">{longDate(now)}</div>
      <div className="nextfixed" data-urgent={urgent}>
        {next && left != null
          ? (left > 0 ? `${next.title} o ${formatMs(Math.ceil(left / 1000) * 1000)}` : `${next.title} teraz`)
          : <span className="muted">Žiadna pevná udalosť</span>}
      </div>
    </div>
  );
}

/* ---------- Jingle panel ---------- */

function normKey(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return parts.join('+');
}

export function JinglePanel() {
  const pages = useStore((s) => s.pages);
  const buttons = useStore((s) => s.buttons);
  const [pageId, setPageId] = useState<number | null>(null);
  const [edit, setEdit] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const page = pages.find((p) => p.id === pageId) ?? pages[0];
  const grid = buttons.filter((b) => b.pageId === page?.id).sort((a, b) => a.slot - b.slot);
  const ref = useRef({ buttons, edit });
  ref.current = { buttons, edit };

  const fire = (b: JingleButton) => {
    if (b.assetId == null) return;
    setFlash(b.id);
    setTimeout(() => setFlash((f) => (f === b.id ? null : f)), 160);
    void client.run('jingle.fire', { buttonId: b.id });
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select') || e.repeat) return;
      const key = normKey(e);
      const b = ref.current.buttons.find((x) => x.shortcut && x.shortcut === key);
      if (b && !ref.current.edit) { e.preventDefault(); fire(b); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const sel = grid.find((b) => b.id === editing);

  return (
    <div className="jingles">
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 style={{ marginRight: 'auto' }}>Jingle panel</h3>
        {pages.map((p) => (
          <button key={p.id} className="btn small" aria-pressed={p.id === page?.id}
            style={p.id === page?.id ? { background: 'var(--accent-strong)' } : undefined} onClick={() => setPageId(p.id)}>{p.name}</button>
        ))}
        <button className="btn small" onClick={() => client.run('jingle.addPage', { name: `Strana ${pages.length + 1}` })}>Pridať stranu</button>
        <button className="btn small" aria-pressed={edit} style={edit ? { background: 'var(--accent-strong)' } : undefined} onClick={() => { setEdit(!edit); setEditing(null); }}>Upraviť</button>
      </div>
      <div className="jingle-grid">
        {grid.map((b) => (
          <button key={b.id} className="jbtn" style={{ ['--c' as string]: b.color }} data-empty={b.assetId == null} data-flash={flash === b.id}
            onClick={() => (edit ? setEditing(b.id) : fire(b))}>
            <span>{b.label || (b.assetId == null ? (edit ? 'Prázdne' : '') : '')}</span>
            {b.shortcut && <span className="sc">{b.shortcut}</span>}
          </button>
        ))}
      </div>
      {edit && sel && <JingleEditor key={sel.id} b={sel} />}
    </div>
  );
}

function JingleEditor({ b }: { b: JingleButton }) {
  const [label, setLabel] = useState(b.label);
  const [color, setColor] = useState(b.color);
  const [shortcut, setShortcut] = useState(b.shortcut);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Asset[]>([]);
  useEffect(() => {
    const t = setTimeout(() => {
      void client.cmd('asset.list', { q, limit: 6, kind: undefined }).then((r) => setRows(r.rows)).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="field-row">
        <label>Popis<input type="text" value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        <label>Skratka (napr. F1)
          <input type="text" value={shortcut} placeholder="stlač kláves"
            onKeyDown={(e) => { e.preventDefault(); if (e.key === 'Backspace') setShortcut(''); else if (!['Control', 'Shift', 'Alt'].includes(e.key)) setShortcut(normKey(e.nativeEvent)); }} readOnly />
        </label>
        <label>Farba<input type="color" value={color} onChange={(e) => setColor(e.target.value)} style={{ width: '100%', height: 'var(--touch)' }} /></label>
      </div>
      <label>Zvuk z knižnice<input type="search" value={q} placeholder="Hľadaj názov" onChange={(e) => setQ(e.target.value)} /></label>
      <div className="results">
        {rows.map((a) => (
          <div key={a.id} className="result" style={{ cursor: 'default' }}>
            <span>{a.title}<span className="muted">, {a.artist} ({formatMs(a.durationMs)})</span></span>
            <button className="btn small" onClick={() => client.run('jingle.setButton', { buttonId: b.id, assetId: a.id, label: label || a.title })}>Priradiť</button>
          </div>
        ))}
      </div>
      <div className="btnrow">
        <button className="btn primary" onClick={() => client.run('jingle.setButton', { buttonId: b.id, label, color, shortcut })}>Uložiť tlačidlo</button>
        <button className="btn" onClick={() => client.run('jingle.setButton', { buttonId: b.id, assetId: null, label: '' })}>Vyprázdniť</button>
      </div>
    </div>
  );
}

/* ---------- Detail položky ---------- */

function toLocalInput(ms: number | null): string {
  return ms == null ? '' : clockTime(ms);
}

function fromLocalInput(v: string): number | null {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v);
  if (!m) return null;
  const d = new Date();
  d.setHours(Number(m[1]), Number(m[2]), Number(m[3] ?? 0), 0);
  if (d.getTime() < Date.now() - 5000) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function ItemDetail({ item }: { item: PlaylistItem | null }) {
  const [asset, setAsset] = useState<Asset | null>(null);
  const allDevices = useStore((s) => s.clock?.outputDevices);
  const devices = (allDevices ?? []).filter((d) => d.id !== 'default' && d.id !== 'communications');
  const [fit, setFit] = useState<{ overrunMs: number; cutAtMs: number | null; tooShort: boolean; targetItemId: number } | null>(null);
  const assetId = item?.assetId ?? null;
  useEffect(() => {
    setAsset(null);
    setFit(null);
    if (assetId != null) void client.cmd('asset.get', { assetId }).then((r) => setAsset(r.asset)).catch(() => {});
  }, [assetId]);
  if (!item) return <div className="detail muted">Označ položku v playliste.</div>;

  const patch = (p: Record<string, unknown>) => client.run('playlist.update', { itemId: item.id, patch: p as never });
  return (
    <div className="detail">
      <div>
        <h2>{item.title}</h2>
        <p className="muted">{item.artist || KIND_SHORT[item.kind]}</p>
      </div>
      <dl>
        <dt>Dĺžka</dt><dd className="mono">{formatMs(item.effectiveMs)}</dd>
        {asset && <><dt>Typ</dt><dd>{KIND_SHORT[asset.kind]}</dd></>}
        {asset?.album && <><dt>Album</dt><dd>{asset.album}{asset.year ? `, ${asset.year}` : ''}</dd></>}
        {asset?.loudnessLufs != null && <><dt>Hlasitosť</dt><dd className="mono">{asset.loudnessLufs.toFixed(1)} LUFS, korekcia {((asset.gainDbAuto ?? 0) + (asset.gainDbManual ?? 0)).toFixed(1)} dB</dd></>}
        {asset?.markers.introEndMs != null && <><dt>Intro</dt><dd className="mono">{formatMs(asset.markers.introEndMs - asset.markers.cueInMs)}</dd></>}
      </dl>
      <div className="field-row">
        <label>Pevný čas
          <input type="time" step={1} value={toLocalInput(item.fixedTimeMs)} onChange={(e) => { const ms = fromLocalInput(e.target.value); if (ms) void patch({ fixedTimeMs: ms }); }} />
        </label>
        <label>Pevný čas je
          <select value={item.fixedPolicy} onChange={(e) => patch({ fixedPolicy: e.target.value })}>
            <option value="none">Žiadny</option>
            <option value="hard">Presný (správy)</option>
            <option value="soft">Najskôr o</option>
          </select>
        </label>
        <label>Prechod do položky (ms)
          <input type="number" min={0} max={30000} step={100} value={item.transition?.durationMs ?? ''} placeholder="podľa značiek"
            onChange={(e) => patch({ transition: e.target.value === '' ? null : { durationMs: Number(e.target.value), curve: item.transition?.curve ?? 'equal_power' } })} />
        </label>
        <label>Opakovania intra
          <input type="number" min={0} max={32} value={item.introLoops} disabled={!asset || asset.markers.loopStartMs == null}
            onChange={(e) => patch({ introLoops: Number(e.target.value) })} />
        </label>
        <label>Výstup
          <select value={item.output ?? ''} onChange={(e) => patch({ output: e.target.value || null })}>
            <option value="">Podľa profilu</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
      </div>
      <div className="btnrow">
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 'var(--touch)' }}>
          <input type="checkbox" checked={item.pauseAfter} style={{ width: '1.25rem', height: '1.25rem' }} onChange={(e) => patch({ pauseAfter: e.target.checked })} />
          Pauza po položke
        </label>
        {item.fixedTimeMs != null && (
          <button className="btn" onClick={async () => { const r = await client.run('playlist.fitSuggestion', { itemId: item.id }); setFit(r?.suggestion ?? null); }}>Navrhnúť skrátenie</button>
        )}
      </div>
      {fit && (
        <div>
          {fit.cutAtMs == null
            ? <p className="ok-text">Netreba skracovať, položka stíha{fit.overrunMs < 0 ? ` (ticho ${formatMs(-fit.overrunMs)})` : ''}.</p>
            : <>
                <p className={fit.tooShort ? 'err-text' : 'warn-text'}>
                  Predchádzajúca položka presahuje o {formatMs(fit.overrunMs)}. {fit.tooShort ? 'Skrátenie by bolo príliš krátke, radšej ju vynechaj.' : `Navrhnuté skrátenie na ${formatMs(fit.cutAtMs)}.`}
                </p>
                {!fit.tooShort && <button className="btn primary" onClick={() => { void client.run('playlist.applyFit', { itemId: fit.targetItemId, cutAtMs: fit.cutAtMs }); setFit(null); }}>Skrátiť</button>}
              </>}
        </div>
      )}
      {asset?.lyrics && (<div><h3>Text pesničky</h3><p className="lyrics">{asset.lyrics}</p></div>)}
    </div>
  );
}

/* ---------- Hľadanie v databáze ---------- */

export function SearchPanel({ afterItemId }: { afterItemId: number | null }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Asset[]>([]);
  const mainId = useStore((s) => s.clock?.mainPlaylistId ?? 1);
  const version = useStore((s) => s.libraryVersion);
  useEffect(() => {
    const t = setTimeout(() => {
      void client.cmd('asset.list', { q, limit: 100 }).then((r) => setRows(r.rows)).catch(() => {});
    }, 180);
    return () => clearTimeout(t);
  }, [q, version]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <div style={{ padding: '0.5rem' }}><input type="search" placeholder="Hľadaj interpreta, názov alebo album" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="results" style={{ overflow: 'auto', minHeight: 0 }}>
        {rows.map((a) => (
          <div key={a.id} className="result" draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-r9-asset', String(a.id)); }}>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <b>{a.title}</b><span className="muted">, {a.artist}</span>
              <span className="mono muted"> {formatMs(a.durationMs)}</span>
            </span>
            <button className="btn small" onClick={() => client.run('playlist.insert', { playlistId: mainId, assetId: a.id, afterItemId })}>Zaradiť</button>
          </div>
        ))}
        {rows.length === 0 && <p className="muted" style={{ padding: '1rem' }}>Nič sa nenašlo.</p>}
      </div>
    </div>
  );
}
