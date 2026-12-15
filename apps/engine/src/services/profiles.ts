import type { Profile } from '@r9/protocol';
import type { Db } from '../db/db';
import { AppError } from './library';

interface Row { id: number; name: string; layout_json: string | null; active: number }

/** Profily rozloženia pracovnej plochy; každý používateľ má vlastné, jeden je aktívny. */
export class ProfileService {
  constructor(private db: Db) {}

  private map(r: Row): Profile {
    return { id: r.id, name: r.name, layout: r.layout_json ? JSON.parse(r.layout_json) : null, active: r.active === 1 };
  }

  list(userId: number): Profile[] {
    return this.db.all<Row>('SELECT id, name, layout_json, active FROM user_profiles WHERE user_id = ? ORDER BY name', userId).map((r) => this.map(r));
  }

  save(userId: number, name: string, layout: unknown, id?: number): Profile {
    const json = layout == null ? null : JSON.stringify(layout);
    if (json && json.length > 200_000) throw new AppError('BAD_REQUEST', 'Rozloženie je príliš veľké');
    return this.db.tx(() => {
      let pid = id;
      if (pid != null) {
        const own = this.db.get('SELECT id FROM user_profiles WHERE id = ? AND user_id = ?', pid, userId);
        if (!own) throw new AppError('NOT_FOUND', 'Profil neexistuje');
        try {
          this.db.run('UPDATE user_profiles SET name = ?, layout_json = ? WHERE id = ?', name.trim(), json, pid);
        } catch (e) {
          if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', 'Profil s týmto názvom už existuje');
          throw e;
        }
        this.db.logChange(userId, 'profile', pid, 'update', 'layout', null, null);
      } else {
        try {
          pid = this.db.run('INSERT INTO user_profiles (user_id, name, layout_json) VALUES (?,?,?)', userId, name.trim(), json).lastId;
        } catch (e) {
          if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', 'Profil s týmto názvom už existuje');
          throw e;
        }
        this.db.logChange(userId, 'profile', pid, 'create', null, null, name.trim());
      }
      return this.map(this.db.get<Row>('SELECT id, name, layout_json, active FROM user_profiles WHERE id = ?', pid)!);
    });
  }

  activate(userId: number, id: number | null) {
    this.db.tx(() => {
      if (id != null && !this.db.get('SELECT id FROM user_profiles WHERE id = ? AND user_id = ?', id, userId)) throw new AppError('NOT_FOUND', 'Profil neexistuje');
      this.db.run('UPDATE user_profiles SET active = 0 WHERE user_id = ?', userId);
      if (id != null) this.db.run('UPDATE user_profiles SET active = 1 WHERE id = ?', id);
    });
  }

  remove(userId: number, id: number) {
    this.db.tx(() => {
      const r = this.db.run('DELETE FROM user_profiles WHERE id = ? AND user_id = ?', id, userId);
      if (r.changes === 0) throw new AppError('NOT_FOUND', 'Profil neexistuje');
      this.db.logChange(userId, 'profile', id, 'delete', null, null, null);
    });
  }
}
