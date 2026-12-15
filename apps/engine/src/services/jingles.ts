import type { JingleButton, JinglePage } from '@r9/protocol';
import type { Db, Row } from '../db/db';
import { AppError } from './library';

const BUTTON_COLUMNS = ['asset_id', 'label', 'color', 'shortcut'] as const;
const PALETTE = ['#3a6ea5', '#2f8f6b', '#b5651d', '#8a4fa0', '#a8403f', '#4a8f9f'];

const toButton = (r: Row): JingleButton => ({
  id: Number(r.id), pageId: Number(r.page_id), slot: Number(r.slot),
  assetId: r.asset_id == null ? null : Number(r.asset_id),
  label: String(r.label), color: String(r.color), shortcut: String(r.shortcut),
});

export const JINGLE_SLOTS = 12;

export class JingleService {
  onPage: (p: JinglePage) => void = () => {};
  onButton: (b: JingleButton) => void = () => {};

  constructor(private db: Db) {
    if (this.pages().length === 0) this.addPage('Strana 1', null);
  }

  pages(): JinglePage[] {
    return this.db.all('SELECT * FROM jingle_pages ORDER BY position, id').map((r) => ({ id: Number(r.id), name: String(r.name), position: Number(r.position) }));
  }

  buttons(): JingleButton[] {
    return this.db.all('SELECT * FROM jingle_buttons ORDER BY page_id, slot').map(toButton);
  }

  addPage(name: string, userId: number | null): JinglePage {
    return this.db.tx(() => {
      const pos = Number(this.db.get<{ m: number | null }>('SELECT MAX(position) m FROM jingle_pages')?.m ?? -1) + 1;
      const r = this.db.run('INSERT INTO jingle_pages (name, position) VALUES (?, ?)', name, pos);
      for (let s = 0; s < JINGLE_SLOTS; s++) {
        this.db.run('INSERT INTO jingle_buttons (page_id, slot, color) VALUES (?,?,?)', r.lastId, s, PALETTE[s % PALETTE.length] as string);
      }
      this.db.logChange(userId, 'jingle_page', r.lastId, 'create', null, null, name);
      const page = { id: r.lastId, name, position: pos };
      return page;
    });
  }

  button(id: number): JingleButton {
    const r = this.db.get('SELECT * FROM jingle_buttons WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Tlačidlo neexistuje');
    return toButton(r);
  }

  setButton(id: number, patch: { assetId?: number | null; label?: string; color?: string; shortcut?: string }, userId: number | null): JingleButton {
    this.button(id);
    this.db.update('jingle_buttons', 'jingle_button', id, patch, BUTTON_COLUMNS, userId);
    return this.button(id);
  }
}
