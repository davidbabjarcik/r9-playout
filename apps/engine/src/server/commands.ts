import { z } from 'zod';
import {
  CommandArgs, ROLE_GROUPS, Topics, type CommandName, type Role, type Settings, type UserInfo,
} from '@r9/protocol';
import type { Engine } from '../engine';
import { AppError } from '../services/library';

export interface Ctx { user: UserInfo; engine: Engine }

type Handler<N extends CommandName> = (ctx: Ctx, args: z.infer<(typeof CommandArgs)[N]>) => unknown | Promise<unknown>;

interface Def<N extends CommandName> { roles: readonly Role[] | 'any'; run: Handler<N> }

const PLAYOUT = ROLE_GROUPS.playout;
const PLAYLIST = ROLE_GROUPS.playlist;
const LIBRARY = ROLE_GROUPS.library;
const ADMIN = ROLE_GROUPS.admin;

const SettingsPatch = z.object({
  outputMode: z.enum(['separate', 'mix']),
  mode: z.enum(['live_assist', 'auto', 'manual']),
  autoFit: z.boolean(),
  deviceDefault: z.string().max(300),
  deviceByPlayer: z.record(z.string().max(300)),
  midiInputId: z.string().max(300),
  midiBindings: z.array(z.object({
    trigger: z.string().max(40), action: z.enum(['start', 'stop', 'cueNext']),
    player: z.enum(['A', 'B', 'C', 'D']), threshold: z.number().min(0).max(127).optional(),
  })).max(64),
  nowPlayingFile: z.string().max(500),
  stopOnFaderClose: z.boolean(),
  targetLufs: z.number().min(-40).max(-6),
}).partial().strict();

type Registry = { [N in CommandName]: Def<N> };

