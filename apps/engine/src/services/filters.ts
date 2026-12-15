import type { FilterCmp, FilterField, FilterNode } from '@r9/protocol';
import { AppError } from './library';

const lastEditor = (field?: string) =>
  `(SELECT u.name FROM history h LEFT JOIN users u ON u.id = h.user_id WHERE h.entity = 'asset' AND h.entity_id = a.id AND h.action = 'update'${field ? ` AND h.field = '${field}'` : ''} ORDER BY h.id DESC LIMIT 1)`;

/** Povolené polia filtra a ich SQL výraz. Žiadny názov stĺpca neprichádza od klienta. */
const COLUMNS: Record<FilterField, { sql: string; text: boolean }> = {
  kind: { sql: 'a.kind', text: true },
  title: { sql: 'a.title', text: true },
  artist: { sql: 'a.artist', text: true },
  album: { sql: 'a.album', text: true },
  year: { sql: 'a.year', text: false },
  genre: { sql: 'a.genre', text: true },
  isrc: { sql: 'a.isrc', text: true },
  composer: { sql: 'a.composer', text: true },
  publisher: { sql: 'a.publisher', text: true },
  bitrateKbps: { sql: 'a.bitrate_kbps', text: false },
  loudnessLufs: { sql: 'a.loudness_lufs', text: false },
  durationS: { sql: '(a.duration_ms / 1000.0)', text: false },
  advertiser: { sql: 'a.advertiser', text: true },
  adAuthor: { sql: 'a.ad_author', text: true },
  cdId: { sql: 'a.cd_id', text: false },
  cdTrack: { sql: 'a.cd_track', text: false },
  categoryId: { sql: 'a.category_id', text: false },
  lyrics: { sql: 'a.lyrics', text: true },
  tempoBpm: { sql: 'a.tempo_bpm', text: false },
  energy: { sql: 'a.energy', text: false },
  vocal: { sql: 'a.vocal', text: true },
  era: { sql: 'a.era', text: false },
  mood: { sql: 'a.mood', text: true },
  lastEditor: { sql: lastEditor(), text: true },
  introEditor: { sql: lastEditor('intro_end_ms'), text: true },
  outroEditor: { sql: lastEditor('outro_start_ms'), text: true },
};

const NUM_OPS: Partial<Record<FilterCmp, string>> = { lt: '<', lte: '<=', gt: '>', gte: '>=' };

type Built = { sql: string; params: (string | number)[] };

function leaf(n: { field: FilterField; cmp: FilterCmp; value?: string | number }): Built {
  const col = COLUMNS[n.field];
  if (!col) throw new AppError('BAD_REQUEST', 'Neznáme pole filtra');
  const isEmpty = col.text ? `(${col.sql} IS NULL OR ${col.sql} = '')` : `${col.sql} IS NULL`;
  if (n.cmp === 'empty') return { sql: isEmpty, params: [] };
  if (n.cmp === 'notEmpty') return { sql: `NOT ${isEmpty}`, params: [] };
  if (n.value === undefined || n.value === '') throw new AppError('BAD_REQUEST', 'Podmienka filtra nemá hodnotu');
  if (n.cmp === 'contains') {
    return { sql: `${col.sql} LIKE ? ESCAPE '\\'`, params: [`%${String(n.value).replace(/[\\%_]/g, '\\$&')}%`] };
  }
  if (n.cmp === 'eq' || n.cmp === 'ne') {
    const neg = n.cmp === 'ne';
    if (col.text) return { sql: `${neg ? 'NOT ' : ''}COALESCE(${col.sql}, '') = ? COLLATE NOCASE`, params: [String(n.value)] };
    const v = Number(n.value);
    if (!Number.isFinite(v)) throw new AppError('BAD_REQUEST', 'Hodnota musí byť číslo');
    return { sql: `${col.sql} ${neg ? '!=' : '='} ?`, params: [v] };
  }
  const op = NUM_OPS[n.cmp];
  const v = Number(n.value);
  if (!op || !Number.isFinite(v)) throw new AppError('BAD_REQUEST', 'Porovnanie vyžaduje číslo');
  // prázdna hodnota nikdy nevyhovuje porovnaniu (napr. bitrate pod 128 nezahŕňa súbory bez údaja)
  return { sql: `(${col.sql} IS NOT NULL AND ${col.sql} ${op} ?)`, params: [v] };
}

function walk(n: FilterNode, depth: number, count: { n: number }): Built {
  if (depth > 4 || ++count.n > 30) throw new AppError('BAD_REQUEST', 'Filter je príliš zložitý');
  if ('op' in n) {
    const parts = n.items.map((i) => walk(i, depth + 1, count)).filter((p) => p.sql);
    if (parts.length === 0) return { sql: '', params: [] };
    return { sql: '(' + parts.map((p) => p.sql).join(n.op === 'and' ? ' AND ' : ' OR ') + ')', params: parts.flatMap((p) => p.params) };
  }
  return leaf(n);
}

export function filterToSql(n: FilterNode): Built {
  return walk(n, 0, { n: 0 });
}
