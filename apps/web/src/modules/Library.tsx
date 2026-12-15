import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ASSET_KINDS, ASSET_KIND_LABELS, VOCALS, VOCAL_LABELS, type Vocal, type Asset, type AssetKind, type FilterNode, type Markers } from '@r9/protocol';
import { client } from '../net/client';
import { toast, useStore } from '../net/store';
import { formatMs } from '../ui/format';
import { invalidatePeaks } from '../ui/peaks';
import { preview } from '../ui/preview';
import { TimeField } from '../ui/TimeField';
import { AssetExtras } from './AssetExtras';
import { LibraryFilters } from './LibraryFilters';
import { Recorder } from './Recorder';
import { Wave, type View, type WaveMarker, type WaveRegion } from '../ui/Wave';

interface ImportRow { name: string; state: 'wait' | 'run' | 'ok' | 'err'; msg?: string }

export function Library() {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<AssetKind | ''>('');
  const [rows, setRows] = useState<Asset[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [imports, setImports] = useState<ImportRow[]>([]);
  const [importKind, setImportKind] = useState<AssetKind>('song');
  const [over, setOver] = useState(false);
  const [filter, setFilter] = useState<FilterNode | undefined>(undefined);
  const categories = useStore((s) => s.categories);
  const cds = useStore((s) => s.cds);
  const version = useStore((s) => s.libraryVersion);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    void client.cmd('asset.list', { q, kind: kind || undefined, filter, limit: 500 }).then((r) => { setRows(r.rows); setTotal(r.total); }).catch(() => {});
  }, [q, kind, filter]);
  useEffect(() => { const t = setTimeout(refresh, 150); return () => clearTimeout(t); }, [refresh, version]);

  const upload = async (files: File[]) => {
    const list = files.filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|flac|ogg|m4a|aac|opus|wma|aif|aiff)$/i.test(f.name));
    if (list.length === 0) return toast('Neboli vybrané žiadne zvukové súbory');
    setImports(list.map((f) => ({ name: f.name, state: 'wait' })));
    for (let i = 0; i < list.length; i++) {
      const f = list[i] as File;
      setImports((x) => x.map((r, j) => (j === i ? { ...r, state: 'run' } : r)));
      try {
        const res = await fetch('/upload', {
          method: 'POST',
          headers: { authorization: `Bearer ${client.token}`, 'x-filename': encodeURIComponent(f.name), 'x-kind': importKind },
          body: f,
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error?.message ?? 'Import zlyhal');
        setImports((x) => x.map((r, k) => (k === i ? { ...r, state: 'ok' } : r)));
      } catch (e) {
        setImports((x) => x.map((r, k) => (k === i ? { ...r, state: 'err', msg: e instanceof Error ? e.message : String(e) } : r)));
      }
    }
    refresh();
  };

  const sel = rows.find((r) => r.id === selected) ?? null;

  return (
    <div className="library">
      <section className="pane" aria-label="Zoznam knižnice">
        <div className="toolbar">
          <h2>Knižnica</h2>
          <input type="search" placeholder="Hľadaj interpreta, názov alebo album" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={kind} onChange={(e) => setKind(e.target.value as AssetKind | '')} aria-label="Typ položky">
            <option value="">Všetky typy</option>
            {ASSET_KINDS.map((k) => <option key={k} value={k}>{ASSET_KIND_LABELS[k]}</option>)}
          </select>
          <span className="muted">{total} položiek</span>
        </div>
        <LibraryFilters onChange={setFilter} />
        <Recorder />
        <div className="toolbar">
          <div
            className="drop"
            data-over={over}
            onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); void upload([...e.dataTransfer.files]); }}
          >
            Pusti sem zvukové súbory
          </div>
          <select value={importKind} onChange={(e) => setImportKind(e.target.value as AssetKind)} aria-label="Typ importovaných súborov">
            {ASSET_KINDS.map((k) => <option key={k} value={k}>Importovať ako: {ASSET_KIND_LABELS[k]}</option>)}
          </select>
          <button className="btn" onClick={() => fileInput.current?.click()}>Vybrať súbory</button>
          <input ref={fileInput} type="file" accept="audio/*" multiple hidden onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </div>
        {imports.length > 0 && (
          <div className="import-list">
            {imports.map((r, i) => (
              <div key={i} className={r.state === 'err' ? 'err-text' : r.state === 'ok' ? 'ok-text' : 'muted'}>
                {r.name}: {r.state === 'wait' ? 'čaká' : r.state === 'run' ? 'spracúvam (dekódovanie, hlasitosť, priebeh)' : r.state === 'ok' ? 'hotovo' : r.msg}
              </div>
            ))}
          </div>
        )}
        <div className="pane-body">
          <table className="table">
            <thead><tr><th>Typ</th><th>Interpret</th><th>Názov</th><th>Album</th><th className="num">Dĺžka</th><th className="num">Bitrate</th><th>Kategória</th><th>CD</th><th className="num">LUFS</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="row" data-sel={a.id === selected} onClick={() => setSelected(a.id)}>
                  <td>{ASSET_KIND_LABELS[a.kind]}</td>
                  <td className="cell-title">{a.artist}</td>
                  <td className="cell-title"><b>{a.title}</b></td>
                  <td className="cell-title">{a.album}</td>
                  <td className="num mono">{formatMs(a.durationMs)}</td>
                  <td className={`num mono ${a.bitrateKbps != null && a.bitrateKbps < 128 ? 'warn-text' : ''}`}>{a.bitrateKbps ?? ''}</td>
                  <td>{categories.find((c) => c.id === a.categoryId)?.name ?? ''}</td>
                  <td className="cell-title">{a.cdId != null ? `${cds.find((c) => c.id === a.cdId)?.title ?? ''}${a.cdTrack ? `, ${a.cdTrack}.` : ''}` : ''}</td>
                  <td className="num mono">{a.loudnessLufs?.toFixed(1) ?? ''}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={9} className="muted" style={{ padding: '2rem 1rem' }}>V knižnici zatiaľ nič nie je. Pusti sem súbory alebo použi Vybrať súbory.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      <section className="pane" aria-label="Úprava položky">
        {sel ? <AssetEditor key={sel.id} asset={sel} onDeleted={() => setSelected(null)} /> : <p className="muted" style={{ padding: '1.5rem' }}>Vyber položku v zozname.</p>}
      </section>
    </div>
  );
}

