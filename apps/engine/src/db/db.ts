import type { DatabaseSync as DatabaseSyncT, SQLInputValue } from 'node:sqlite';
import { MIGRATIONS } from './schema';

// Vite odstraňuje prefix node: pri statickom importe, preto sa vstavaný modul berie takto.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');

export type Params = SQLInputValue[];
export type Row = Record<string, unknown>;

export const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

export class Db {
  readonly raw: DatabaseSyncT;
  private depth = 0;

  constructor(file: string) {
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
    this.migrate();
  }

  private migrate() {
    const v = (this.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    for (let i = v; i < MIGRATIONS.length; i++) {
      this.raw.exec('BEGIN');
      try {
        this.raw.exec(MIGRATIONS[i] as string);
        this.raw.exec(`PRAGMA user_version = ${i + 1}`);
        this.raw.exec('COMMIT');
      } catch (e) {
        this.raw.exec('ROLLBACK');
        throw e;
      }
    }
  }

  all<T = Row>(sql: string, ...p: Params): T[] {
    return this.raw.prepare(sql).all(...p) as T[];
  }
  get<T = Row>(sql: string, ...p: Params): T | undefined {
    return this.raw.prepare(sql).get(...p) as T | undefined;
  }
  run(sql: string, ...p: Params): { changes: number; lastId: number } {
    const r = this.raw.prepare(sql).run(...p);
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  }

  /** Transakcia; vnorené volania sa pridajú do vonkajšej. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }

  /** Jediné miesto, kde sa zapisuje história zmien. */
  logChange(userId: number | null, entity: string, entityId: number | null, action: string, field: string | null, oldV: unknown, newV: unknown) {
    const s = (v: unknown) => (v === undefined || v === null ? null : typeof v === 'string' ? v : JSON.stringify(v));
    this.run(
      'INSERT INTO history (ts, user_id, entity, entity_id, action, field, old_value, new_value) VALUES (?,?,?,?,?,?,?,?)',
      Date.now(), userId, entity, entityId, action, field, s(oldV), s(newV),
    );
  }

  /**
   * Zmení stĺpce riadku a každú skutočnú zmenu zapíše do histórie (kto, čo, kedy, stará a nová hodnota).
   * `patch` má názvy v camelCase, `allowed` je zoznam povolených stĺpcov (snake_case).
   */
  update(table: string, entity: string, id: number, patch: Row, allowed: readonly string[], userId: number | null, idColumn = 'id'): string[] {
    return this.tx(() => {
      const old = this.get(`SELECT * FROM ${table} WHERE ${idColumn} = ?`, id);
      if (!old) throw new Error(`${table} ${id} neexistuje`);
      const changed: string[] = [];
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        const col = snake(k);
        if (!allowed.includes(col)) continue;
        const oldV = old[col];
        const newV = typeof v === 'boolean' ? (v ? 1 : 0) : v;
        if (oldV === newV) continue;
        this.run(`UPDATE ${table} SET ${col} = ? WHERE ${idColumn} = ?`, newV as SQLInputValue, id);
        this.logChange(userId, entity, id, 'update', col, oldV, newV);
        changed.push(col);
      }
      return changed;
    });
  }

  close() {
    this.raw.close();
  }
}
