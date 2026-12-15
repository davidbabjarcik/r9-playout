import { SmtpSettings } from './Program';
import { useEffect, useState } from 'react';
import { PLAYER_IDS, type MidiBinding, type PlayerId, type Settings } from '@r9/protocol';
import { client } from '../net/client';
import { toast, useStore } from '../net/store';

const ACTIONS: { id: MidiBinding['action']; label: string }[] = [
  { id: 'start', label: 'Štart (fader otvorený)' },
  { id: 'stop', label: 'Stop' },
  { id: 'cueNext', label: 'Načítať ďalšiu' },
];

const checkRow = { display: 'flex', gap: 10, alignItems: 'center', minHeight: 'var(--touch)', fontSize: 'var(--fs-m)' } as const;
const checkBox = { width: '1.25rem', height: '1.25rem' } as const;



export function SettingsView() {
  const clock = useStore((s) => s.clock);
  const user = useStore((s) => s.user);
  const [urls, setUrls] = useState<string[]>([]);
  const [file, setFile] = useState('');
  const isAdmin = user?.role === 'admin';
  const s = clock?.settings;

  useEffect(() => { void fetch('/api/info').then((r) => r.json()).then((j) => setUrls(j.urls ?? [])).catch(() => {}); }, []);
  useEffect(() => { if (s) setFile(s.nowPlayingFile); }, [s?.nowPlayingFile]);

  if (!clock || !s) return <div className="page muted">Načítavam</div>;
  const set = (patch: Partial<Settings>) => client.run('settings.set', { patch: patch as Record<string, unknown> });
  // systémové zástupné záznamy („Default“, „Communications“) sa nahrádzajú voľbou „Predvolené zariadenie“
  const dev = clock.outputDevices.filter((d) => d.id !== 'default' && d.id !== 'communications');

  return (
    <div className="page">
      {!isAdmin && <p className="warn-text">Nastavenia môže meniť iba administrátor.</p>}

      <section className="section">
        <h2>Výstup zvuku</h2>
        <div className="btnrow" style={{ alignItems: 'center' }}>
          <div className="seg" role="group" aria-label="Režim výstupu">
            <button aria-pressed={s.outputMode === 'mix'} disabled={!isAdmin} onClick={() => client.run('onair.setOutputMode', { outputMode: 'mix' })}>Mix do jedného výstupu</button>
            <button aria-pressed={s.outputMode === 'separate'} disabled={!isAdmin} onClick={() => client.run('onair.setOutputMode', { outputMode: 'separate' })}>Samostatné výstupy</button>
          </div>
          <span className="muted">{s.outputMode === 'mix' ? 'Engine mixuje prechody sám podľa značiek.' : 'Každý prehrávač ide na svoj kanál pultu, funguje fader start.'}</span>
        </div>
        <div className="field-row">
          <label>Hlavný výstup
            <select disabled={!isAdmin} value={s.deviceDefault} onChange={(e) => set({ deviceDefault: e.target.value })}>
              <option value="default">Predvolené zariadenie systému</option>
              {dev.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </label>
          {s.outputMode === 'separate' && PLAYER_IDS.map((p) => (
            <label key={p}>Prehrávač {p}
              <select disabled={!isAdmin} value={s.deviceByPlayer[p] ?? ''} onChange={(e) => set({ deviceByPlayer: { ...s.deviceByPlayer, [p]: e.target.value } })}>
                <option value="">Ako hlavný výstup</option>
                {dev.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </label>
          ))}
        </div>
        {dev.length === 0 && <p className="muted">Zoznam výstupov dodáva štúdiové PC. Ak je prázdny, engine beží bez zvuku (vývojový režim).</p>}
        <div className="field-row">
          <label>Cieľová hlasitosť (LUFS)
            <input type="number" min={-40} max={-6} step={0.5} disabled={!isAdmin} defaultValue={s.targetLufs} onBlur={(e) => set({ targetLufs: Number(e.target.value) })} />
          </label>
        </div>
        <label style={checkRow}>
          <input type="checkbox" style={checkBox} disabled={!isAdmin} checked={s.autoFit} onChange={(e) => set({ autoFit: e.target.checked })} />
          Automaticky skracovať poslednú položku pred presným pevným časom
        </label>
      </section>

      <section className="section">
        <h2>Fader start</h2>
        <div className="field-row">
          <label>Vstup MIDI
            <select disabled={!isAdmin} value={s.midiInputId} onChange={(e) => set({ midiInputId: e.target.value })}>
              <option value="">Všetky vstupy</option>
              {clock.midiInputs.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        </div>
        {clock.midiInputs.length === 0 && <p className="muted">Nie je pripojené žiadne zariadenie MIDI (napríklad Arduino ako USB MIDI).</p>}
        <label style={checkRow}>
          <input type="checkbox" style={checkBox} disabled={!isAdmin} checked={s.stopOnFaderClose} onChange={(e) => set({ stopOnFaderClose: e.target.checked })} />
          Pri zatvorení fadera zastaviť prehrávač a načítať ďalšiu položku
        </label>
        {clock.learning && (
          <p className="warn-text" role="status">
            Čakám na signál pre prehrávač {clock.learning.player}, akcia: {ACTIONS.find((a) => a.id === clock.learning?.action)?.label}. Otvor fader alebo stlač tlačidlo.
            {' '}<button className="btn small" onClick={() => client.run('midi.learn.cancel')}>Zrušiť</button>
          </p>
        )}
        <div className="bindings">
          {PLAYER_IDS.map((p: PlayerId) => (
            <div key={p} className="bindrow">
              <h3>Prehrávač {p}</h3>
              {ACTIONS.map((a) => {
                const b = s.midiBindings.find((x) => x.player === p && x.action === a.id);
                const idx = b ? s.midiBindings.indexOf(b) : -1;
                const learning = clock.learning?.player === p && clock.learning.action === a.id;
                return (
                  <div key={a.id} style={{ display: 'grid', gap: 4 }}>
                    <span className="muted">{a.label}</span>
                    <div className="btnrow" style={{ alignItems: 'center' }}>
                      <button className="btn small" disabled={!isAdmin} aria-pressed={learning} onClick={() => client.run('midi.learn.start', { player: p, action: a.id })}>
                        {learning ? 'Čakám' : 'MIDI learn'}
                      </button>
                      <span className="mono">{b ? b.trigger : 'nepriradené'}</span>
                      {b && <button className="btn small" disabled={!isAdmin} onClick={() => client.run('midi.bindings.remove', { index: idx })}>Zrušiť</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <h2>Now playing</h2>
        <p className="muted">Aktuálna skladba je dostupná ako JSON na adrese /api/now-playing a ako text na /api/now-playing.txt (RDS, stream, web).</p>
        <div className="field-row">
          <label>Textový súbor na zápis aktuálnej skladby
            <input type="text" disabled={!isAdmin} value={file} placeholder="napríklad C:\vysielanie\nowplaying.txt" onChange={(e) => setFile(e.target.value)} />
          </label>
        </div>
        <div className="btnrow"><button className="btn primary" disabled={!isAdmin || file === s.nowPlayingFile} onClick={() => set({ nowPlayingFile: file })}>Uložiť cestu</button></div>
      </section>

      <section className="section">
        <h2>Pripojenie klientov</h2>
        <p className="muted">Ostatné počítače v štúdiu otvoria v prehliadači jednu z týchto adries:</p>
        {urls.length ? urls.map((u) => <p key={u} className="mono">{u}</p>) : <p className="muted">Adresy nie sú známe (engine beží bez Electronu).</p>}
        <button
          className="btn small" style={{ width: 'fit-content' }} disabled={!urls.length}
          onClick={() => { navigator.clipboard?.writeText(urls.join('\n')).then(() => toast('Skopírované', 'info')).catch(() => {}); }}
        >
          Kopírovať adresy
        </button>
      </section>

      {isAdmin && <SmtpSettings />}

      <section className="section">
        <h2>O aplikácii</h2>
        <p>R9 Playout, vysielací systém študentského Rádia 9.</p>
        <p className="credit">Made by Lampa for Radio9 2026</p>
      </section>
    </div>
  );
}
