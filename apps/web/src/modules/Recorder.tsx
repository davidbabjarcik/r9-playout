import { useEffect, useState } from 'react';
import { ASSET_KINDS, ASSET_KIND_LABELS, type AssetKind } from '@r9/protocol';
import { client } from '../net/client';
import { toast, useStore } from '../net/store';
import { useNow } from '../ui/hooks';
import { formatMs } from '../ui/format';

/** Nahrávanie zo vstupu zvukovej karty; hotová nahrávka sa uloží do knižnice. */
export function Recorder() {
  const rec = useStore((s) => s.recording);
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([]);
  const [device, setDevice] = useState('');
  const [kind, setKind] = useState<AssetKind>('voice');
  const [title, setTitle] = useState('');
  const now = useNow(500);

  useEffect(() => {
    if (!open || devices.length) return;
    void client.run('record.devices').then((r) => {
      if (!r) return;
      setDevices(r.devices);
      if (r.devices[0]) setDevice((d) => d || r.devices[0].id);
    });
  }, [open, devices.length]);

  const recording = rec.state === 'recording';
  const saving = rec.state === 'saving';

  return (
    <div className="recorder">
      <div className="toolbar">
        <button className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {recording ? 'Nahrávanie beží' : 'Nahrať zo vstupu'}
        </button>
        {recording && rec.startedAt && <span className="rec-time mono" role="status">{formatMs(Math.max(0, now - rec.startedAt))} nahráva sa</span>}
        {saving && <span className="muted" role="status">Ukladám nahrávku do knižnice</span>}
      </div>
      {rec.error && <p className="err-text" role="alert">Nahrávanie sa zastavilo: {rec.error}</p>}
      {open && (
        <div className="filter-editor">
          <div className="inline">
            <label>Vstup
              <select value={device} disabled={recording || saving} onChange={(e) => setDevice(e.target.value)}>
                {devices.length === 0 && <option value="">Nenašiel sa žiadny vstup</option>}
                {devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </label>
            <label>Uložiť ako
              <select value={kind} disabled={recording || saving} onChange={(e) => setKind(e.target.value as AssetKind)}>
                {ASSET_KINDS.map((k) => <option key={k} value={k}>{ASSET_KIND_LABELS[k]}</option>)}
              </select>
            </label>
            <label>Názov (nepovinný)
              <input type="text" value={title} disabled={saving} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
            </label>
          </div>
          <div className="inline">
            {!recording
              ? <button className="btn go" disabled={!device || saving} onClick={() => void client.run('record.start', { device, kind })}>Začať nahrávať</button>
              : <button className="btn stop" onClick={async () => {
                  const r = await client.run('record.stop', { title: title.trim() || undefined });
                  if (r) { toast(`Nahrávka uložená: ${r.asset.title}`, 'info'); setTitle(''); }
                }}>Ukončiť a uložiť</button>}
          </div>
        </div>
      )}
    </div>
  );
}
