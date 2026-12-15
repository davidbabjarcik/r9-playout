import type { AssetLink, Category, Cd, FilterNode, Hook, LinkKind, SavedFilter } from '@r9/protocol';
import type { Db } from '../db/db';
import { AppError } from './library';

const unique = (e: unknown, msg: string) => {
  if (String(e).includes('UNIQUE')) throw new AppError('CONFLICT', msg);
  throw e;
};

/** Kategórie, hooky, linky, katalóg CD a uložené filtre. */
export class CatalogService {
  constructor(private db: Db) {}

  /* ----- kategórie ----- */
  categories(): Category[] {
    return this.db.all<Category>('SELECT id, name, color, kind FROM categories ORDER BY kind, name');
  }
  saveCategory(a: { id?: number; name: string; color: string; kind?: 'music' | 'graphics' }, userId: number): Category {
    try {
      return this.db.tx(() => {
        let id = a.id;
        if (id != null) {
          if (!this.db.get('SELECT id FROM categories WHERE id = ?', id)) throw new AppError('NOT_FOUND', 'Kategória neexistuje');
          this.db.update('categories', 'category', id, { name: a.name.trim(), color: a.color, kind: a.kind }, ['name', 'color', 'kind'], userId);
        } else {
          id = this.db.run('INSERT INTO categories (name, color, kind) VALUES (?,?,?)', a.name.trim(), a.color, a.kind ?? 'music').lastId;
          this.db.logChange(userId, 'category', id, 'create', null, null, a.name.trim());
        }
        return this.db.get<Category>('SELECT id, name, color, kind FROM categories WHERE id = ?', id)!;
      });
    } catch (e) { return unique(e, 'Kategória s týmto názvom už existuje') as never; }
  }
  deleteCategory(id: number, userId: number) {
    this.db.tx(() => {
      this.db.run('UPDATE assets SET category_id = NULL WHERE category_id = ?', id);
      if (this.db.run('DELETE FROM categories WHERE id = ?', id).changes === 0) throw new AppError('NOT_FOUND', 'Kategória neexistuje');
      this.db.logChange(userId, 'category', id, 'delete', null, null, null);
    });
  }

  /* ----- hooky ----- */
  hooks(assetId: number): Hook[] {
    return this.db.all<{ id: number; asset_id: number; name: string; start_ms: number; end_ms: number }>(
      'SELECT * FROM hooks WHERE asset_id = ? ORDER BY start_ms', assetId,
    ).map((r) => ({ id: r.id, assetId: r.asset_id, name: r.name, startMs: r.start_ms, endMs: r.end_ms }));
  }
  saveHook(a: { id?: number; assetId: number; name: string; startMs: number; endMs: number }, durationMs: number, userId: number): Hook {
    if (a.endMs <= a.startMs) throw new AppError('BAD_REQUEST', 'Koniec hooku musí byť za jeho začiatkom');
    if (a.endMs > durationMs) throw new AppError('BAD_REQUEST', 'Hook presahuje dĺžku skladby');
    return this.db.tx(() => {
      let id = a.id;
      if (id != null) {
        if (!this.db.get('SELECT id FROM hooks WHERE id = ? AND asset_id = ?', id, a.assetId)) throw new AppError('NOT_FOUND', 'Hook neexistuje');
        this.db.update('hooks', 'hook', id, { name: a.name.trim(), startMs: a.startMs, endMs: a.endMs }, ['name', 'start_ms', 'end_ms'], userId);
      } else {
        id = this.db.run('INSERT INTO hooks (asset_id, name, start_ms, end_ms) VALUES (?,?,?,?)', a.assetId, a.name.trim(), a.startMs, a.endMs).lastId;
        this.db.logChange(userId, 'asset', a.assetId, 'create', 'hook', null, a.name.trim());
      }
      return this.hooks(a.assetId).find((h) => h.id === id)!;
    });
  }
  deleteHook(id: number, userId: number) {
    const h = this.db.get<{ asset_id: number; name: string }>('SELECT asset_id, name FROM hooks WHERE id = ?', id);
    if (!h) throw new AppError('NOT_FOUND', 'Hook neexistuje');
    this.db.tx(() => {
      this.db.run('DELETE FROM hooks WHERE id = ?', id);
      this.db.logChange(userId, 'asset', h.asset_id, 'delete', 'hook', h.name, null);
    });
  }

  /* ----- linky ----- */
  links(assetId: number): AssetLink[] {
    return this.db.all<{ id: number; asset_id: number; kind: LinkKind; target_asset_id: number; note: string; title: string; artist: string }>(
      `SELECT l.id, l.asset_id, l.kind, l.target_asset_id, l.note, t.title, t.artist
       FROM asset_links l JOIN assets t ON t.id = l.target_asset_id WHERE l.asset_id = ? ORDER BY l.id`, assetId,
    ).map((r) => ({ id: r.id, assetId: r.asset_id, kind: r.kind, targetId: r.target_asset_id, targetTitle: r.title, targetArtist: r.artist, note: r.note }));
  }
  addLink(assetId: number, kind: LinkKind, targetId: number, note: string, userId: number): AssetLink {
    if (assetId === targetId) throw new AppError('BAD_REQUEST', 'Položku nejde prepojiť samu so sebou');
    if (!this.db.get('SELECT id FROM assets WHERE id = ?', targetId)) throw new AppError('NOT_FOUND', 'Cieľová položka neexistuje');
    try {
      return this.db.tx(() => {
        const id = this.db.run('INSERT INTO asset_links (asset_id, kind, target_asset_id, note) VALUES (?,?,?,?)', assetId, kind, targetId, note).lastId;
        this.db.logChange(userId, 'asset', assetId, 'create', 'link', null, `${kind} → ${targetId}`);
        return this.links(assetId).find((l) => l.id === id)!;
      });
    } catch (e) { return unique(e, 'Tento link už existuje') as never; }
  }
  removeLink(id: number, userId: number) {
    const l = this.db.get<{ asset_id: number; kind: string; target_asset_id: number }>('SELECT asset_id, kind, target_asset_id FROM asset_links WHERE id = ?', id);
    if (!l) throw new AppError('NOT_FOUND', 'Link neexistuje');
    this.db.tx(() => {
      this.db.run('DELETE FROM asset_links WHERE id = ?', id);
      this.db.logChange(userId, 'asset', l.asset_id, 'delete', 'link', `${l.kind} → ${l.target_asset_id}`, null);
    });
  }
  /** Položky, ktoré sa majú po tejto skladbe vždy zahrať. */
  playAfter(assetId: number): number[] {
    return this.db.all<{ target_asset_id: number }>("SELECT target_asset_id FROM asset_links WHERE asset_id = ? AND kind = 'play_after' ORDER BY id", assetId).map((r) => r.target_asset_id);
  }

