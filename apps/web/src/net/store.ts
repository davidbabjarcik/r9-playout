import { create } from 'zustand';
import { estimateOffset, type SyncSample } from '@r9/core';
import {
  PLAYER_IDS,
  type AsRunEntry, type ClockState, type JingleButton, type JinglePage, type Op, type PlayerId, type PlayerState,
  type Category, type Cd, type PlaylistItem, type Presence, type Profile, type RecordingState, type UserInfo,
} from '@r9/protocol';

export type ConnState = 'connecting' | 'login' | 'online' | 'offline';

interface State {
  conn: ConnState;
  needsSetup: boolean;
  user: UserInfo | null;
  loginError: string;
  offset: number;
  rtt: number;
  players: Record<PlayerId, PlayerState>;
  clock: ClockState | null;
  items: PlaylistItem[];
  pages: JinglePage[];
  buttons: JingleButton[];
  asrun: AsRunEntry[];
  libraryVersion: number;
  presence: Presence[];
  categories: Category[];
  cds: Cd[];
  recording: RecordingState;
  profiles: Profile[];
  selectedItemId: number | null;
  toast: { text: string; kind: 'err' | 'info'; id: number } | null;
}

const blankPlayer = (id: PlayerId): PlayerState => ({
  id, phase: 'empty', itemId: null, assetId: null, title: '', artist: '', kind: null, startedAt: null, anchorPosMs: 0,
  anchorAt: null, durationMs: 0, fileDurationMs: 0, cueInMs: 0, introEndMs: null, outroStartMs: null, output: '', gainDb: 0, error: null,
});

export const useStore = create<State>(() => ({
  conn: 'connecting',
  needsSetup: false,
  user: null,
  loginError: '',
  offset: 0,
  rtt: 0,
  players: { A: blankPlayer('A'), B: blankPlayer('B'), C: blankPlayer('C'), D: blankPlayer('D') },
  clock: null,
  items: [],
  pages: [],
  buttons: [],
  asrun: [],
  libraryVersion: 0,
  presence: [],
  categories: [],
  cds: [],
  recording: { state: 'idle', startedAt: null, device: '' },
  profiles: [],
  selectedItemId: null,
  toast: null,
}));

/** Čas enginu podľa posunu hodín. */
export const engineNow = () => Date.now() + useStore.getState().offset;

let toastId = 0;
export function toast(text: string, kind: 'err' | 'info' = 'err') {
  const id = ++toastId;
  useStore.setState({ toast: { text, kind, id } });
  setTimeout(() => {
    if (useStore.getState().toast?.id === id) useStore.setState({ toast: null });
  }, 5000);
}

const byKey = (a: PlaylistItem, b: PlaylistItem) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0);

export function applyOps(topic: string, ops: Op[]) {
  useStore.setState((s) => {
    const next: Partial<State> = {};
    let players = s.players;
    let items = s.items;
    let pages = s.pages;
    let buttons = s.buttons;
    let asrun = s.asrun;
    let presence = s.presence;
    let user = s.user;
    for (const op of ops) {
      switch (op.entity) {
        case 'player':
          if (op.op === 'upsert') players = { ...players, [op.id as PlayerId]: op.row as PlayerState };
          break;
        case 'clock':
          if (op.op === 'upsert') next.clock = op.row as ClockState;
          break;
        case 'item':
          if (op.op === 'replace') items = (op.rows as PlaylistItem[]).slice().sort(byKey);
          else if (op.op === 'upsert') {
            const row = op.row as PlaylistItem;
            items = items.some((x) => x.id === row.id) ? items.map((x) => (x.id === row.id ? row : x)) : [...items, row].sort(byKey);
          } else if (op.op === 'remove') items = items.filter((x) => x.id !== op.id);
          break;
        case 'jinglePage':
          if (op.op === 'upsert') pages = [...pages.filter((p) => p.id !== op.id), op.row as JinglePage].sort((a, b) => a.position - b.position);
          break;
        case 'jingleButton':
          if (op.op === 'upsert') buttons = [...buttons.filter((b) => b.id !== op.id), op.row as JingleButton];
          break;
        case 'asrun':
          if (op.op === 'upsert') {
            const row = op.row as AsRunEntry;
            asrun = [row, ...asrun.filter((x) => x.id !== row.id)].sort((a, b) => b.startedAt - a.startedAt).slice(0, 300);
          }
          break;
        case 'presence':
          if (op.op === 'upsert') {
            const row = op.row as Presence;
            presence = [...presence.filter((x) => x.id !== row.id), row];
            // zmena vlastnej roly sa prejaví hneď
            if (user && row.userId === user.id && (row.role !== user.role || row.name !== user.name)) user = { ...user, role: row.role, name: row.name };
          } else if (op.op === 'remove') presence = presence.filter((x) => x.id !== op.id);
          break;
        case 'recording':
          if (op.op === 'upsert') next.recording = op.row as RecordingState;
          break;
        case 'asset':
          next.libraryVersion = s.libraryVersion + 1;
          break;
        default:
      }
    }
    return { ...next, players, items, pages, buttons, asrun, presence, user };
  });
  void topic;
}

export function applySnapshot(topic: string, rows: Record<string, unknown[]>) {
  const ops: Op[] = [];
  if (topic === 'players') for (const r of (rows.player ?? []) as PlayerState[]) ops.push({ op: 'upsert', entity: 'player', id: r.id, row: r });
  if (topic === 'clock') for (const r of rows.clock ?? []) ops.push({ op: 'upsert', entity: 'clock', id: 'clock', row: r });
  if (topic.startsWith('playlist:')) ops.push({ op: 'replace', entity: 'item', rows: rows.item ?? [] });
  if (topic === 'jingles') {
    useStore.setState({ pages: rows.jinglePage as JinglePage[], buttons: rows.jingleButton as JingleButton[] });
  }
  if (topic === 'asrun') useStore.setState({ asrun: rows.asrun as AsRunEntry[] });
  if (topic === 'record') useStore.setState({ recording: (rows.recording?.[0] ?? { state: 'idle', startedAt: null, device: '' }) as RecordingState });
  if (topic === 'users') useStore.setState({ presence: (rows.presence ?? []) as Presence[] });
  if (ops.length) applyOps(topic, ops);
}

export const samples: SyncSample[] = [];
export function recordSample(s: SyncSample) {
  samples.push(s);
  if (samples.length > 12) samples.shift();
  const e = estimateOffset(samples);
  if (e) useStore.setState({ offset: e.offset, rtt: e.rtt });
}

export const playerList = () => PLAYER_IDS.map((id) => useStore.getState().players[id]);