export const commands: Registry = {
  'player.load': { roles: PLAYOUT, run: (c, a) => { c.engine.players.load(a.player, a.itemId); return {}; } },
  'player.start': { roles: PLAYOUT, run: (c, a) => { c.engine.players.start(a.player, c.user.id); return {}; } },
  'player.stop': { roles: PLAYOUT, run: (c, a) => { c.engine.players.stop(a.player, a.fadeMs ?? 0); return {}; } },
  'player.eject': { roles: PLAYOUT, run: (c, a) => { c.engine.players.eject(a.player); return {}; } },
  'player.cueNext': { roles: PLAYOUT, run: (c, a) => { c.engine.players.cueNext(a?.player); return {}; } },
  'onair.setMode': { roles: PLAYOUT, run: (c, a) => { c.engine.players.setMode(a.mode, c.user.id); return {}; } },
  'onair.setOutputMode': { roles: ADMIN, run: (c, a) => { c.engine.players.setOutputMode(a.outputMode, c.user.id); return {}; } },

  'playlist.create': { roles: PLAYLIST, run: (c, a) => c.engine.playlist.create(a.name, c.user.id) },
  'playlist.list': { roles: 'any', run: (c) => ({ playlists: c.engine.playlist.playlists() }) },
  'playlist.insert': {
    roles: PLAYLIST,
    run: (c, a) => {
      const itemId = c.engine.playlist.insert(a.playlistId, a.assetId, a.afterItemId, c.user.id);
      c.engine.players.playlistChanged(a.playlistId);
      return { itemId };
    },
  },
  'playlist.move': {
    roles: PLAYLIST,
    run: (c, a) => {
      c.engine.playlist.move(a.itemId, a.afterItemId, c.user.id);
      c.engine.players.playlistChanged(c.engine.playlist.playlistOf(a.itemId));
      return {};
    },
  },
  'playlist.remove': {
    roles: PLAYLIST,
    run: (c, a) => {
      const holder = c.engine.players.snapshot().find((p) => p.itemId === a.itemId);
      if (holder?.phase === 'playing') throw new AppError('CONFLICT', 'Položka práve hrá');
      if (holder) c.engine.players.eject(holder.id);
      const pl = c.engine.playlist.remove(a.itemId, c.user.id);
      c.engine.players.playlistChanged(pl);
      return {};
    },
  },
  'playlist.update': {
    roles: PLAYLIST,
    run: (c, a) => {
      const pl = c.engine.playlist.update(a.itemId, a.patch, c.user.id);
      c.engine.players.playlistChanged(pl);
      return {};
    },
  },
  'playlist.fitSuggestion': {
    roles: PLAYLIST,
    run: (c, a) => {
      const s = c.engine.playlist.fitSuggestion(a.itemId, c.engine.settings.get().outputMode, Date.now());
      return { suggestion: s };
    },
  },
  'playlist.applyFit': {
    roles: PLAYLIST,
    run: (c, a) => { c.engine.players.applyCut(a.itemId, a.cutAtMs, c.user.id); c.engine.players.afterChange(); return {}; },
  },
  'playlist.insertJingleBetween': {
    roles: PLAYLIST,
    run: (c, a) => {
      const pl = c.engine.playlist.playlistOf(a.afterItemId);
      const itemId = c.engine.playlist.insert(pl, a.assetId, a.afterItemId, c.user.id);
      if (a.durationMs != null) c.engine.playlist.update(itemId, { transition: { durationMs: a.durationMs, curve: 'equal_power' } }, c.user.id);
      c.engine.players.playlistChanged(pl);
      return { itemId };
    },
  },
  'playlist.clearPlayed': {
    roles: PLAYLIST,
    run: (c, a) => { c.engine.playlist.clearPlayed(a.playlistId, c.user.id); c.engine.players.playlistChanged(a.playlistId); return {}; },
  },

  'jingle.fire': { roles: PLAYOUT, run: (c, a) => { c.engine.players.fireJingle(a.buttonId, c.user.id); return {}; } },
  'jingle.setButton': {
    roles: PLAYLIST,
    run: (c, a) => {
      const b = c.engine.jingles.setButton(a.buttonId, a, c.user.id);
      c.engine.hub.publish(Topics.jingles, [{ op: 'upsert', entity: 'jingleButton', id: b.id, row: b }]);
      return b;
    },
  },
  'jingle.addPage': {
    roles: PLAYLIST,
    run: (c, a) => {
      const p = c.engine.jingles.addPage(a.name, c.user.id);
      c.engine.hub.publish(Topics.jingles, [
        { op: 'upsert', entity: 'jinglePage', id: p.id, row: p },
        ...c.engine.jingles.buttons().filter((b) => b.pageId === p.id).map((b) => ({ op: 'upsert' as const, entity: 'jingleButton' as const, id: b.id, row: b })),
      ]);
      return p;
    },
  },

  'asset.list': { roles: 'any', run: (c, a) => c.engine.library.list(a ?? {}) },
  'asset.get': { roles: 'any', run: (c, a) => ({ asset: c.engine.library.require(a.assetId) }) },
  'asset.update': { roles: LIBRARY, run: (c, a) => ({ asset: c.engine.library.update(a.assetId, a.patch, c.user.id) }) },
  'asset.markers.set': { roles: LIBRARY, run: (c, a) => ({ asset: c.engine.library.setMarkers(a.assetId, a.markers, c.user.id) }) },
  'asset.reanalyze': { roles: LIBRARY, run: async (c, a) => ({ asset: await c.engine.library.reanalyze(a.assetId, c.user.id) }) },
  'asset.importPath': { roles: LIBRARY, run: async (c, a) => ({ asset: await c.engine.library.import(a.path, a.kind, c.user.id) }) },
  'asset.delete': {
    roles: ['admin', 'music_director'],
    run: async (c, a) => {
      if (c.engine.players.snapshot().some((p) => p.assetId === a.assetId && p.phase !== 'empty')) throw new AppError('CONFLICT', 'Skladba je načítaná v prehrávači');
      await c.engine.library.remove(a.assetId, c.user.id);
      return {};
    },
  },

  'settings.get': { roles: 'any', run: (c) => ({ settings: c.engine.settings.get() }) },
  'settings.set': {
    roles: ADMIN,
    run: (c, a) => {
      const patch = SettingsPatch.parse(a.patch) as Partial<Settings>;
      const s = c.engine.settings.set(patch, c.user.id);
      c.engine.players.pushConfig();
      c.engine.players.afterChange();
      return { settings: s };
    },
  },
  'midi.learn.start': { roles: ADMIN, run: (c, a) => { c.engine.players.learnStart(a.player, a.action); return {}; } },
  'midi.learn.cancel': { roles: ADMIN, run: (c) => { c.engine.players.learnCancel(); return {}; } },
  'midi.bindings.remove': {
    roles: ADMIN,
    run: (c, a) => {
      const cur = c.engine.settings.get().midiBindings;
      c.engine.settings.set({ midiBindings: cur.filter((_, i) => i !== a.index) }, c.user.id);
      c.engine.players.pushConfig();
      c.engine.players.publishClock();
      return {};
    },
  },

  'asrun.list': { roles: 'any', run: (c, a) => ({ rows: c.engine.asrun.list(a?.limit ?? 200) }) },
  'history.query': {
    roles: ROLE_GROUPS.history,
    run: (c, a) => {
      const where: string[] = [];
      const p: (string | number)[] = [];
      if (a?.entity) { where.push('h.entity = ?'); p.push(a.entity); }
      if (a?.entityId != null) { where.push('h.entity_id = ?'); p.push(a.entityId); }
      if (a?.user) { where.push('u.name = ?'); p.push(a.user); }
      if (a?.field) { where.push('h.field = ?'); p.push(a.field); }
      if (a?.since != null) { where.push('h.ts >= ?'); p.push(a.since); }
      if (a?.until != null) { where.push('h.ts < ?'); p.push(a.until); }
      const rows = c.engine.db.all(
        `SELECT h.id, h.ts, h.entity, h.entity_id, h.action, h.field, h.old_value, h.new_value, u.name AS user
         FROM history h LEFT JOIN users u ON u.id = h.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY h.id DESC LIMIT ?`,
        ...p, a?.limit ?? 200,
      );
      const entities = c.engine.db.all<{ entity: string }>('SELECT DISTINCT entity FROM history ORDER BY entity').map((r) => r.entity);
      return { rows, entities };
    },
  },

  'user.list': { roles: ADMIN, run: (c) => ({ users: c.engine.auth.list() }) },
  'user.create': {
    roles: ADMIN,
    run: (c, a) => ({ user: c.engine.auth.createUser(a.name, a.pin, a.role, c.user.id) }),
  },
  'user.update': {
    roles: ADMIN,
    run: (c, a) => {
      const u = c.engine.auth.update(a.userId, a.patch, c.user.id);
      if (!u.active) c.engine.presence.kick(u.id);
      else c.engine.presence.refreshUser(u);
      return { user: u };
    },
  },
  'user.setPin': {
    roles: 'any',
    run: (c, a) => {
      const target = a.userId ?? c.user.id;
      if (target !== c.user.id && c.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Cudzí PIN môže meniť iba administrátor');
      c.engine.auth.setPin(target, a.pin, c.user.id, a.oldPin);
      if (target === c.user.id) return { token: c.engine.auth.issueToken(target) };
      c.engine.presence.kick(target);
      return {};
    },
  },

  'profile.list': { roles: 'any', run: (c) => ({ profiles: c.engine.profiles.list(c.user.id) }) },
  'profile.save': { roles: 'any', run: (c, a) => ({ profile: c.engine.profiles.save(c.user.id, a.name, a.layout, a.id) }) },
  'profile.activate': { roles: 'any', run: (c, a) => { c.engine.profiles.activate(c.user.id, a.id); return {}; } },
  'profile.delete': { roles: 'any', run: (c, a) => { c.engine.profiles.remove(c.user.id, a.id); return {}; } },
};
