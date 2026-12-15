import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

/* ---------- Spoločné typy entít ---------- */

export const ROLES = ['admin', 'music_director', 'program_editor', 'host', 'news_reader', 'assistant'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrátor',
  music_director: 'Hudobný dramaturg',
  program_editor: 'Programový redaktor',
  host: 'Moderátor / DJ',
  news_reader: 'Hlásateľ správ',
  assistant: 'Asistent',
};

export const ASSET_KINDS = ['song', 'jingle', 'ad', 'promo', 'news', 'voice'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  song: 'Pesnička',
  jingle: 'Jingel',
  ad: 'Reklama',
  promo: 'Upútavka',
  news: 'Správy',
  voice: 'Moderátorský vstup',
};

export const PLAYER_IDS = ['A', 'B', 'C', 'D'] as const;
export type PlayerId = (typeof PLAYER_IDS)[number];

export type PlayerPhase = 'empty' | 'loading' | 'ready' | 'playing' | 'ending' | 'error';
export type OnAirMode = 'live_assist' | 'auto' | 'manual';
export type OutputMode = 'separate' | 'mix';

export interface Markers {
  cueInMs: number;
  introEndMs: number | null;
  outroStartMs: number | null;
  mixStartMs: number | null;
  mixEndMs: number | null;
  fadeInMs: number;
  fadeOutMs: number;
  loopStartMs: number | null;
  loopEndMs: number | null;
  loopDefaultCount: number;
}

export const EMPTY_MARKERS: Markers = {
  cueInMs: 0,
  introEndMs: null,
  outroStartMs: null,
  mixStartMs: null,
  mixEndMs: null,
  fadeInMs: 0,
  fadeOutMs: 0,
  loopStartMs: null,
  loopEndMs: null,
  loopDefaultCount: 0,
};

export interface Hook {
  id: number;
  assetId: number;
  name: string;
  startMs: number;
  endMs: number;
}

export const VOCALS = ['male', 'female', 'group', 'none'] as const;
export type Vocal = (typeof VOCALS)[number];
export const VOCAL_LABELS: Record<Vocal, string> = { male: 'Muž', female: 'Žena', group: 'Skupina', none: 'Bez vokálu' };

export interface Asset {
  id: number;
  kind: AssetKind;
  title: string;
  artist: string;
  album: string;
  year: number | null;
  genre: string;
  isrc: string;
  composer: string;
  publisher: string;
  format: string;
  bitrateKbps: number | null;
  sampleRate: number | null;
  channels: number | null;
  durationMs: number;
  loudnessLufs: number | null;
  gainDbAuto: number | null;
  gainDbManual: number | null;
  advertiser: string;
  adAuthor: string;
  cdId: number | null;
  cdTrack: number | null;
  lyrics: string;
  tempoBpm: number | null;
  energy: number | null;
  vocal: Vocal | '';
  era: number | null;
  mood: string;
  categoryId: number | null;
  hasCover: boolean;
  mbRecordingId: string;
  addedAt: number;
  updatedAt: number;
  markers: Markers;
}

export interface Category { id: number; name: string; color: string; kind: 'music' | 'graphics' }
export interface Hook { id: number; assetId: number; name: string; startMs: number; endMs: number }
export const LINK_KINDS = ['play_after', 'sibling'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export const LINK_LABELS: Record<LinkKind, string> = { play_after: 'Po tejto skladbe vždy zahrať', sibling: 'Iná verzia' };
export interface AssetLink { id: number; assetId: number; kind: LinkKind; targetId: number; targetTitle: string; targetArtist: string; note: string }
export interface Cd { id: number; title: string; barcode: string; shelfCode: string; note: string; tracks: number }
export interface MetaCandidate {
  recordingId: string; title: string; artist: string; album: string; year: number | null; isrc: string; releaseId: string; score: number;
}

/** Strom podmienok uloženého filtra; engine ho prekladá do parametrizovaného SQL. */
export const FILTER_FIELDS = [
  'kind', 'title', 'artist', 'album', 'year', 'genre', 'isrc', 'composer', 'publisher', 'bitrateKbps', 'loudnessLufs',
  'durationS', 'advertiser', 'adAuthor', 'cdId', 'cdTrack', 'categoryId', 'lyrics', 'lastEditor', 'introEditor', 'outroEditor', 'tempoBpm', 'energy', 'vocal', 'era', 'mood',
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];
export const FILTER_CMPS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'contains', 'empty', 'notEmpty'] as const;
export type FilterCmp = (typeof FILTER_CMPS)[number];
export type FilterNode =
  | { op: 'and' | 'or'; items: FilterNode[] }
  | { field: FilterField; cmp: FilterCmp; value?: string | number };
