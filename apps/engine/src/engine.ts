import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { Topics, type Op } from '@r9/protocol';
import type { AudioBridge } from './audio-host/messages';
import { Db } from './db/db';
import { AuthService } from './server/auth';
import { HttpServer } from './server/http';
import { Hub } from './server/hub';
import { CatalogService } from './services/catalog';
import { PlannerService } from './services/planner';
import { ProgramService, smtpMailer, type Mailer } from './services/program';
import { MetadataService, type FetchFn } from './services/metadata';
import { RecorderService } from './services/recorder';
import { AsRunService } from './services/asrun';
import { JingleService } from './services/jingles';
import { LibraryService } from './services/library';
import { NowPlayingService } from './services/nowplaying';
import { PlayersService } from './services/players';
import { PlaylistService } from './services/playlist';
import { PresenceService } from './services/presence';
import { ProfileService } from './services/profiles';
import { SettingsService } from './services/settings';

export interface EngineOptions {
  dataDir: string;
  port: number;
  host?: string;
  webRoot?: string | null;
  bridge: AudioBridge;
  /** Na testy: náhrada za sieťové volania služieb metadát. */
  fetch?: FetchFn;
  mailer?: Mailer;
}

export class Engine {
  readonly db: Db;
  readonly hub = new Hub();
  readonly settings: SettingsService;
  readonly library: LibraryService;
  readonly playlist: PlaylistService;
  readonly jingles: JingleService;
  readonly asrun: AsRunService;
  readonly nowPlaying = new NowPlayingService();
  readonly players: PlayersService;
  readonly auth: AuthService;
  readonly presence: PresenceService;
  readonly catalog: CatalogService;
  readonly planner: PlannerService;
  readonly program: ProgramService;
  readonly metadata: MetadataService;
  readonly recorder: RecorderService;
  readonly profiles: ProfileService;
  readonly http: HttpServer;
  readonly internalToken = randomBytes(24).toString('hex');
  readonly dataDir: string;
  lanUrls: () => string[] = () => [];

  constructor(private opts: EngineOptions) {
    this.dataDir = opts.dataDir;
    mkdirSync(opts.dataDir, { recursive: true });
    this.db = new Db(path.join(opts.dataDir, 'r9.sqlite'));
    this.settings = new SettingsService(this.db);
    this.library = new LibraryService(this.db, opts.dataDir, this.settings);
    this.playlist = new PlaylistService(this.db, this.library);
    this.jingles = new JingleService(this.db);
    this.asrun = new AsRunService(this.db);
    this.auth = new AuthService(this.db);
    this.presence = new PresenceService((t, ops) => this.hub.publish(t, ops));
    this.profiles = new ProfileService(this.db);
    this.catalog = new CatalogService(this.db);
    this.planner = new PlannerService(this.db);
    this.program = new ProgramService(this.db, this.library, this.playlist, this.planner, this.asrun, opts.fetch ?? (globalThis.fetch as unknown as FetchFn), opts.mailer ?? smtpMailer);
    this.metadata = new MetadataService(opts.fetch);
    this.recorder = new RecorderService(this.library, opts.dataDir, (t, ops) => this.hub.publish(t, ops));
    this.http = new HttpServer(this, opts.webRoot ?? null);
    this.players = new PlayersService({
      bridge: opts.bridge,
      library: this.library,
      playlist: this.playlist,
      settings: this.settings,
      asrun: this.asrun,
      nowPlaying: this.nowPlaying,
      jingles: this.jingles,
      publish: (t, ops) => this.hub.publish(t, ops),
      mediaUrl: (id) => `http://127.0.0.1:${this.http.port}/media/${id}?token=${this.internalToken}`,
    });
    this.wire();
  }

  private wire() {
    const { hub, players, playlist, jingles, asrun, library } = this;
    hub.registerSnapshot((t) => t === Topics.players, () => ({ player: players.snapshot() }));
    hub.registerSnapshot((t) => t === Topics.clock, () => ({ clock: [players.clockState()] }));
    hub.registerSnapshot((t) => t === Topics.jingles, () => ({ jinglePage: jingles.pages(), jingleButton: jingles.buttons() }));
    hub.registerSnapshot((t) => t === Topics.asrun, () => ({ asrun: asrun.list(200) }));
    hub.registerSnapshot((t) => t === Topics.library, () => ({}));
    hub.registerSnapshot((t) => t === Topics.record, () => ({ recording: [this.recorder.state()] }));
    hub.registerSnapshot((t) => t === Topics.users, () => ({ presence: this.presence.list() }));
    hub.registerSnapshot((t) => /^playlist:\d+$/.test(t), (t) => ({ item: players.itemsView(Number(t.slice(9))) }));

    asrun.onChange = (e) => hub.publish(Topics.asrun, [{ op: 'upsert', entity: 'asrun', id: e.id, row: e }]);
    library.onChange = (a, removedId) => {
      const ops: Op[] = a
        ? [{ op: 'upsert', entity: 'asset', id: a.id, row: a }]
        : [{ op: 'remove', entity: 'asset', id: removedId as number }];
      hub.publish(Topics.library, ops);
      // dĺžky a prechody položiek v playliste závisia od značiek
      players.playlistChanged(playlist.mainId);
    };
  }

  async start() {
    this.players.resetStaleStatuses();
    await this.http.listen(this.opts.port, this.opts.host ?? '0.0.0.0');
    this.players.pushConfig();
  }

  get port() {
    return this.http.port;
  }

  stop() {
    this.players.dispose();
    this.recorder.dispose();
    this.http.close();
    this.db.close();
  }
}
