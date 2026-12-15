/** Migrácie sa len pridávajú na koniec, existujúce sa nikdy nemenia. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pin_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );
  CREATE TABLE history (
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    user_id INTEGER,
    entity TEXT NOT NULL,
    entity_id INTEGER,
    action TEXT NOT NULL,
    field TEXT,
    old_value TEXT,
    new_value TEXT
  );
  CREATE INDEX history_entity ON history(entity, entity_id, ts);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

  CREATE TABLE assets (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'song',
    title TEXT NOT NULL DEFAULT '',
    artist TEXT NOT NULL DEFAULT '',
    album TEXT NOT NULL DEFAULT '',
    year INTEGER,
    genre TEXT NOT NULL DEFAULT '',
    isrc TEXT NOT NULL DEFAULT '',
    composer TEXT NOT NULL DEFAULT '',
    publisher TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL,
    file_hash TEXT NOT NULL,
    format TEXT NOT NULL DEFAULT '',
    bitrate_kbps INTEGER,
    sample_rate INTEGER,
    channels INTEGER,
    duration_ms INTEGER NOT NULL,
    loudness_lufs REAL,
    gain_db_auto REAL,
    gain_db_manual REAL,
    advertiser TEXT NOT NULL DEFAULT '',
    ad_author TEXT NOT NULL DEFAULT '',
    cd_id INTEGER,
    cd_track INTEGER,
    lyrics TEXT NOT NULL DEFAULT '',
    added_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX assets_hash ON assets(file_hash);
  CREATE INDEX assets_kind ON assets(kind);
  CREATE TABLE markers (
    asset_id INTEGER PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
    cue_in_ms INTEGER NOT NULL DEFAULT 0,
    intro_end_ms INTEGER,
    outro_start_ms INTEGER,
    mix_start_ms INTEGER,
    mix_end_ms INTEGER,
    fade_in_ms INTEGER NOT NULL DEFAULT 0,
    fade_out_ms INTEGER NOT NULL DEFAULT 0,
    loop_start_ms INTEGER,
    loop_end_ms INTEGER,
    loop_default_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE playlists (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'custom'
  );
  CREATE TABLE playlist_items (
    id INTEGER PRIMARY KEY,
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    order_key TEXT NOT NULL,
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL,
    fixed_time_ms INTEGER,
    fixed_policy TEXT NOT NULL DEFAULT 'none',
    output TEXT,
    pause_after INTEGER NOT NULL DEFAULT 0,
    transition_json TEXT,
    intro_loops INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'planned',
    cut_at_ms INTEGER
  );
  CREATE INDEX items_order ON playlist_items(playlist_id, order_key);

  CREATE TABLE jingle_pages (id INTEGER PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL);
  CREATE TABLE jingle_buttons (
    id INTEGER PRIMARY KEY,
    page_id INTEGER NOT NULL REFERENCES jingle_pages(id) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    label TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#3a6ea5',
    shortcut TEXT NOT NULL DEFAULT '',
    UNIQUE(page_id, slot)
  );

  CREATE TABLE asrun (
    id INTEGER PRIMARY KEY,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    asset_id INTEGER,
    kind TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    isrc TEXT NOT NULL DEFAULT '',
    composer TEXT NOT NULL DEFAULT '',
    publisher TEXT NOT NULL DEFAULT '',
    player TEXT NOT NULL DEFAULT '',
    played_ms INTEGER,
    playlist_item_id INTEGER,
    user_id INTEGER
  );
  CREATE INDEX asrun_time ON asrun(started_at);
  `,
  `
  ALTER TABLE users ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET created_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE created_at = 0;
  CREATE TABLE user_profiles (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    layout_json TEXT,
    active INTEGER NOT NULL DEFAULT 0,
    UNIQUE(user_id, name)
  );
  `,
  `
  ALTER TABLE assets ADD COLUMN category_id INTEGER;
  ALTER TABLE assets ADD COLUMN cover_path TEXT NOT NULL DEFAULT '';
  ALTER TABLE assets ADD COLUMN mb_recording_id TEXT NOT NULL DEFAULT '';
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color TEXT NOT NULL DEFAULT '#3a6ea5',
    kind TEXT NOT NULL DEFAULT 'music'
  );
  CREATE TABLE hooks (
    id INTEGER PRIMARY KEY,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL
  );
  CREATE TABLE asset_links (
    id INTEGER PRIMARY KEY,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    target_asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '',
    UNIQUE(asset_id, kind, target_asset_id)
  );
  CREATE TABLE cds (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    barcode TEXT NOT NULL DEFAULT '',
    shelf_code TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE saved_filters (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id INTEGER NOT NULL,
    shared INTEGER NOT NULL DEFAULT 0,
    query_json TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE assets ADD COLUMN tempo_bpm INTEGER;
  ALTER TABLE assets ADD COLUMN energy INTEGER;
  ALTER TABLE assets ADD COLUMN vocal TEXT NOT NULL DEFAULT '';
  ALTER TABLE assets ADD COLUMN era INTEGER;
  ALTER TABLE assets ADD COLUMN mood TEXT NOT NULL DEFAULT '';
  CREATE TABLE sched_rules (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
  CREATE TABLE format_clocks (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    note TEXT NOT NULL DEFAULT '',
    slots_json TEXT NOT NULL
  );
  CREATE TABLE plans (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    from_ms INTEGER NOT NULL,
    to_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    created_by INTEGER
  );
  CREATE TABLE plan_items (
    id INTEGER PRIMARY KEY,
    plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    hour_ms INTEGER NOT NULL,
    pos INTEGER NOT NULL,
    slot_json TEXT NOT NULL,
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    at_ms INTEGER NOT NULL DEFAULT 0,
    violations TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX plan_items_plan ON plan_items(plan_id, hour_ms, pos);
  `,
  `
  CREATE TABLE semesters (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    start_date TEXT NOT NULL,
    week_from INTEGER NOT NULL,
    week_to INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE shows (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    note TEXT NOT NULL DEFAULT '',
    tune_asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    jingle_asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    clock_id INTEGER REFERENCES format_clocks(id) ON DELETE SET NULL
  );
  CREATE TABLE show_elements (
    id INTEGER PRIMARY KEY,
    show_id INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    pos INTEGER NOT NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    offset_min INTEGER
  );
  CREATE TABLE structure_slots (
    id INTEGER PRIMARY KEY,
    semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    day INTEGER NOT NULL,
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    show_id INTEGER REFERENCES shows(id) ON DELETE SET NULL,
    automat INTEGER NOT NULL DEFAULT 0,
    responsible_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(semester_id, day, start_min)
  );
  CREATE TABLE slot_hosts (
    slot_id INTEGER NOT NULL REFERENCES structure_slots(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (slot_id, user_id)
  );
  CREATE TABLE broadcasts (
    id INTEGER PRIMARY KEY,
    semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    slot_id INTEGER NOT NULL REFERENCES structure_slots(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    week INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'normal',
    substitute_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    recording_asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    playlist_id INTEGER REFERENCES playlists(id) ON DELETE SET NULL,
    UNIQUE(slot_id, date)
  );
  CREATE INDEX broadcasts_date ON broadcasts(semester_id, date);
  CREATE TABLE contests (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    mechanism TEXT NOT NULL DEFAULT '',
    show_id INTEGER REFERENCES shows(id) ON DELETE SET NULL,
    date TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'planned',
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE contest_entries (
    id INTEGER PRIMARY KEY,
    contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    recording_asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    sent_at INTEGER,
    is_winner INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE smtp_settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
  `,
];