/* ---------- Editor položky a značiek ---------- */

type MarkerKey = 'cueInMs' | 'introEndMs' | 'outroStartMs' | 'mixStartMs' | 'mixEndMs' | 'loopStartMs' | 'loopEndMs';

const MARKER_DEFS: { key: MarkerKey; label: string; color: string; nullable: boolean; short: string }[] = [
  { key: 'cueInMs', label: 'Začiatok zvuku', color: 'oklch(0.8 0.15 150)', nullable: false, short: 'Štart' },
  { key: 'introEndMs', label: 'Koniec intra', color: 'oklch(0.8 0.12 250)', nullable: true, short: 'Intro' },
  { key: 'outroStartMs', label: 'Začiatok outra', color: 'oklch(0.82 0.14 75)', nullable: true, short: 'Outro' },
  { key: 'mixStartMs', label: 'Začiatok prechodu', color: 'oklch(0.8 0.15 330)', nullable: true, short: 'Mix od' },
  { key: 'mixEndMs', label: 'Koniec prechodu', color: 'oklch(0.8 0.15 330)', nullable: true, short: 'Mix do' },
  { key: 'loopStartMs', label: 'Začiatok slučky', color: 'oklch(0.8 0.12 200)', nullable: true, short: 'Slučka od' },
  { key: 'loopEndMs', label: 'Koniec slučky', color: 'oklch(0.8 0.12 200)', nullable: true, short: 'Slučka do' },
];

