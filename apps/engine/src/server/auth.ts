import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { ROLES, type Role, type UserAccount, type UserInfo } from '@r9/protocol';
import type { Db } from '../db/db';
import { AppError } from '../services/library';

const MAX_FAILS = 5;
const LOCK_MS = 60_000;

function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(pin, salt, 32);
  return `${salt.toString('hex')}:${h.toString('hex')}`;
}

function checkPin(pin: string, stored: string): boolean {
  const [s, h] = stored.split(':');
  if (!s || !h) return false;
  const calc = scryptSync(pin, Buffer.from(s, 'hex'), 32);
  const want = Buffer.from(h, 'hex');
  return calc.length === want.length && timingSafeEqual(calc, want);
}

const tokenHash = (t: string) => createHash('sha256').update(t).digest('hex');

export class AuthService {
  private fails = new Map<string, { n: number; until: number }>();
  constructor(private db: Db) {}

  needsSetup(): boolean {
    return Number(this.db.get<{ c: number }>('SELECT COUNT(*) c FROM users')?.c) === 0;
  }

  createUser(name: string, pin: string, role: Role, actorId: number | null): UserInfo {
    if (!ROLES.includes(role)) throw new AppError('BAD_REQUEST', 'Neznáma rola');
    if (!/^\d{4,12}$/.test(pin)) throw new AppError('BAD_REQUEST', 'PIN má mať 4 až 12 číslic');
    if (name.trim().length < 2) throw new AppError('BAD_REQUEST', 'Meno je príliš krátke');
    try {
      const r = this.db.run('INSERT INTO users (name, pin_hash, role, created_at) VALUES (?,?,?,?)', name.trim(), hashPin(pin), role, Date.now());
      this.db.logChange(actorId, 'user', r.lastId, 'create', null, null, `${name.trim()} (${role})`);
      return { id: r.lastId, name: name.trim(), role };
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', 'Používateľ s týmto menom už existuje');
      throw e;
    }
  }

  /** Prihlásenie menom a PIN-om. Pri prvom spustení vznikne administrátor. */
  login(name: string, pin: string, ip: string): { user: UserInfo; token: string } {
    const key = `${name.toLowerCase()}|${ip}`;
    const f = this.fails.get(key);
    if (f && f.n >= MAX_FAILS && f.until > Date.now()) {
      throw new AppError('LOCKED', `Príliš veľa pokusov, skús znova o ${Math.ceil((f.until - Date.now()) / 1000)} s`);
    }
    let user: UserInfo | null = null;
    if (this.needsSetup()) {
      user = this.createUser(name, pin, 'admin', null);
    } else {
      const r = this.db.get<{ id: number; name: string; pin_hash: string; role: Role; active: number }>('SELECT * FROM users WHERE name = ?', name.trim());
      if (r && r.active === 1 && checkPin(pin, r.pin_hash)) user = { id: r.id, name: r.name, role: r.role };
    }
    if (!user) {
      const n = (f && f.until > Date.now() ? f.n : 0) + 1;
      this.fails.set(key, { n, until: Date.now() + LOCK_MS });
      throw new AppError('UNAUTHORIZED', 'Nesprávne meno alebo PIN');
    }
    this.fails.delete(key);
    return { user, token: this.newToken(user.id) };
  }

  private newToken(userId: number): string {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    this.db.run('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at) VALUES (?,?,?,?)', tokenHash(token), userId, now, now);
    return token;
  }

  byToken(token: string): UserInfo | null {
    const r = this.db.get<{ id: number; name: string; role: Role; active: number }>(
      'SELECT u.id, u.name, u.role, u.active FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
      tokenHash(token),
    );
    if (!r || r.active !== 1) return null;
    return { id: r.id, name: r.name, role: r.role };
  }

  /** Aktuálny stav účtu; null, ak je zablokovaný alebo zmazaný. */
  byId(id: number): UserInfo | null {
    const r = this.db.get<{ id: number; name: string; role: Role; active: number }>('SELECT id, name, role, active FROM users WHERE id = ?', id);
    return r && r.active === 1 ? { id: r.id, name: r.name, role: r.role } : null;
  }

  list(): UserAccount[] {
    return this.db
      .all<{ id: number; name: string; role: Role; active: number; created_at: number }>('SELECT id, name, role, active, created_at FROM users ORDER BY name')
      .map((r) => ({ id: r.id, name: r.name, role: r.role, active: r.active === 1, createdAt: r.created_at }));
  }

  private activeAdmins(exceptId?: number): number {
    return Number(this.db.get<{ c: number }>("SELECT COUNT(*) c FROM users WHERE role = 'admin' AND active = 1 AND id != ?", exceptId ?? -1)?.c);
  }

  update(userId: number, patch: { name?: string; role?: Role; active?: boolean }, actorId: number): UserAccount {
    const cur = this.db.get<{ role: Role; active: number }>('SELECT role, active FROM users WHERE id = ?', userId);
    if (!cur) throw new AppError('NOT_FOUND', 'Používateľ neexistuje');
    const losesAdmin = cur.role === 'admin' && cur.active === 1 && ((patch.role && patch.role !== 'admin') || patch.active === false);
    if (losesAdmin && this.activeAdmins(userId) === 0) throw new AppError('CONFLICT', 'Musí ostať aspoň jeden aktívny administrátor');
    if (patch.name !== undefined && patch.name.trim().length < 2) throw new AppError('BAD_REQUEST', 'Meno je príliš krátke');
    try {
      this.db.update('users', 'user', userId, { ...patch, name: patch.name?.trim() }, ['name', 'role', 'active'], actorId);
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', 'Používateľ s týmto menom už existuje');
      throw e;
    }
    if (patch.active === false || (patch.role && patch.role !== cur.role)) this.revokeSessions(userId);
    return this.list().find((u) => u.id === userId)!;
  }

  setPin(userId: number, pin: string, actorId: number, oldPin?: string) {
    if (!/^\d{4,12}$/.test(pin)) throw new AppError('BAD_REQUEST', 'PIN má mať 4 až 12 číslic');
    const r = this.db.get<{ pin_hash: string }>('SELECT pin_hash FROM users WHERE id = ?', userId);
    if (!r) throw new AppError('NOT_FOUND', 'Používateľ neexistuje');
    if (userId === actorId && !(oldPin && checkPin(oldPin, r.pin_hash))) throw new AppError('UNAUTHORIZED', 'Starý PIN nesedí');
    this.db.tx(() => {
      this.db.run('UPDATE users SET pin_hash = ? WHERE id = ?', hashPin(pin), userId);
      this.db.logChange(actorId, 'user', userId, 'setPin', 'pin', null, null);
    });
    this.revokeSessions(userId);
  }

  revokeSessions(userId: number) {
    this.db.run('DELETE FROM sessions WHERE user_id = ?', userId);
  }

  /** Nový token po zmene vlastného PIN-u, aby sa používateľ neodhlásil. */
  issueToken(userId: number): string {
    return this.newToken(userId);
  }
}