export interface SavedFilter { id: number; name: string; shared: boolean; ownerId: number; mine: boolean; query: FilterNode }

/* ---------- Plánovanie programu ---------- */

export const ELEMENT_KINDS = ['promo', 'news', 'weather', 'traffic', 'contest', 'host_entry'] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];
export const ELEMENT_LABELS: Record<ElementKind, string> = {
  promo: 'Upútavka', news: 'Správy', weather: 'Počasie', traffic: 'Doprava', contest: 'Súťaž', host_entry: 'Moderátorský vstup',
};
export const DAY_NAMES = ['Pondelok', 'Utorok', 'Streda', 'Štvrtok', 'Piatok', 'Sobota', 'Nedeľa'] as const;

export interface Semester { id: number; name: string; kind: 'ZS' | 'LS'; startDate: string; weekFrom: number; weekTo: number; archived: boolean }
export interface Show { id: number; name: string; note: string; tuneAssetId: number | null; jingleAssetId: number | null; clockId: number | null }
export interface ShowElement { id: number; showId: number; pos: number; kind: ElementKind; label: string; assetId: number | null; offsetMin: number | null }
export interface StructureSlot {
  id: number; semesterId: number; day: number; startMin: number; endMin: number;
  showId: number | null; automat: boolean; responsibleId: number | null; hostIds: number[];
}
export const BROADCAST_STATUSES = ['normal', 'substitute', 'recorded', 'cancelled'] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];
export const BROADCAST_LABELS: Record<BroadcastStatus, string> = { normal: 'Naživo', substitute: 'Záskok', recorded: 'Záznam', cancelled: 'Zrušené' };
export interface Broadcast {
  id: number; semesterId: number; slotId: number; date: string; week: number; status: BroadcastStatus;
  substituteUserId: number | null; recordingAssetId: number | null; note: string; playlistId: number | null;
}
export interface Contest { id: number; title: string; mechanism: string; showId: number | null; date: string; state: 'planned' | 'running' | 'done'; note: string; entries: ContestEntry[] }
export interface ContestEntry { id: number; contestId: number; name: string; contact: string; note: string; recordingAssetId: number | null; sentAt: number | null; isWinner: boolean }
export interface SmtpInfo { host: string; port: number; secure: boolean; user: string; from: string; to: string; hasPassword: boolean }
export interface UserName { id: number; name: string; role: Role }
export interface ImportReport { slots: number; entries: number; created: number; updated: number; unknownHosts: string[]; unknownShows: string[]; problems: string[]; applied: boolean }

/* ---------- Hudobné plánovanie ---------- */

/** Pozícia vo formátovej hodine: hudobná kategória alebo zvuková grafika, s voliteľnými vlastnosťami výberu. */
export interface SlotSpec {
  type: 'music' | 'graphics';
  label: string;
  categoryId: number | null;
  /** Pri grafike druh položky (jingel, upútavka, ...). */
  assetKind: AssetKind | null;
  vocal: Vocal | null;
  energyMin: number | null;
  energyMax: number | null;
  tempoMin: number | null;
  tempoMax: number | null;
  era: number | null;
  mood: string;
}
export const EMPTY_SLOT: SlotSpec = {
  type: 'music', label: '', categoryId: null, assetKind: null, vocal: null, energyMin: null, energyMax: null, tempoMin: null, tempoMax: null, era: null, mood: '',
};
export interface FormatClock { id: number; name: string; note: string; slots: SlotSpec[] }

export interface Rules {
  /** Najmenší odstup rovnakého interpreta v minútach (0 = nekontrolovať). */
  artistGapMin: number;
  /** Najmenší odstup rovnakej skladby v hodinách. */
  trackGapHours: number;
  /** Najviac odohraní jednej skladby za deň (0 = bez obmedzenia). */
  maxPlaysPerDay: number;
  /** Najviac skladieb rovnakej kategórie za sebou (0 = bez obmedzenia). */
  maxSameCategoryRun: number;
  /** Najväčší skok tempa medzi dvoma skladbami za sebou v BPM (0 = nekontrolovať). */
  maxTempoDelta: number;
  /** Najväčší skok energie (1 až 5) medzi dvoma skladbami za sebou (0 = nekontrolovať). */
  maxEnergyDelta: number;
}
export const DEFAULT_RULES: Rules = { artistGapMin: 60, trackGapHours: 6, maxPlaysPerDay: 2, maxSameCategoryRun: 2, maxTempoDelta: 40, maxEnergyDelta: 2 };