function AssetEditor({ asset: initial, onDeleted }: { asset: Asset; onDeleted: () => void }) {
  const [asset, setAsset] = useState(initial);
  const [meta, setMeta] = useState({
    kind: initial.kind, title: initial.title, artist: initial.artist, album: initial.album, genre: initial.genre,
    isrc: initial.isrc, composer: initial.composer, publisher: initial.publisher, advertiser: initial.advertiser,
    adAuthor: initial.adAuthor, lyrics: initial.lyrics, year: initial.year == null ? '' : String(initial.year),
    gainDbManual: initial.gainDbManual == null ? '' : String(initial.gainDbManual),
    tempoBpm: initial.tempoBpm == null ? '' : String(initial.tempoBpm), energy: initial.energy == null ? '' : String(initial.energy),
    vocal: initial.vocal as string, era: initial.era == null ? '' : String(initial.era), mood: initial.mood,
  });
  // po zmene zvonku (online údaje, kategória, CD) sa polia formulára načítajú nanovo
  useEffect(() => {
    setMeta({
      kind: asset.kind, title: asset.title, artist: asset.artist, album: asset.album, genre: asset.genre,
      isrc: asset.isrc, composer: asset.composer, publisher: asset.publisher, advertiser: asset.advertiser,
      adAuthor: asset.adAuthor, lyrics: asset.lyrics, year: asset.year == null ? '' : String(asset.year),
      gainDbManual: asset.gainDbManual == null ? '' : String(asset.gainDbManual),
      tempoBpm: asset.tempoBpm == null ? '' : String(asset.tempoBpm), energy: asset.energy == null ? '' : String(asset.energy),
      vocal: asset.vocal as string, era: asset.era == null ? '' : String(asset.era), mood: asset.mood,
    });
  }, [asset]);
  const [m, setM] = useState<Markers>(initial.markers);
  const [cursor, setCursor] = useState(initial.markers.cueInMs);
  const [view, setView] = useState<View>({ startMs: 0, spanMs: Math.max(1, initial.durationMs) });
  const [revision, setRevision] = useState(0);
  const [, force] = useState(0);
  const [nextPick, setNextPick] = useState<Asset | null>(null);
  const [pickQ, setPickQ] = useState('');
  const [pickRows, setPickRows] = useState<Asset[]>([]);
  const dur = asset.durationMs;

  useEffect(() => {
    preview.onStop = () => force((x) => x + 1);
    return () => { preview.stop(false); preview.onStop = () => {}; };
  }, []);
  useEffect(() => {
    if (!pickQ) { setPickRows([]); return; }
    const t = setTimeout(() => { void client.cmd('asset.list', { q: pickQ, limit: 6 }).then((r) => setPickRows(r.rows)).catch(() => {}); }, 200);
    return () => clearTimeout(t);
  }, [pickQ]);

  const dirtyMarkers = JSON.stringify(m) !== JSON.stringify(asset.markers);

  const markers: WaveMarker[] = useMemo(() => [
    ...MARKER_DEFS.flatMap((d) => (m[d.key] == null ? [] : [{ key: d.key, ms: m[d.key] as number, color: d.color, label: d.short }])),
    { key: 'cursor', ms: cursor, color: 'oklch(0.96 0.01 260)', label: 'Kurzor' },
  ], [m, cursor]);
  const regions: WaveRegion[] = useMemo(() => [
    ...(m.mixStartMs != null && m.mixEndMs != null ? [{ startMs: m.mixStartMs, endMs: m.mixEndMs, color: 'oklch(0.4 0.09 330 / 0.5)' }] : []),
    ...(m.loopStartMs != null && m.loopEndMs != null ? [{ startMs: m.loopStartMs, endMs: m.loopEndMs, color: 'oklch(0.4 0.07 200 / 0.5)' }] : []),
    ...(m.introEndMs != null ? [{ startMs: m.cueInMs, endMs: m.introEndMs, color: 'oklch(0.4 0.06 250 / 0.4)' }] : []),
  ], [m]);

  const getPos = useCallback(() => (preview.assetId === asset.id ? preview.positionMs() : null), [asset.id]);
  const setMarker = (key: MarkerKey, v: number | null) => setM((x) => ({ ...x, [key]: v }));
  const play = (from: number, opts?: Parameters<typeof preview.play>[2]) =>
    void preview.play(asset, from, opts).then(() => force((x) => x + 1)).catch((e) => toast(String(e)));

  const zoom = (anchor: number, factor: number) => setView((v) => {
    const span = Math.max(500, Math.min(dur, v.spanMs * factor));
    const rel = (anchor - v.startMs) / v.spanMs;
    const start = Math.max(0, Math.min(dur - span, anchor - rel * span));
    return { startMs: start, spanMs: span };
  });

  const saveMeta = async () => {
    const patch = {
      kind: meta.kind, title: meta.title, artist: meta.artist, album: meta.album, genre: meta.genre, isrc: meta.isrc,
      composer: meta.composer, publisher: meta.publisher, advertiser: meta.advertiser, adAuthor: meta.adAuthor, lyrics: meta.lyrics,
      year: meta.year === '' ? null : Number(meta.year),
      gainDbManual: meta.gainDbManual === '' ? null : Number(meta.gainDbManual),
      tempoBpm: meta.tempoBpm === '' ? null : Number(meta.tempoBpm),
      energy: meta.energy === '' ? null : Number(meta.energy),
      vocal: meta.vocal as Vocal, era: meta.era === '' ? null : Number(meta.era), mood: meta.mood,
    };
    const r = await client.run('asset.update', { assetId: asset.id, patch });
    if (r) { setAsset(r.asset); preview.invalidate(asset.id); toast('Uložené', 'info'); }
  };
  const saveMarkers = async () => {
    const r = await client.run('asset.markers.set', { assetId: asset.id, markers: m });
    if (r) { setAsset(r.asset); setM(r.asset.markers); toast('Značky uložené', 'info'); }
  };

  const effectiveGain = (asset.gainDbAuto ?? 0) + (meta.gainDbManual === '' ? 0 : Number(meta.gainDbManual) || 0);
  const isAd = meta.kind === 'ad';
  const text = (k: keyof typeof meta, label: string) => (
    <label>{label}<input type="text" value={meta[k]} onChange={(e) => setMeta({ ...meta, [k]: e.target.value })} /></label>
  );

  return (
    <div className="editor">
      <div>
        <h2>{asset.title}</h2>
        <p className="muted">{asset.artist} · {formatMs(dur)} · {asset.format}{asset.bitrateKbps ? `, ${asset.bitrateKbps} kbps` : ''}{asset.sampleRate ? `, ${asset.sampleRate} Hz` : ''}</p>
      </div>

      <Wave
        className="wave-big" assetId={asset.id} durationMs={dur} view={view} markers={markers} regions={regions} revision={revision}
        getPos={getPos} onSeek={(ms) => setCursor(Math.round(ms))}
        onMarkerDrag={(k, ms) => (k === 'cursor' ? setCursor(ms) : setMarker(k as MarkerKey, ms))} onWheelZoom={zoom}
      />
      <div className="btnrow">
        <button className="btn go" onClick={() => (preview.isPlaying() ? preview.stop() : play(cursor))}>{preview.isPlaying() ? 'Stop' : 'Prehrať od kurzora'}</button>
        <button className="btn" onClick={() => play(m.cueInMs, { toMs: m.introEndMs ?? m.cueInMs + 15000 })}>Prehrať intro</button>
        <button className="btn" onClick={() => play(Math.max(0, (m.outroStartMs ?? dur - 10000) - 3000))}>Prehrať koniec</button>
        <button className="btn" disabled={m.loopStartMs == null || m.loopEndMs == null} onClick={() => play(m.loopStartMs as number, { loop: { startMs: m.loopStartMs as number, endMs: m.loopEndMs as number } })}>Prehrať slučku</button>
        <button className="btn" onClick={() => setView({ startMs: 0, spanMs: dur })}>Celá skladba</button>
        <button className="btn" onClick={() => zoom(cursor, 0.4)}>Priblížiť</button>
      </div>

      <div className="markers">
        {MARKER_DEFS.map((d) => (
          <div key={d.key} className="marker">
            <label>{d.label}
              <TimeField value={m[d.key]} nullable={d.nullable} max={dur} onChange={(v) => setMarker(d.key, v)} />
            </label>
            <div className="btnrow" style={{ gridColumn: '1 / 3' }}>
              <button className="btn small" onClick={() => setMarker(d.key, cursor)}>Nastaviť na kurzor</button>
              <button className="btn small" disabled={m[d.key] == null} onClick={() => { const v = m[d.key] as number; setCursor(v); play(Math.max(0, v - 2000), { toMs: v + 3000 }); }}>Počuť</button>
              {d.nullable && <button className="btn small" disabled={m[d.key] == null} onClick={() => setMarker(d.key, null)}>Zrušiť</button>}
            </div>
          </div>
        ))}
        <label>Fade-in (ms)<input type="number" min={0} max={30000} step={50} value={m.fadeInMs} onChange={(e) => setM({ ...m, fadeInMs: Number(e.target.value) })} /></label>
        <label>Fade-out (ms)<input type="number" min={0} max={30000} step={50} value={m.fadeOutMs} onChange={(e) => setM({ ...m, fadeOutMs: Number(e.target.value) })} /></label>
        <label>Opakovania slučky v playliste<input type="number" min={0} max={32} value={m.loopDefaultCount} onChange={(e) => setM({ ...m, loopDefaultCount: Number(e.target.value) })} /></label>
      </div>
      <div className="btnrow">
        <button className="btn primary" disabled={!dirtyMarkers} onClick={saveMarkers}>Uložiť značky</button>
        <button className="btn" disabled={!dirtyMarkers} onClick={() => setM(asset.markers)}>Vrátiť zmeny</button>
      </div>

      <div style={{ display: 'grid', gap: 8 }}>
        <h3>Kontrola prechodu do ďalšej skladby</h3>
        <input type="search" placeholder="Vyhľadaj ďalšiu skladbu" value={pickQ} onChange={(e) => setPickQ(e.target.value)} />
        <div className="results">
          {pickRows.map((a) => (
            <div key={a.id} className="result" style={{ cursor: 'default' }}>
              <span>{a.title}<span className="muted">, {a.artist}</span></span>
              <button className="btn small" onClick={() => { setNextPick(a); setPickQ(''); }}>Vybrať</button>
            </div>
          ))}
        </div>
        <div className="btnrow" style={{ alignItems: 'center' }}>
          <button
            className="btn" disabled={!nextPick || dirtyMarkers}
            onClick={() => nextPick && void preview.playTransition(asset, nextPick).then(() => force((x) => x + 1)).catch((e) => toast(String(e)))}
          >
            Prehrať prechod{nextPick ? ` do: ${nextPick.title}` : ''}
          </button>
          {dirtyMarkers && <span className="warn-text">Najprv ulož značky</span>}
        </div>
      </div>

      <AssetExtras
        asset={asset} cursor={cursor} onAsset={setAsset}
        play={(from, opts) => play(from, opts)}
      />

      <div style={{ display: 'grid', gap: 10 }}>
        <h3>Údaje</h3>
        <div className="field-row">
          <label>Typ
            <select value={meta.kind} onChange={(e) => setMeta({ ...meta, kind: e.target.value as AssetKind })}>
              {ASSET_KINDS.map((k) => <option key={k} value={k}>{ASSET_KIND_LABELS[k]}</option>)}
            </select>
          </label>
          {text('artist', 'Interpret')}
          {text('title', 'Názov')}
          {text('album', 'Album')}
          <label>Rok<input type="number" value={meta.year} onChange={(e) => setMeta({ ...meta, year: e.target.value })} /></label>
          {text('genre', 'Žáner')}
          {text('isrc', 'ISRC')}
          {text('composer', 'Skladateľ')}
          {text('publisher', 'Vydavateľ')}
          <label>Tempo (BPM)<input type="number" min={30} max={300} value={meta.tempoBpm} onChange={(e) => setMeta({ ...meta, tempoBpm: e.target.value })} /></label>
          <label>Energia (1 až 5)
            <select value={meta.energy} onChange={(e) => setMeta({ ...meta, energy: e.target.value })}>
              <option value="">Nezadané</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label>Vokál
            <select value={meta.vocal} onChange={(e) => setMeta({ ...meta, vocal: e.target.value })}>
              <option value="">Nezadané</option>
              {VOCALS.map((v) => <option key={v} value={v}>{VOCAL_LABELS[v]}</option>)}
            </select>
          </label>
          <label>Obdobie (rok)<input type="number" min={1900} max={2090} value={meta.era} onChange={(e) => setMeta({ ...meta, era: e.target.value })} /></label>
          {text('mood', 'Nálada')}
          {isAd && text('advertiser', 'Zadávateľ')}
          {isAd && text('adAuthor', 'Autor reklamy')}
        </div>
        <label>Text pesničky<textarea rows={5} value={meta.lyrics} onChange={(e) => setMeta({ ...meta, lyrics: e.target.value })} /></label>
        <div className="field-row" style={{ alignItems: 'end' }}>
          <label>Hlasitosť podľa EBU R128
            <input type="text" readOnly value={asset.loudnessLufs == null ? 'nezmeraná' : `${asset.loudnessLufs.toFixed(1)} LUFS, automatická korekcia ${(asset.gainDbAuto ?? 0).toFixed(1)} dB`} />
          </label>
          <label>Ručná korekcia (dB), pripočíta sa k automatickej
            <input type="number" step={0.5} min={-30} max={30} value={meta.gainDbManual} onChange={(e) => setMeta({ ...meta, gainDbManual: e.target.value })} />
          </label>
          <p className="mono">Výsledná korekcia {effectiveGain.toFixed(1)} dB</p>
        </div>
        <div className="btnrow">
          <button className="btn primary" onClick={saveMeta}>Uložiť údaje</button>
          <button
            className="btn"
            onClick={async () => {
              const r = await client.run('asset.reanalyze', { assetId: asset.id });
              if (r) { setAsset(r.asset); invalidatePeaks(asset.id); preview.invalidate(asset.id); setRevision((x) => x + 1); toast('Hlasitosť prepočítaná', 'info'); }
            }}
          >
            Prepočítať hlasitosť
          </button>
          <button
            className="btn stop"
            onClick={async () => {
              if (confirm(`Odstrániť „${asset.title}“ z knižnice aj s hudobným súborom? Nedá sa to vrátiť.`)) {
                const r = await client.run('asset.delete', { assetId: asset.id });
                if (r) onDeleted();
              }
            }}
          >
            Odstrániť
          </button>
        </div>
      </div>
    </div>
  );
}
