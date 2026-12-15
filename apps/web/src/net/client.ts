import { PROTOCOL_VERSION, type ClientMessage, type CommandArgsOf, type CommandName, type ServerMessage } from '@r9/protocol';
import { refreshCatalog } from './catalog';
import { applyOps, applySnapshot, recordSample, toast, useStore } from './store';

const TOKEN_KEY = 'r9.token';

type Pending = { res: (v: unknown) => void; rej: (e: Error) => void };

class Client {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private revs = new Map<string, number>();
  private n = 0;
  private retry = 0;
  private pingTimer: number | null = null;
  private pingSent = new Map<number, number>();
  token: string | null = localStorage.getItem(TOKEN_KEY);

  connect() {
    useStore.setState({ conn: 'connecting' });
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.raw({ t: 'hello', proto: PROTOCOL_VERSION, client: 'web', name: navigator.userAgent.slice(0, 60) });
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(String(e.data)) as ServerMessage);
    ws.onclose = () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.revs.clear();
      for (const p of this.pending.values()) p.rej(new Error('Spojenie so serverom sa prerušilo'));
      this.pending.clear();
      useStore.setState({ conn: 'offline' });
      const delay = Math.min(5000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  private raw(m: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  login(user: string, pin: string) {
    useStore.setState({ loginError: '' });
    this.raw({ t: 'auth', user, pin });
  }

  setToken(t: string) {
    this.token = t;
    localStorage.setItem(TOKEN_KEY, t);
  }

  logout() {
    localStorage.removeItem(TOKEN_KEY);
    this.token = null;
    useStore.setState({ user: null, conn: 'login' });
    this.ws?.close();
  }

  private onMessage(m: ServerMessage) {
    switch (m.t) {
      case 'hello.ok':
        useStore.setState({ needsSetup: m.needsSetup });
        if (this.token) this.raw({ t: 'auth', token: this.token });
        else useStore.setState({ conn: 'login' });
        break;
      case 'authfail':
        if (this.token) {
          localStorage.removeItem(TOKEN_KEY);
          this.token = null;
        }
        useStore.setState({ conn: 'login', loginError: m.message });
        break;
      case 'welcome':
        this.token = m.token;
        localStorage.setItem(TOKEN_KEY, m.token);
        useStore.setState({ user: m.user, conn: 'online', loginError: '' });
        this.raw({ t: 'sub', topics: ['players', 'clock', 'jingles', 'asrun', 'playlist:1', 'library', 'users', 'record'] });
        void refreshCatalog();
        void this.cmd('profile.list').then((r) => useStore.setState({ profiles: r.profiles })).catch(() => undefined);
        this.startSync();
        break;
      case 'sys.pong': {
        const c1 = Date.now();
        recordSample({ c0: m.c0, s: m.s, c1 });
        break;
      }
      case 'snap':
        this.revs.set(m.topic, m.rev);
        applySnapshot(m.topic, m.rows as Record<string, unknown[]>);
        break;
      case 'evt': {
        const last = this.revs.get(m.topic);
        if (last !== undefined && m.rev !== last + 1) {
          this.raw({ t: 'resync', topic: m.topic });
          break;
        }
        this.revs.set(m.topic, m.rev);
        applyOps(m.topic, m.ops);
        break;
      }
      case 'ack': {
        const p = this.pending.get(m.id);
        if (!p) break;
        this.pending.delete(m.id);
        if (m.ok) p.res(m.result);
        else p.rej(new Error(m.error.message));
        break;
      }
    }
  }

  private startSync() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    let burst = 0;
    const ping = () => this.raw({ t: 'sys.ping', c0: Date.now() });
    // pri pripojení rýchla séria meraní, potom pomalé udržiavanie
    const fast = setInterval(() => { ping(); if (++burst >= 8) clearInterval(fast); }, 150);
    this.pingTimer = window.setInterval(ping, 10_000);
  }

  cmd<N extends CommandName>(name: N, args?: CommandArgsOf<N>): Promise<any> {
    const id = `c${++this.n}`;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.raw({ t: 'cmd', id, name, args });
    });
  }

  /** Príkaz s chybou zobrazenou ako hláška, pre tlačidlá. */
  async run<N extends CommandName>(name: N, args?: CommandArgsOf<N>): Promise<any | undefined> {
    try {
      return await this.cmd(name, args);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  }
}

export const client = new Client();