export const VIOLATION_LABELS = {
  artist_gap: 'Interpret sa opakuje príliš skoro',
  track_gap: 'Skladba sa opakuje príliš skoro',
  daily_max: 'Skladba je v ten deň zaradená viackrát, než dovoľuje pravidlo',
  category_run: 'Priveľa skladieb rovnakej kategórie za sebou',
  tempo_jump: 'Príliš veľký skok tempa',
  energy_jump: 'Príliš veľký skok energie',
  slot_mismatch: 'Skladba nespĺňa vlastnosti pozície',
  no_candidate: 'Pre pozíciu sa nenašla žiadna skladba',
} as const;
export type ViolationCode = keyof typeof VIOLATION_LABELS;

export interface PlanItem {
  id: number;
  planId: number;
  atMs: number;
  hourMs: number;
  pos: number;
  slot: SlotSpec;
  assetId: number | null;
  title: string;
  artist: string;
  kind: AssetKind | null;
  durationMs: number;
  categoryId: number | null;
  violations: ViolationCode[];
}
export interface Plan { id: number; name: string; fromMs: number; toMs: number; createdAt: number; items: number; violations: number }

export interface StatsResult {
  totalPlays: number;
  songPlays: number;
  topTracks: { assetId: number | null; artist: string; title: string; plays: number }[];
  topArtists: { artist: string; plays: number }[];
  categories: { categoryId: number | null; name: string; plays: number }[];
  perDay: { day: string; plays: number }[];
  perHour: { hour: number; plays: number }[];
}

export interface RecordingState { state: 'idle' | 'recording' | 'saving'; startedAt: number | null; device: string; error?: string }

export const ASSET_EDITABLE_FIELDS = [
  'kind', 'title', 'artist', 'album', 'year', 'genre', 'isrc', 'composer', 'publisher',
  'gainDbManual', 'advertiser', 'adAuthor', 'lyrics', 'categoryId', 'tempoBpm', 'energy', 'vocal', 'era', 'mood',
] as const;

export type FixedPolicy = 'none' | 'hard' | 'soft';
export type ItemStatus = 'planned' | 'loaded' | 'playing' | 'played' | 'skipped';

export interface Transition {
  /** Dĺžka prechodu do tejto položky v ms, null = podľa mixovacích značiek. */
  durationMs: number | null;
  curve: 'linear' | 'equal_power';
}

export interface PlaylistItem {
  id: number;
  playlistId: number;
  orderKey: string;
  assetId: number | null;
  kind: AssetKind;
  title: string;
  artist: string;
  durationMs: number;
  fixedTimeMs: number | null;
  fixedPolicy: FixedPolicy;
  /** Skutočná dĺžka prehrania po skrátení a pri opakovaní intra (ms). */
  effectiveMs: number;
  /** O koľko ms sa položka začne pred koncom predchádzajúcej (mix). Počíta engine. */
  overlapInMs: number;
  /** Kedy sa rozozvučala (iba pri hrajúcej položke). */
  startedAt: number | null;
  output: string | null;
  pauseAfter: boolean;
  transition: Transition | null;
  introLoops: number;
  status: ItemStatus;
  /** Skrátenie položky (ms od jej začiatku, kedy sa vyfaduje), null = hrá celá. */
  cutAtMs: number | null;
}

export interface Playlist {
  id: number;
  name: string;
  kind: 'main' | 'custom' | 'template';
}

export interface PlayerState {
  id: PlayerId;
  phase: PlayerPhase;
  itemId: number | null;
  assetId: number | null;
  title: string;
  artist: string;
  kind: AssetKind | null;
  /** Epoch ms enginu, kedy sa položka reálne rozozvučala. */
  startedAt: number | null;
  /** Kotva pozície: pozícia v súbore (ms) v čase anchorAt (epoch ms enginu). */
  anchorPosMs: number;
  anchorAt: number | null;
  /** Dĺžka prehrania po skrátení a pri opakovaní intra (ms). */
  durationMs: number;
  /** Dĺžka celého súboru a začiatok prehrávania v ňom, pre zobrazenie priebehu. */
  fileDurationMs: number;
  cueInMs: number;
  introEndMs: number | null;
  outroStartMs: number | null;
  output: string;
  gainDb: number;
  error: string | null;
}

