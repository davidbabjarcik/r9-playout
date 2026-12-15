import { useCallback, useEffect, useState } from 'react';
import { LINK_KINDS, LINK_LABELS, type Asset, type AssetLink, type Hook, type LinkKind, type MetaCandidate } from '@r9/protocol';
import { client } from '../net/client';
import { refreshCatalog } from '../net/catalog';
import { toast, useStore } from '../net/store';
import { formatMs } from '../ui/format';
import { TimeField } from '../ui/TimeField';

interface Props {
  asset: Asset;
  cursor: number;
  onAsset: (a: Asset) => void;
  play: (fromMs: number, opts?: { toMs?: number }) => void;
}

/** Kategória, hooky, linky, katalóg CD, online metadáta a obal. */
export function AssetExtras({ asset, cursor, onAsset, play }: Props) {
  const categories = useStore((s) => s.categories);
  const cds = useStore((s) => s.cds);
  const token = client.token;

  const [hooks, setHooks] = useState<Hook[]>([]);
  const [links, setLinks] = useState<AssetLink[]>([]);
  const [hookName, setHookName] = useState('');
  const [hookRange, setHookRange] = useState<{ start: number; end: number | null }>({ start: 0, end: null });
  const [linkKind, setLinkKind] = useState<LinkKind>('play_after');
  const [linkQ, setLinkQ] = useState('');
  const [linkRows, setLinkRows] = useState<Asset[]>([]);
  const [cdTrack, setCdTrack] = useState(asset.cdTrack == null ? '' : String(asset.cdTrack));
  const [cands, setCands] = useState<MetaCandidate[] | null>(null);
  const [busy, setBusy] = useState('');
  const [pickFields, setPickFields] = useState<Record<string, boolean>>({ title: true, artist: true, album: true, year: true, isrc: true });
  const [pickCover, setPickCover] = useState(true);

  const reload = useCallback(() => {
    void client.cmd('asset.extras', { assetId: asset.id }).then((r) => { setHooks(r.hooks); setLinks(r.links); }).catch(() => {});
  }, [asset.id]);
  useEffect(reload, [reload]);
  useEffect(() => {
    if (!linkQ) { setLinkRows([]); return; }
    const t = setTimeout(() => { void client.cmd('asset.list', { q: linkQ, limit: 6 }).then((r) => setLinkRows(r.rows.filter((x: Asset) => x.id !== asset.id))).catch(() => {}); }, 200);
    return () => clearTimeout(t);
  }, [linkQ, asset.id]);

  const lookup = async () => {
    setBusy('lookup');
    const r = await client.run('meta.lookup', { assetId: asset.id });
    setBusy('');
    if (r) { setCands(r.candidates); if (r.candidates.length === 0) toast('Nič sa nenašlo', 'info'); }
  };
  const applyCand = async (c: MetaCandidate) => {
    setBusy('apply');
    const fields = (Object.keys(pickFields) as ('title' | 'artist' | 'album' | 'year' | 'isrc')[]).filter((f) => pickFields[f]);
    const r = await client.run('meta.apply', { assetId: asset.id, candidate: c, fields, cover: pickCover });
    setBusy('');
    if (r) {
      onAsset(r.asset);
      toast(pickCover ? (r.coverFound ? 'Údaje a obal doplnené' : 'Údaje doplnené, obal sa nenašiel') : 'Údaje doplnené', 'info');
      setCands(null);
    }
  };

  const cdSel = asset.cdId ?? '';

  return (
    <div className="extras">
      <h3>Katalóg a doplnkové údaje</h3>

      <div className="field-row">
        <label>Kategória
          <select value={asset.categoryId ?? ''} onChange={async (e) => {
            const r = await client.run('asset.update', { assetId: asset.id, patch: { categoryId: e.target.value === '' ? null : Number(e.target.value) } });
            if (r) onAsset(r.asset);
          }}>
            <option value="">Bez kategórie</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>CD v katalógu
          <select value={cdSel} onChange={async (e) => {
            const r = await client.run('asset.setCd', { assetId: asset.id, cdId: e.target.value === '' ? null : Number(e.target.value), track: cdTrack ? Number(cdTrack) : null });
            if (r) { onAsset(r.asset); void refreshCatalog(); }
          }}>
            <option value="">Nie je na CD</option>
            {cds.map((c) => <option key={c.id} value={c.id}>{c.title}{c.shelfCode ? ` (${c.shelfCode})` : ''}</option>)}
          </select>
        </label>
        <label>Stopa na CD
          <input type="number" min={1} max={999} value={cdTrack} disabled={asset.cdId == null} onChange={(e) => setCdTrack(e.target.value)}
            onBlur={async () => {
              if (asset.cdId == null || String(asset.cdTrack ?? '') === cdTrack) return;
              const r = await client.run('asset.setCd', { assetId: asset.id, cdId: asset.cdId, track: cdTrack ? Number(cdTrack) : null });
              if (r) onAsset(r.asset);
            }} />
        </label>
      </div>

      <div className="subsection">
        <h4>Hooky</h4>
        {hooks.length === 0 && <p className="muted">Skladba nemá žiadny hook.</p>}
        {hooks.map((h) => (
          <div key={h.id} className="inline hook-row">
            <b>{h.name}</b>
            <span className="mono">{formatMs(h.startMs)} až {formatMs(h.endMs)}</span>
            <button className="btn small" onClick={() => play(h.startMs, { toMs: h.endMs })}>Počuť</button>
            <button className="btn small" onClick={async () => { if (await client.run('hook.delete', { id: h.id })) reload(); }}>Zmazať</button>
          </div>
        ))}
        <div className="inline hook-row">
          <input type="text" placeholder="Názov hooku" value={hookName} onChange={(e) => setHookName(e.target.value)} maxLength={60} />
          <label className="inline">Od <TimeField value={hookRange.start} nullable={false} max={asset.durationMs} onChange={(v) => setHookRange((x) => ({ ...x, start: v ?? 0 }))} /></label>
          <label className="inline">Do <TimeField value={hookRange.end} nullable max={asset.durationMs} onChange={(v) => setHookRange((x) => ({ ...x, end: v }))} /></label>
          <button className="btn small" onClick={() => setHookRange((x) => ({ ...x, start: cursor }))}>Začiatok na kurzor</button>
          <button className="btn small" onClick={() => setHookRange((x) => ({ ...x, end: cursor }))}>Koniec na kurzor</button>
          <button className="btn small primary" disabled={!hookName.trim() || hookRange.end == null}
            onClick={async () => { if (await client.run('hook.save', { assetId: asset.id, name: hookName.trim(), startMs: hookRange.start, endMs: hookRange.end as number })) { setHookName(''); reload(); } }}>
            Pridať hook
          </button>
        </div>
      </div>

      <div className="subsection">
        <h4>Linky</h4>
        {links.length === 0 && <p className="muted">Žiadne linky.</p>}
        {links.map((l) => (
          <div key={l.id} className="inline hook-row">
            <span className="muted">{LINK_LABELS[l.kind]}</span>
            <b>{l.targetTitle}</b><span className="muted">{l.targetArtist}</span>
            <button className="btn small" onClick={async () => { if (await client.run('link.remove', { id: l.id })) reload(); }}>Zrušiť</button>
          </div>
        ))}
        <div className="inline">
          <select value={linkKind} onChange={(e) => setLinkKind(e.target.value as LinkKind)} aria-label="Druh linku">
            {LINK_KINDS.map((k) => <option key={k} value={k}>{LINK_LABELS[k]}</option>)}
          </select>
          <input type="search" placeholder="Vyhľadaj cieľovú položku" value={linkQ} onChange={(e) => setLinkQ(e.target.value)} />
        </div>
        <div className="results">
          {linkRows.map((a) => (
            <div key={a.id} className="result" style={{ cursor: 'default' }}>
              <span>{a.title}<span className="muted">, {a.artist}</span></span>
              <button className="btn small" onClick={async () => { if (await client.run('link.add', { assetId: asset.id, kind: linkKind, targetId: a.id })) { setLinkQ(''); reload(); } }}>Prepojiť</button>
            </div>
          ))}
        </div>
      </div>

      <div className="subsection">
        <h4>Online údaje a obal</h4>
        <div className="cover-row">
          {asset.hasCover && <img className="cover" src={`/cover/${asset.id}?token=${token}&v=${asset.updatedAt}`} alt={`Obal: ${asset.title}`} width={120} height={120} />}
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="muted">Údaje sa hľadajú na MusicBrainz, obal v Cover Art Archive a text na lyrics.ovh. Na internet sa pošle iba interpret a názov skladby.</p>
            <div className="inline">
              <button className="btn" disabled={busy !== ''} onClick={() => void lookup()}>{busy === 'lookup' ? 'Hľadám' : 'Nájsť údaje'}</button>
              <button className="btn" disabled={busy !== ''} onClick={async () => {
                setBusy('lyrics');
                const r = await client.run('meta.lyrics', { assetId: asset.id });
                setBusy('');
                if (r?.found) { onAsset(r.asset); toast('Text doplnený. Skontroluj ho v poli Text pesničky a ulož údaje.', 'info'); } else if (r) toast('Text sa nenašiel', 'info');
              }}>{busy === 'lyrics' ? 'Hľadám' : 'Nájsť text'}</button>
            </div>
          </div>
        </div>
        {cands && cands.length > 0 && (
          <div className="cands">
            <div className="inline">
              <span className="muted">Prevziať polia:</span>
              {(['title', 'artist', 'album', 'year', 'isrc'] as const).map((f) => (
                <label key={f} className="inline"><input type="checkbox" checked={pickFields[f]} onChange={(e) => setPickFields((x) => ({ ...x, [f]: e.target.checked }))} />{{ title: 'Názov', artist: 'Interpret', album: 'Album', year: 'Rok', isrc: 'ISRC' }[f]}</label>
              ))}
              <label className="inline"><input type="checkbox" checked={pickCover} onChange={(e) => setPickCover(e.target.checked)} />Obal</label>
            </div>
            {cands.map((c) => (
              <div key={c.recordingId} className="result" style={{ cursor: 'default' }}>
                <span><b>{c.title}</b>, {c.artist}<span className="muted"> · {c.album}{c.year ? `, ${c.year}` : ''} · zhoda {c.score} %</span></span>
                <button className="btn small primary" disabled={busy !== ''} onClick={() => void applyCand(c)}>Použiť</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