  /* ----- katalóg CD ----- */
  cds(): Cd[] {
    return this.db.all<{ id: number; title: string; barcode: string; shelf_code: string; note: string; tracks: number }>(
      `SELECT c.id, c.title, c.barcode, c.shelf_code, c.note, (SELECT COUNT(*) FROM assets a WHERE a.cd_id = c.id) AS tracks
       FROM cds c ORDER BY c.title COLLATE NOCASE`,
    ).map((r) => ({ id: r.id, title: r.title, barcode: r.barcode, shelfCode: r.shelf_code, note: r.note, tracks: Number(r.tracks) }));
  }
  saveCd(a: { id?: number; title: string; barcode?: string; shelfCode?: string; note?: string }, userId: number): Cd {
    return this.db.tx(() => {
      let id = a.id;
      if (id != null) {
        if (!this.db.get('SELECT id FROM cds WHERE id = ?', id)) throw new AppError('NOT_FOUND', 'CD neexistuje');
        this.db.update('cds', 'cd', id, { title: a.title.trim(), barcode: a.barcode, shelfCode: a.shelfCode, note: a.note }, ['title', 'barcode', 'shelf_code', 'note'], userId);
      } else {
        id = this.db.run('INSERT INTO cds (title, barcode, shelf_code, note) VALUES (?,?,?,?)', a.title.trim(), a.barcode ?? '', a.shelfCode ?? '', a.note ?? '').lastId;
        this.db.logChange(userId, 'cd', id, 'create', null, null, a.title.trim());
      }
      return this.cds().find((c) => c.id === id)!;
    });
  }
  deleteCd(id: number, userId: number) {
    this.db.tx(() => {
      this.db.run('UPDATE assets SET cd_id = NULL, cd_track = NULL WHERE cd_id = ?', id);
      if (this.db.run('DELETE FROM cds WHERE id = ?', id).changes === 0) throw new AppError('NOT_FOUND', 'CD neexistuje');
      this.db.logChange(userId, 'cd', id, 'delete', null, null, null);
    });
  }
  setCd(assetId: number, cdId: number | null, track: number | null, userId: number) {
    this.db.tx(() => {
      if (cdId != null && !this.db.get('SELECT id FROM cds WHERE id = ?', cdId)) throw new AppError('NOT_FOUND', 'CD neexistuje');
      this.db.update('assets', 'asset', assetId, { cdId, cdTrack: cdId == null ? null : track }, ['cd_id', 'cd_track'], userId);
    });
  }

  /* ----- uložené filtre ----- */
  filters(userId: number): SavedFilter[] {
    return this.db.all<{ id: number; name: string; owner_id: number; shared: number; query_json: string }>(
      'SELECT * FROM saved_filters WHERE owner_id = ? OR shared = 1 ORDER BY name COLLATE NOCASE', userId,
    ).map((r) => ({ id: r.id, name: r.name, shared: r.shared === 1, ownerId: r.owner_id, mine: r.owner_id === userId, query: JSON.parse(r.query_json) as FilterNode }));
  }
  saveFilter(a: { id?: number; name: string; shared?: boolean; query: FilterNode }, userId: number): SavedFilter {
    return this.db.tx(() => {
      let id = a.id;
      if (id != null) {
        const own = this.db.get('SELECT id FROM saved_filters WHERE id = ? AND owner_id = ?', id, userId);
        if (!own) throw new AppError('FORBIDDEN', 'Cudzí filter nejde upraviť');
        this.db.run('UPDATE saved_filters SET name = ?, shared = ?, query_json = ? WHERE id = ?', a.name.trim(), a.shared ? 1 : 0, JSON.stringify(a.query), id);
      } else {
        id = this.db.run('INSERT INTO saved_filters (name, owner_id, shared, query_json) VALUES (?,?,?,?)', a.name.trim(), userId, a.shared ? 1 : 0, JSON.stringify(a.query)).lastId;
      }
      this.db.logChange(userId, 'filter', id, a.id != null ? 'update' : 'create', null, null, a.name.trim());
      return this.filters(userId).find((f) => f.id === id)!;
    });
  }
  deleteFilter(id: number, userId: number, isAdmin: boolean) {
    const r = this.db.get<{ owner_id: number }>('SELECT owner_id FROM saved_filters WHERE id = ?', id);
    if (!r) throw new AppError('NOT_FOUND', 'Filter neexistuje');
    if (r.owner_id !== userId && !isAdmin) throw new AppError('FORBIDDEN', 'Cudzí filter nejde zmazať');
    this.db.tx(() => {
      this.db.run('DELETE FROM saved_filters WHERE id = ?', id);
      this.db.logChange(userId, 'filter', id, 'delete', null, null, null);
    });
  }
}