export interface ClockEvent {
  itemId: number;
  title: string;
  kind: AssetKind;
  atMs: number;
  policy: FixedPolicy;
}

export interface ClockState {
  nextFixed: ClockEvent | null;
  onAir: boolean;
  mode: OnAirMode;
  outputMode: OutputMode;
  mainPlaylistId: number;
  /** MIDI learn: čaká sa na signál pre túto akciu. */
  learning: { player: PlayerId; action: 'start' | 'stop' | 'cueNext' } | null;
  midiInputs: { id: string; name: string }[];
  outputDevices: { id: string; label: string }[];
  settings: Settings;
}

export interface JingleButton {
  id: number;
  pageId: number;
  slot: number;
  assetId: number | null;
  label: string;
  color: string;
  shortcut: string;
}

export interface JinglePage {
  id: number;
  name: string;
  position: number;
}

export interface AsRunEntry {
  id: number;
  startedAt: number;
  endedAt: number | null;
  assetId: number | null;
  kind: AssetKind;
  artist: string;
  title: string;
  isrc: string;
  composer: string;
  publisher: string;
  player: string;
  playedMs: number | null;
}

export interface UserInfo {
  id: number;
  name: string;
  role: Role;
}

/** Skupiny rolí; engine ich kontroluje pri príkazoch, UI podľa nich skrýva ovládanie. */
export const ROLE_GROUPS = {
  playout: ['admin', 'host', 'news_reader'],
  playlist: ['admin', 'host', 'news_reader', 'music_director', 'program_editor', 'assistant'],
  library: ['admin', 'music_director', 'program_editor', 'assistant'],
  history: ['admin', 'music_director', 'program_editor'],
  program: ['admin', 'program_editor'],
  admin: ['admin'],
} as const satisfies Record<string, readonly Role[]>;
export type RoleGroup = keyof typeof ROLE_GROUPS;
export const roleIn = (role: Role | undefined, g: RoleGroup): boolean => !!role && (ROLE_GROUPS[g] as readonly Role[]).includes(role);

export interface UserAccount extends UserInfo {
  active: boolean;
  createdAt: number;
}

/** Pripojený klient (téma `users`). */
export interface Presence {
  id: string;
  userId: number;
  name: string;
  role: Role;
  client: string;
  device: string;
  since: number;
}

export interface Profile {
  id: number;
  name: string;
  /** Rozloženie panelov (dockview JSON) alebo null pre predvolené. */
  layout: unknown | null;
  active: boolean;
}

export interface HistoryRow {
  id: number;
  ts: number;
  entity: string;
  entity_id: number | null;
  action: string;
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  user: string | null;
}

export interface MidiBinding {
  /** napr. "note:60" alebo "cc:12" */
  trigger: string;
  action: 'start' | 'stop' | 'cueNext';
  player: PlayerId;
  /** Pre CC: hodnota, ktorá znamená "fader otvorený" (>= tejto je štart). */
  threshold?: number;
}

export interface Settings {
  outputMode: OutputMode;
  mode: OnAirMode;
  autoFit: boolean;
  deviceDefault: string;
  deviceByPlayer: Partial<Record<PlayerId, string>>;
  midiInputId: string;
  midiBindings: MidiBinding[];
  nowPlayingFile: string;
  stopOnFaderClose: boolean;
  /** Cieľová hlasitosť (LUFS) pre automatickú korekciu. */
  targetLufs: number;
}

export const DEFAULT_SETTINGS: Settings = {
  outputMode: 'mix',
  mode: 'live_assist',
  autoFit: false,
  deviceDefault: 'default',
  deviceByPlayer: {},
  midiInputId: '',
  midiBindings: [],
  nowPlayingFile: '',
  stopOnFaderClose: false,
  targetLufs: -23,
};

/* ---------- Kódy chýb ---------- */

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'LOCKED'
  | 'INTERNAL';

/* ---------- Obálky správ ---------- */

export const Topics = {
  record: 'record',
  players: 'players',
  clock: 'clock',
  jingles: 'jingles',
  asrun: 'asrun',
  library: 'library',
  users: 'users',
  playlist: (id: number) => `playlist:${id}` as const,
} as const;

