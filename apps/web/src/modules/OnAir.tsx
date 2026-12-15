import { useCallback, useEffect, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps } from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { client } from '../net/client';
import { useStore } from '../net/store';
import { Players } from './Players';
import { Playlist } from './Playlist';
import { ClockBox, ItemDetail, JinglePanel, SearchPanel } from './Side';

const THEME = { name: 'r9', className: 'dockview-theme-r9' };

function PlayersPanel() { return <div className="dock-body"><Players /></div>; }
function PlaylistPanel() {
  const selected = useStore((s) => s.selectedItemId);
  return <div className="dock-body"><Playlist selectedId={selected} onSelect={(id) => useStore.setState({ selectedItemId: id })} /></div>;
}
function ClockPanel() { return <div className="dock-body"><ClockBox /></div>; }
function JinglesPanel() { return <div className="dock-body dock-scroll"><JinglePanel /></div>; }
function DetailPanel() {
  const items = useStore((s) => s.items);
  const selected = useStore((s) => s.selectedItemId);
  const item = items.find((x) => x.id === selected) ?? null;
  return <div className="dock-body dock-scroll"><ItemDetail item={item} /></div>;
}
function SearchPane() {
  const selected = useStore((s) => s.selectedItemId);
  return <div className="dock-body dock-scroll"><SearchPanel afterItemId={selected} /></div>;
}

const COMPONENTS: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  players: PlayersPanel, playlist: PlaylistPanel, clock: ClockPanel, jingles: JinglesPanel, detail: DetailPanel, search: SearchPane,
};

/** Predvolené rozloženie: prehrávače hore, dole playlist a vpravo hodiny, jingle panel a hľadanie. */
export function defaultLayout(api: DockviewApi) {
  api.clear();
  const players = api.addPanel({ id: 'players', component: 'players', title: 'Prehrávače' });
  const clock = api.addPanel({ id: 'clock', component: 'clock', title: 'Hodiny', position: { referencePanel: players, direction: 'right' } });
  const playlist = api.addPanel({ id: 'playlist', component: 'playlist', title: 'Playlist', position: { referencePanel: players, direction: 'below' } });
  const jingles = api.addPanel({ id: 'jingles', component: 'jingles', title: 'Jingle panel', position: { referencePanel: clock, direction: 'below' } });
  api.addPanel({ id: 'search', component: 'search', title: 'Hľadať', position: { referencePanel: jingles, direction: 'below' } });
  api.addPanel({ id: 'detail', component: 'detail', title: 'Detail položky', position: { referencePanel: 'search', direction: 'within' } });
  api.getPanel('search')?.api.setActive();
  const h = api.height || window.innerHeight - 130;
  players.group.api.setSize({ height: Math.round(h * 0.56) });
  clock.group.api.setSize({ width: 380, height: 265 });
  jingles.group.api.setSize({ height: 290 });
  void playlist;
}

export function OnAir() {
  const user = useStore((s) => s.user);
  const profiles = useStore((s) => s.profiles);
  const apiRef = useRef<DockviewApi | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const active = profiles.find((p) => p.active) ?? null;
  const localKey = `r9.layout.${user?.id}`;

  const apply = useCallback((layout: unknown | null) => {
    const api = apiRef.current;
    if (!api) return;
    try {
      if (layout) api.fromJSON(layout as never);
      else defaultLayout(api);
    } catch {
      defaultLayout(api);
    }
  }, []);

  const onReady = (e: DockviewReadyEvent) => {
    apiRef.current = e.api;
    const stored = localStorage.getItem(localKey);
    apply(stored ? JSON.parse(stored) : null);
    e.api.onDidLayoutChange(() => {
      try { localStorage.setItem(localKey, JSON.stringify(e.api.toJSON())); } catch { /* plné úložisko */ }
    });
    // aktívny profil prebije miestnu kópiu, hneď ako dorazí zo servera
    void client.cmd('profile.list').then((r) => {
      useStore.setState({ profiles: r.profiles });
      const a = (r.profiles as typeof profiles).find((p) => p.active);
      if (a?.layout) apply(a.layout);
    }).catch(() => undefined);
  };

  useEffect(() => () => { apiRef.current = null; }, []);

  const choose = async (v: string) => {
    if (v === 'default') {
      await client.run('profile.activate', { id: null });
      apply(null);
    } else {
      const p = profiles.find((x) => String(x.id) === v);
      if (!p) return;
      await client.run('profile.activate', { id: p.id });
      apply(p.layout);
    }
    const r = await client.run('profile.list');
    if (r) useStore.setState({ profiles: r.profiles });
  };

  const save = async (n: string, id?: number) => {
    const api = apiRef.current;
    if (!api) return;
    const r = await client.run('profile.save', { id, name: n, layout: api.toJSON() });
    if (!r) return;
    await client.run('profile.activate', { id: r.profile.id });
    const l = await client.run('profile.list');
    if (l) useStore.setState({ profiles: l.profiles });
  };

  const remove = async () => {
    if (!active) return;
    await client.run('profile.delete', { id: active.id });
    const l = await client.run('profile.list');
    if (l) useStore.setState({ profiles: l.profiles });
  };

  const popout = () => {
    const api = apiRef.current;
    const g = api?.activeGroup;
    if (api && g) void api.addPopoutGroup(g, { popoutUrl: '/popout.html' });
  };

  return (
    <div className="onair-dock">
      <div className="dock-toolbar">
        <label className="inline">Rozloženie
          <select value={active ? String(active.id) : 'default'} onChange={(e) => void choose(e.target.value)}>
            <option value="default">Predvolené</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {active && <button className="btn small" onClick={() => void save(active.name, active.id)}>Uložiť zmeny</button>}
        {!naming && <button className="btn small" onClick={() => { setName(''); setNaming(true); }}>Uložiť ako nové</button>}
        {naming && (
          <form className="inline" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { void save(name.trim()); setNaming(false); } }}>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Názov rozloženia" autoFocus maxLength={40} />
            <button className="btn small primary" type="submit" disabled={!name.trim()}>Uložiť</button>
            <button className="btn small" type="button" onClick={() => setNaming(false)}>Zrušiť</button>
          </form>
        )}
        {active && <button className="btn small" onClick={() => void remove()}>Zmazať rozloženie</button>}
        <button className="btn small" onClick={() => { void client.run('profile.activate', { id: null }); apply(null); }}>Obnoviť predvolené</button>
        <button className="btn small" onClick={popout} title="Presunie aktívny panel do samostatného okna, napríklad na druhý monitor">Panel do nového okna</button>
      </div>
      <div className="dock-host">
        <DockviewReact components={COMPONENTS} onReady={onReady} theme={THEME} />
      </div>
    </div>
  );
}
