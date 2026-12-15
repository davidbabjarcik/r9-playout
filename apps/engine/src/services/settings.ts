import { DEFAULT_SETTINGS, type Settings } from '@r9/protocol';
import type { Db } from '../db/db';

export class SettingsService {
  private cache: Settings;
  constructor(private db: Db) {
    const row = db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'app'");
    this.cache = { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.value_json) : {}) };
  }
  get(): Settings {
    return this.cache;
  }
  set(patch: Partial<Settings>, userId: number | null): Settings {
    const next = { ...this.cache };
    this.db.tx(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in DEFAULT_SETTINGS)) continue;
        const old = (this.cache as unknown as Record<string, unknown>)[k];
        if (JSON.stringify(old) === JSON.stringify(v)) continue;
        (next as unknown as Record<string, unknown>)[k] = v;
        this.db.logChange(userId, 'settings', null, 'update', k, old, v);
      }
      this.db.run("INSERT INTO settings (key, value_json) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify(next));
    });
    this.cache = next;
    return next;
  }
}