export type EntityName =
  | 'player' | 'clock' | 'item' | 'jingleButton' | 'jinglePage' | 'asrun' | 'asset' | 'user' | 'settings' | 'presence' | 'recording';

export type Op =
  | { op: 'upsert'; entity: EntityName; id: string | number; row: unknown }
  | { op: 'remove'; entity: EntityName; id: string | number }
  | { op: 'replace'; entity: EntityName; rows: unknown[] };

// klient → engine
export const ClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), proto: z.number(), client: z.string().max(40), name: z.string().max(80).optional() }),
  z.object({ t: z.literal('auth'), user: z.string().max(80).optional(), pin: z.string().max(32).optional(), token: z.string().max(200).optional() }),
  z.object({ t: z.literal('sys.ping'), c0: z.number() }),
  z.object({ t: z.literal('sub'), topics: z.array(z.string().max(60)).max(30) }),
  z.object({ t: z.literal('unsub'), topics: z.array(z.string().max(60)).max(30) }),
  z.object({ t: z.literal('resync'), topic: z.string().max(60) }),
  z.object({ t: z.literal('cmd'), id: z.string().max(40), name: z.string().max(60), args: z.unknown().optional() }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// engine → klient
export type ServerMessage =
  | { t: 'hello.ok'; proto: number; needsSetup: boolean; serverTime: number }
  | { t: 'welcome'; user: UserInfo; token: string; serverTime: number; proto: number }
  | { t: 'authfail'; code: ErrorCode; message: string }
  | { t: 'sys.pong'; c0: number; s: number }
  | { t: 'snap'; topic: string; rev: number; rows: Record<string, unknown[]> | Record<string, unknown> }
  | { t: 'evt'; topic: string; rev: number; ops: Op[] }
  | { t: 'ack'; id: string; ok: true; result?: unknown }
  | { t: 'ack'; id: string; ok: false; error: { code: ErrorCode; message: string } };

/* ---------- Argumenty príkazov ---------- */

const id = z.number().int().positive();

const SlotSchema = z.object({
  type: z.enum(['music', 'graphics']), label: z.string().max(60), categoryId: id.nullable(), assetKind: z.enum(ASSET_KINDS).nullable(),
  vocal: z.enum(VOCALS).nullable(), energyMin: z.number().int().min(1).max(5).nullable(), energyMax: z.number().int().min(1).max(5).nullable(),
  tempoMin: z.number().int().min(30).max(300).nullable(), tempoMax: z.number().int().min(30).max(300).nullable(), era: z.number().int().min(1900).max(2090).nullable(), mood: z.string().max(60),
});

const FilterLeaf = z.object({ field: z.enum(FILTER_FIELDS), cmp: z.enum(FILTER_CMPS), value: z.union([z.string().max(200), z.number()]).optional() });
export const FilterSchema: z.ZodType<FilterNode> = z.lazy(() =>
  z.union([FilterLeaf, z.object({ op: z.enum(['and', 'or']), items: z.array(FilterSchema).max(20) })]),
);
const playerId = z.enum(PLAYER_IDS);

export const CommandArgs = {
  'player.load': z.object({ player: playerId, itemId: id }),
  'player.start': z.object({ player: playerId }),
  'player.stop': z.object({ player: playerId, fadeMs: z.number().min(0).max(10000).optional() }),
  'player.eject': z.object({ player: playerId }),
  'player.cueNext': z.object({ player: playerId.optional() }),
  'onair.setMode': z.object({ mode: z.enum(['live_assist', 'auto', 'manual']) }),
  'onair.setOutputMode': z.object({ outputMode: z.enum(['separate', 'mix']) }),
  'playlist.create': z.object({ name: z.string().min(1).max(80) }),
  'playlist.list': z.object({}).optional(),
  'playlist.insert': z.object({
    playlistId: id, assetId: id, afterItemId: id.nullable().optional(),
  }),
  'playlist.move': z.object({ itemId: id, afterItemId: id.nullable() }),
  'playlist.remove': z.object({ itemId: id }),
  'playlist.update': z.object({
    itemId: id,
    patch: z.object({
      fixedTimeMs: z.number().int().nullable().optional(),
      fixedPolicy: z.enum(['none', 'hard', 'soft']).optional(),
      pauseAfter: z.boolean().optional(),
      output: z.string().max(200).nullable().optional(),
      introLoops: z.number().int().min(0).max(32).optional(),
      transition: z.object({
        durationMs: z.number().int().min(0).max(30000).nullable(),
        curve: z.enum(['linear', 'equal_power']),
      }).nullable().optional(),
    }),
  }),
  'playlist.fitSuggestion': z.object({ itemId: id }),
  'playlist.applyFit': z.object({ itemId: id, cutAtMs: z.number().int().positive().nullable() }),
  'playlist.insertJingleBetween': z.object({ afterItemId: id, assetId: id, durationMs: z.number().int().min(0).max(30000).nullable().optional() }),
  'playlist.clearPlayed': z.object({ playlistId: id }),
  'jingle.fire': z.object({ buttonId: id }),
  'jingle.setButton': z.object({
    buttonId: id,
    assetId: id.nullable().optional(),
    label: z.string().max(40).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    shortcut: z.string().max(20).optional(),
  }),
  'jingle.addPage': z.object({ name: z.string().min(1).max(40) }),
  'asset.list': z.object({
    filter: FilterSchema.optional(),
    q: z.string().max(200).optional(),
    kind: z.enum(ASSET_KINDS).optional(),
    limit: z.number().int().min(1).max(1000).optional(),
    offset: z.number().int().min(0).optional(),
  }).optional(),
  'asset.get': z.object({ assetId: id }),
  'asset.update': z.object({
    assetId: id,
    patch: z.object({
      kind: z.enum(ASSET_KINDS).optional(),
      title: z.string().max(300).optional(),
      artist: z.string().max(300).optional(),
      album: z.string().max(300).optional(),
      year: z.number().int().nullable().optional(),
      genre: z.string().max(100).optional(),
      isrc: z.string().max(20).optional(),
      composer: z.string().max(300).optional(),
      publisher: z.string().max(300).optional(),
      gainDbManual: z.number().min(-30).max(30).nullable().optional(),
      advertiser: z.string().max(300).optional(),
      adAuthor: z.string().max(300).optional(),
      lyrics: z.string().max(50000).optional(),
      categoryId: z.number().int().nullable().optional(),
      tempoBpm: z.number().int().min(30).max(300).nullable().optional(),
      energy: z.number().int().min(1).max(5).nullable().optional(),
      vocal: z.enum(['male', 'female', 'group', 'none', '']).optional(),
      era: z.number().int().min(1900).max(2090).nullable().optional(),
      mood: z.string().max(60).optional(),
    }),
  }),
  'asset.markers.set': z.object({
    assetId: id,
    markers: z.object({
      cueInMs: z.number().int().min(0),
      introEndMs: z.number().int().min(0).nullable(),
      outroStartMs: z.number().int().min(0).nullable(),
      mixStartMs: z.number().int().min(0).nullable(),
      mixEndMs: z.number().int().min(0).nullable(),
      fadeInMs: z.number().int().min(0).max(30000),
      fadeOutMs: z.number().int().min(0).max(30000),
      loopStartMs: z.number().int().min(0).nullable(),
      loopEndMs: z.number().int().min(0).nullable(),
      loopDefaultCount: z.number().int().min(0).max(32),
    }),
  }),
  'asset.reanalyze': z.object({ assetId: id }),
  'asset.importPath': z.object({ path: z.string().min(1).max(1000), kind: z.enum(ASSET_KINDS).optional() }),
  'asset.delete': z.object({ assetId: id }),
  'settings.get': z.object({}).optional(),
  'settings.set': z.object({ patch: z.record(z.unknown()) }),
  'midi.learn.start': z.object({ player: playerId, action: z.enum(['start', 'stop', 'cueNext']) }),
  'midi.learn.cancel': z.object({}).optional(),
  'midi.bindings.remove': z.object({ index: z.number().int().min(0) }),
  'asrun.list': z.object({ limit: z.number().int().min(1).max(5000).optional() }).optional(),
  'history.query': z.object({
    entity: z.string().max(40).optional(),
    entityId: z.number().int().optional(),
    user: z.string().max(80).optional(),
    field: z.string().max(60).optional(),
    since: z.number().int().optional(),
    until: z.number().int().optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  }).optional(),
  'user.list': z.object({}).optional(),
  'user.create': z.object({ name: z.string().min(2).max(40), pin: z.string().max(12), role: z.enum(ROLES) }),
  'user.update': z.object({
    userId: id,
    patch: z.object({ name: z.string().min(2).max(40), role: z.enum(ROLES), active: z.boolean() }).partial().strict(),
  }),
  /** Vlastný PIN meníš so starým PIN-om, administrátor nastaví cudzí bez neho. */
  'user.setPin': z.object({ userId: id.optional(), pin: z.string().max(12), oldPin: z.string().max(12).optional() }),
  'profile.list': z.object({}).optional(),
  'profile.save': z.object({ id: id.optional(), name: z.string().min(1).max(40), layout: z.unknown() }),
  'profile.activate': z.object({ id: id.nullable() }),
  'profile.delete': z.object({ id }),
  'category.list': z.object({}).optional(),
  'category.save': z.object({ id: id.optional(), name: z.string().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), kind: z.enum(['music', 'graphics']).optional() }),
  'category.delete': z.object({ id }),
  'asset.extras': z.object({ assetId: id }),
  'hook.save': z.object({ id: id.optional(), assetId: id, name: z.string().min(1).max(60), startMs: z.number().int().min(0), endMs: z.number().int().min(1) }),
  'hook.delete': z.object({ id }),
  'link.add': z.object({ assetId: id, kind: z.enum(LINK_KINDS), targetId: id, note: z.string().max(200).optional() }),
  'link.remove': z.object({ id }),
  'cd.list': z.object({}).optional(),
  'cd.save': z.object({ id: id.optional(), title: z.string().min(1).max(200), barcode: z.string().max(40).optional(), shelfCode: z.string().max(40).optional(), note: z.string().max(500).optional() }),
  'cd.delete': z.object({ id }),
  'cd.tracks': z.object({ cdId: id }),
  'asset.setCd': z.object({ assetId: id, cdId: id.nullable(), track: z.number().int().min(1).max(999).nullable().optional() }),
  'filter.list': z.object({}).optional(),
  'filter.save': z.object({ id: id.optional(), name: z.string().min(1).max(80), shared: z.boolean().optional(), query: FilterSchema }),
  'filter.delete': z.object({ id }),
  'meta.lookup': z.object({ assetId: id, query: z.string().max(300).optional() }),
  'meta.apply': z.object({
    assetId: id,
    candidate: z.object({ recordingId: z.string().max(64), title: z.string().max(300), artist: z.string().max(300), album: z.string().max(300), year: z.number().int().nullable(), isrc: z.string().max(20), releaseId: z.string().max(64), score: z.number() }),
    fields: z.array(z.enum(['title', 'artist', 'album', 'year', 'isrc'])).max(5),
    cover: z.boolean().optional(),
  }),
  'meta.lyrics': z.object({ assetId: id }),
  'user.names': z.object({}).optional(),
  'semester.list': z.object({}).optional(),
  'semester.save': z.object({
    id: id.optional(), name: z.string().min(1).max(80), kind: z.enum(['ZS', 'LS']), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    weekFrom: z.number().int().min(1).max(30), weekTo: z.number().int().min(1).max(30),
  }),
  'semester.archive': z.object({ id, archived: z.boolean() }),
  'semester.delete': z.object({ id }),
  'show.list': z.object({}).optional(),
  'show.save': z.object({
    id: id.optional(), name: z.string().min(1).max(80), note: z.string().max(300).optional(),
    tuneAssetId: id.nullable(), jingleAssetId: id.nullable(), clockId: id.nullable(),
  }),
  'show.delete': z.object({ id }),
  'element.list': z.object({ showId: id }),
  'element.save': z.object({
    id: id.optional(), showId: id, kind: z.enum(ELEMENT_KINDS), label: z.string().max(80), assetId: id.nullable(),
    offsetMin: z.number().int().min(0).max(1440).nullable(),
  }),
  'element.delete': z.object({ id }),
  'element.move': z.object({ id, direction: z.enum(['up', 'down']) }),
  'structure.get': z.object({ semesterId: id }),
  'structure.save': z.object({
    id: id.optional(), semesterId: id, day: z.number().int().min(1).max(7), startMin: z.number().int().min(0).max(1439),
    endMin: z.number().int().min(1).max(2880), showId: id.nullable(), automat: z.boolean(), responsibleId: id.nullable(),
    hostIds: z.array(id).max(8),
  }),
  'structure.delete': z.object({ id }),
  'broadcast.generate': z.object({ semesterId: id }),
  'broadcast.list': z.object({ semesterId: id, from: z.string().optional(), to: z.string().optional() }),
  'broadcast.update': z.object({
    id, status: z.enum(BROADCAST_STATUSES).optional(), substituteUserId: id.nullable().optional(),
    recordingAssetId: id.nullable().optional(), note: z.string().max(300).optional(),
  }),
  'broadcast.prepare': z.object({ id }),
  'broadcast.asrun': z.object({ id }),
  'contest.list': z.object({}).optional(),
  'contest.save': z.object({
    id: id.optional(), title: z.string().min(1).max(120), mechanism: z.string().max(2000), showId: id.nullable(),
    date: z.string().max(10), state: z.enum(['planned', 'running', 'done']), note: z.string().max(1000).optional(),
  }),
  'contest.delete': z.object({ id }),
  'entry.save': z.object({
    id: id.optional(), contestId: id, name: z.string().min(1).max(120), contact: z.string().max(200), note: z.string().max(500).optional(),
    recordingAssetId: id.nullable().optional(),
  }),
  'entry.delete': z.object({ id }),
  'contest.winner': z.object({ entryId: id.nullable(), contestId: id }),
  'contest.send': z.object({ entryId: id }),
  'smtp.get': z.object({}).optional(),
  'smtp.set': z.object({
    host: z.string().max(200), port: z.number().int().min(1).max(65535), secure: z.boolean(), user: z.string().max(200),
    password: z.string().max(200).optional(), from: z.string().max(200), to: z.string().max(200),
  }),
  'smtp.test': z.object({}).optional(),
  'import.sheets': z.object({
    semesterId: id, kind: z.enum(['structure', 'plan']), csv: z.string().max(2_000_000).optional(), url: z.string().url().max(1000).optional(),
    apply: z.boolean(),
  }),
  'rules.get': z.object({}).optional(),
  'rules.set': z.object({
    artistGapMin: z.number().int().min(0).max(1440), trackGapHours: z.number().int().min(0).max(168), maxPlaysPerDay: z.number().int().min(0).max(50),
    maxSameCategoryRun: z.number().int().min(0).max(50), maxTempoDelta: z.number().int().min(0).max(300), maxEnergyDelta: z.number().int().min(0).max(4),
  }),
  'clock.list': z.object({}).optional(),
  'clock.save': z.object({ id: id.optional(), name: z.string().min(1).max(80), note: z.string().max(300).optional(), slots: z.array(SlotSchema).min(1).max(60) }),
  'clock.delete': z.object({ id }),
  'plan.list': z.object({}).optional(),
  'plan.generate': z.object({
    name: z.string().min(1).max(80),
    /** Dni vo formáte RRRR-MM-DD, najviac 7. */
    days: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(7),
    /** Formátová hodina pre každú z 24 hodín dňa, null = hodina sa neplánuje. */
    hours: z.array(id.nullable()).length(24),
    seed: z.number().int().optional(),
  }),
  'plan.get': z.object({ planId: id }),
  'plan.delete': z.object({ planId: id }),
  'plan.suggest': z.object({ itemId: id }),
  'plan.replace': z.object({ itemId: id, assetId: id }),
  'plan.remove': z.object({ itemId: id }),
  'plan.move': z.object({ itemId: id, direction: z.enum(['up', 'down']) }),
  'plan.apply': z.object({ planId: id, playlistId: id.optional() }),
  'stats.query': z.object({ from: z.number().int(), to: z.number().int() }),
  'record.devices': z.object({}).optional(),
  'record.start': z.object({ device: z.string().min(1).max(300), kind: z.enum(ASSET_KINDS).optional() }),
  'record.stop': z.object({ title: z.string().max(200).optional() }),
} as const;

export type CommandName = keyof typeof CommandArgs;
export type CommandArgsOf<N extends CommandName> = z.infer<(typeof CommandArgs)[N]>;

/* ---------- Pomocné funkcie ---------- */

export function formatMs(ms: number, withTenths = false): string {
  const neg = ms < 0;
  const a = Math.abs(ms);
  const totalS = Math.floor(a / 1000);
  const h = Math.floor(totalS / 3600);
  const m = Math.floor((totalS % 3600) / 60);
  const s = totalS % 60;
  const core = h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
  const t = withTenths ? `.${Math.floor((a % 1000) / 100)}` : '';
  return `${neg ? '-' : ''}${core}${t}`;
}
