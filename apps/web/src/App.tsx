import { useEffect, useState } from 'react';
import { ROLE_LABELS, roleIn } from '@r9/protocol';
import { client } from './net/client';
import { useStore } from './net/store';
import { Login } from './modules/Login';
import { OnAir } from './modules/OnAir';
import { Library } from './modules/Library';
import { SettingsView } from './modules/Settings';
import { AsRunView } from './modules/AsRun';
import { Tv } from './modules/Tv';
import { UsersView } from './modules/Users';
import { HistoryView } from './modules/History';
import { CatalogView } from './modules/Catalog';
import { PlannerView } from './modules/Planner';
import { ProgramView } from './modules/Program';

type Tab = 'onair' | 'library' | 'catalog' | 'planner' | 'program' | 'asrun' | 'history' | 'users' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'onair', label: 'Vysielanie' },
  { id: 'library', label: 'Knižnica' },
  { id: 'catalog', label: 'Katalóg' },
  { id: 'planner', label: 'Plánovanie' },
  { id: 'program', label: 'Program' },
  { id: 'asrun', label: 'As-run' },
  { id: 'history', label: 'História' },
  { id: 'users', label: 'Používatelia' },
  { id: 'settings', label: 'Nastavenia' },
];

export function App() {
  const conn = useStore((s) => s.conn);
  const user = useStore((s) => s.user);
  const clock = useStore((s) => s.clock);
  const toast = useStore((s) => s.toast);
  const rtt = useStore((s) => s.rtt);
  const [tab, setTab] = useState<Tab>('onair');

  useEffect(() => {
    document.title = clock?.onAir ? 'R9 Playout (na vzduchu)' : 'R9 Playout';
  }, [clock?.onAir]);

  if (conn === 'connecting' && !user) return <div className="login"><p className="muted">Pripájam sa k enginu...</p></div>;
  if (conn === 'login' || !user) return <Login />;
  if (location.hash === '#/tv') return <Tv />;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><img src="/favicon.svg" alt="" width="28" height="28" />R9 Playout</div>
        <nav className="tabs" role="tablist">
          {TABS.filter((t) => t.id !== 'history' || roleIn(user.role, 'history')).map((t) => (
            <button key={t.id} className="tab" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </nav>
        <div className="spacer" />
        <div className="conn" data-bad={conn !== 'online'}>
          {conn === 'online' ? `Spojenie ${Math.round(rtt)} ms` : 'Spojenie prerušené, obnovujem'}
        </div>
        <div className="onair" data-on={clock?.onAir ?? false}>{clock?.onAir ? 'ON AIR' : 'MIMO VYSIELANIA'}</div>
        <div className="user">{user.name}, {ROLE_LABELS[user.role]}</div>
        <a className="btn small" href="/#/tv" target="_blank" rel="noreferrer">Obrazovka pre TV</a>
        <button className="btn small" onClick={() => client.logout()}>Odhlásiť</button>
      </header>
      <main style={{ minHeight: 0 }}>
        {tab === 'onair' && <OnAir />}
        {tab === 'library' && <Library />}
        {tab === 'catalog' && <CatalogView />}
        {tab === 'planner' && <PlannerView />}
        {tab === 'program' && <ProgramView />}
        {tab === 'asrun' && <AsRunView />}
        {tab === 'history' && <HistoryView />}
        {tab === 'users' && <UsersView />}
        {tab === 'settings' && <SettingsView />}
      </main>
      {toast && <div className="toast" data-kind={toast.kind} role="alert">{toast.text}</div>}
    </div>
  );
}
