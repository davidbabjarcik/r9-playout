import { useState } from 'react';
import { client } from '../net/client';
import { useStore } from '../net/store';

export function Login() {
  const needsSetup = useStore((s) => s.needsSetup);
  const error = useStore((s) => s.loginError);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  return (
    <div className="login">
      <form onSubmit={(e) => { e.preventDefault(); client.login(name, pin); }}>
        <h1><img src="/favicon.svg" alt="" width="40" height="40" /> R9 Playout</h1>
        {needsSetup && <p className="warn-text">Prvé spustenie: zvoľ meno a PIN administrátora. Tento účet bude spravovať ostatných.</p>}
        <label>Meno
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="username" />
        </label>
        <label>PIN (4 až 12 číslic)
          <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="err-text" role="alert">{error}</p>}
        <button className="btn primary" type="submit" disabled={name.trim().length < 2 || pin.length < 4}>
          {needsSetup ? 'Vytvoriť administrátora' : 'Prihlásiť'}
        </button>
      </form>
      <p className="credit">Made by Lampa for Radio9 2026</p>
    </div>
  );
}
