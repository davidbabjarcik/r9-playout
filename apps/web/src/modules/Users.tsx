import { useCallback, useEffect, useState } from 'react';
import { ROLES, ROLE_LABELS, type Role, type UserAccount } from '@r9/protocol';
import { client } from '../net/client';
import { toast, useStore } from '../net/store';
import { clockTime } from '../ui/format';

function MyAccount() {
  const [oldPin, setOldPin] = useState('');
  const [pin, setPin] = useState('');
  const ok = /^\d{4,12}$/.test(pin) && oldPin.length >= 4;
  return (
    <section className="panel">
      <h2>Môj účet</h2>
      <form className="row-form" onSubmit={async (e) => {
        e.preventDefault();
        const r = await client.run('user.setPin', { pin, oldPin });
        if (r?.token) { client.setToken(r.token); toast('PIN je zmenený', 'info'); setOldPin(''); setPin(''); }
      }}>
        <label>Terajší PIN<input type="password" inputMode="numeric" value={oldPin} onChange={(e) => setOldPin(e.target.value)} autoComplete="current-password" /></label>
        <label>Nový PIN (4 až 12 číslic)<input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="new-password" /></label>
        <button className="btn" type="submit" disabled={!ok}>Zmeniť PIN</button>
      </form>
    </section>
  );
}

function Connected() {
  const presence = useStore((s) => s.presence);
  return (
    <section className="panel">
      <h2>Pripojení</h2>
      <table className="tbl">
        <thead><tr><th>Používateľ</th><th>Rola</th><th>Klient</th><th>Od</th></tr></thead>
        <tbody>
          {presence.slice().sort((a, b) => a.since - b.since).map((p) => (
            <tr key={p.id}><td>{p.name}</td><td>{ROLE_LABELS[p.role]}</td><td className="muted">{p.client}</td><td className="mono">{clockTime(p.since)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Manage() {
  const me = useStore((s) => s.user);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<Role>('host');
  const [pinFor, setPinFor] = useState<number | null>(null);
  const [newPin, setNewPin] = useState('');

  const load = useCallback(async () => {
    const r = await client.run('user.list');
    if (r) setUsers(r.users);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const patch = async (id: number, p: { role?: Role; active?: boolean; name?: string }) => {
    if (await client.run('user.update', { userId: id, patch: p })) await load();
  };

  return (
    <section className="panel">
      <h2>Používatelia</h2>
      <table className="tbl">
        <thead><tr><th>Meno</th><th>Rola</th><th>Stav</th><th /></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} data-off={!u.active}>
              <td>{u.name}{u.id === me?.id && <span className="muted"> (ty)</span>}</td>
              <td>
                <select value={u.role} aria-label={`Rola ${u.name}`} onChange={(e) => void patch(u.id, { role: e.target.value as Role })}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              </td>
              <td>{u.active ? 'Aktívny' : 'Zablokovaný'}</td>
              <td><div className="actions">
                {pinFor === u.id ? (
                  <form className="inline" onSubmit={async (e) => {
                    e.preventDefault();
                    if (await client.run('user.setPin', { userId: u.id, pin: newPin })) { toast('PIN je nastavený', 'info'); setPinFor(null); setNewPin(''); }
                  }}>
                    <input type="password" inputMode="numeric" value={newPin} onChange={(e) => setNewPin(e.target.value)} placeholder="Nový PIN" autoFocus aria-label="Nový PIN" />
                    <button className="btn small primary" type="submit" disabled={!/^\d{4,12}$/.test(newPin)}>Nastaviť</button>
                    <button className="btn small" type="button" onClick={() => setPinFor(null)}>Zrušiť</button>
                  </form>
                ) : (
                  <>
                    <button className="btn small" onClick={() => { setPinFor(u.id); setNewPin(''); }}>Nastaviť PIN</button>
                    <button className="btn small" onClick={() => void patch(u.id, { active: !u.active })}>{u.active ? 'Zablokovať' : 'Odblokovať'}</button>
                  </>
                )}
              </div></td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Nový používateľ</h3>
      <form className="row-form" onSubmit={async (e) => {
        e.preventDefault();
        if (await client.run('user.create', { name, pin, role })) { setName(''); setPin(''); await load(); }
      }}>
        <label>Meno<input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
        <label>PIN<input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="new-password" /></label>
        <label>Rola
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        </label>
        <button className="btn" type="submit" disabled={name.trim().length < 2 || !/^\d{4,12}$/.test(pin)}>Pridať</button>
      </form>
    </section>
  );
}

export function UsersView() {
  const role = useStore((s) => s.user?.role);
  return (
    <div className="page">
      <MyAccount />
      <Connected />
      {role === 'admin' && <Manage />}
    </div>
  );
}
