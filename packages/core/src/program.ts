/** Čistá logika plánovania programu: dátumy semestra a import tabuliek z Google Sheets (CSV). */

export const norm = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const two = (n: number) => String(n).padStart(2, '0');
export const isoDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const parseIso = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12, 0, 0, 0); // poludnie, aby posun letného času nezmenil deň
};
export const addDaysIso = (iso: string, n: number): string => {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return isoDate(d);
};

/** ISO dátum prvého dňa týždňa `week` (1 = týždeň, v ktorom je začiatok semestra). Začiatok semestra sa posunie na pondelok. */
export function weekStart(semesterStart: string, week: number): string {
  const d = parseIso(semesterStart);
  const dow = (d.getDay() + 6) % 7; // 0 = pondelok
  d.setDate(d.getDate() - dow + (week - 1) * 7);
  return isoDate(d);
}

/** Dátumy daného dňa v týždni (1 = pondelok až 7 = nedeľa) pre rozsah týždňov semestra. */
export function slotDates(semesterStart: string, weekFrom: number, weekTo: number, day: number): { week: number; date: string }[] {
  const out: { week: number; date: string }[] = [];
  for (let w = weekFrom; w <= weekTo; w++) out.push({ week: w, date: addDaysIso(weekStart(semesterStart, w), day - 1) });
  return out;
}

/** Čas začiatku slotu v ms miestneho času pre dátum a minúty od polnoci. */
export function slotMs(date: string, minutes: number): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 0, minutes, 0, 0).getTime();
}

/* ---------------------------------------------------------------- CSV */

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => first.split(c).length - 1;
  const delim = [';', '\t', ','].map((c) => ({ c, n: count(c) })).sort((a, b) => b.n - a.n)[0]!;
  const sep = delim.n > 0 ? delim.c : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/* ------------------------------------------------------- Štruktúra */

const DAYS: [RegExp, number][] = [
  [/^(po|pon|pondelok)$/, 1], [/^(ut|uto|utorok)$/, 2], [/^(st|str|streda)$/, 3], [/^(st|stv|stvrtok)$/, 4],
  [/^(pi|pia|piatok)$/, 5], [/^(so|sob|sobota)$/, 6], [/^(ne|ned|nedela)$/, 7],
];
/** Štvrtok a streda majú po odstránení diakritiky rovnaké skratky, preto sa rozlišujú podľa pôvodného zápisu. */
export function parseDay(label: string): number | null {
  const raw = label.trim().toLowerCase().replace(/\.$/, '');
  if (/^št/.test(raw)) return 4;
  const n = norm(raw);
  if (n === 'st') return 3;
  for (const [re, d] of DAYS) if (re.test(n) && !(d === 4 && n === 'st')) return d;
  return null;
}

export interface TimeRange { startMin: number; endMin: number | null }
export function parseTimeRange(text: string): TimeRange | null {
  const m = text.trim().match(/^(\d{1,2})[:.](\d{2})(?:\s*[-–—]\s*(\d{1,2})[:.](\d{2}))?$/);
  if (!m) return null;
  const a = Number(m[1]) * 60 + Number(m[2]);
  if (a > 24 * 60 || Number(m[2]) > 59) return null;
  if (m[3] === undefined) return { startMin: a, endMin: null };
  let b = Number(m[3]) * 60 + Number(m[4]);
  if (b <= a) b += 24 * 60; // 23:00–01:00 pokračuje po polnoci
  return { startMin: a, endMin: b };
}

export interface CellInfo { show: string; hosts: string[]; automat: boolean }
/** Rozloží text bunky typu „Ranná káva (Anna, Peter)“, „Ranná káva: Anna + Peter“ alebo „Automat (Jana)“. */
export function parseSlotCell(cell: string): CellInfo | null {
  const t = cell.trim().replace(/\s+/g, ' ');
  if (!t || /^[-–—]$/.test(t)) return null;
  let show = t;
  let rest = '';
  const paren = t.match(/^(.*?)\s*\((.*)\)\s*$/);
  if (paren) { show = paren[1]!.trim(); rest = paren[2]!; } else {
    const colon = t.match(/^(.*?)\s*[:\-–—]\s+(.*)$/);
    if (colon) { show = colon[1]!.trim(); rest = colon[2]!; }
  }
  const hosts = rest.split(/\s*(?:,|;|\+|\/|\ba\b|\band\b)\s*/i).map((h) => h.trim()).filter(Boolean);
  const automat = norm(show) === 'automat';
  return { show: automat ? 'Automat' : show, hosts, automat };
}

export interface StructureSlot extends TimeRange { day: number; cell: CellInfo }
export interface ParsedStructure { slots: StructureSlot[]; problems: string[] }

/** Štruktúra: prvý riadok sú dni, prvý stĺpec časy, bunky obsahujú reláciu a moderátorov. */
export function parseStructure(rows: string[][]): ParsedStructure {
  const problems: string[] = [];
  const slots: StructureSlot[] = [];
  if (rows.length < 2) return { slots, problems: ['Tabuľka nemá žiadne riadky'] };
  const head = rows[0]!;
  const dayCols: { col: number; day: number }[] = [];
  head.forEach((h, i) => { if (i > 0) { const d = parseDay(h); if (d) dayCols.push({ col: i, day: d }); } });
  if (dayCols.length === 0) return { slots, problems: ['V prvom riadku sa nenašli názvy dní (Po, Ut, St, Št, Pi, So, Ne)'] };
  rows.slice(1).forEach((r, ri) => {
    const time = parseTimeRange(r[0] ?? '');
    if (!time) { if ((r[0] ?? '').trim()) problems.push(`Riadok ${ri + 2}: čas „${r[0]}“ sa nepodarilo prečítať`); return; }
    for (const { col, day } of dayCols) {
      const cell = parseSlotCell(r[col] ?? '');
      if (cell) slots.push({ day, ...time, cell });
    }
  });
  return { slots, problems };
}

/* ------------------------------------------------------------ Plán */

export interface PlanEntry {
  date: string;
  startMin: number;
  show: string;
  hosts: string[];
  status: 'normal' | 'substitute' | 'recorded' | 'cancelled';
  substitute: string;
  note: string;
}

export function parseDate(text: string): string | null {
  const t = text.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${two(Number(m[2]))}-${two(Number(m[3]))}`;
  m = t.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  if (m) return `${m[3]}-${two(Number(m[2]))}-${two(Number(m[1]))}`;
  return null;
}

/** Plán vysielania: stĺpce Dátum, Čas, Relácia, Moderátori a Poznámka (záskok, záznam, zrušené). */
export function parsePlan(rows: string[][]): { entries: PlanEntry[]; problems: string[] } {
  const problems: string[] = [];
  const entries: PlanEntry[] = [];
  if (rows.length < 2) return { entries, problems: ['Tabuľka nemá žiadne riadky'] };
  const head = rows[0]!.map((h) => norm(h));
  const find = (...names: string[]) => head.findIndex((h) => names.some((n) => h.startsWith(n)));
  const cDate = find('datum'); const cTime = find('cas'); const cShow = find('relacia'); const cHost = find('moderator'); const cNote = find('poznamka', 'zmena');
  if (cDate < 0 || cTime < 0 || cShow < 0) return { entries, problems: ['Chýba stĺpec Dátum, Čas alebo Relácia'] };
  rows.slice(1).forEach((r, ri) => {
    const date = parseDate(r[cDate] ?? '');
    const time = parseTimeRange(r[cTime] ?? '');
    const cell = parseSlotCell(r[cShow] ?? '');
    if (!date || !time || !cell) { if (r.some((c) => c.trim())) problems.push(`Riadok ${ri + 2}: dátum, čas alebo relácia sa nedá prečítať`); return; }
    const hosts = cHost >= 0 ? (r[cHost] ?? '').split(/\s*(?:,|;|\+|\/)\s*/).map((h) => h.trim()).filter(Boolean) : cell.hosts;
    const note = cNote >= 0 ? (r[cNote] ?? '').trim() : '';
    const n = norm(note);
    let status: PlanEntry['status'] = 'normal';
    let substitute = '';
    if (/zrusen/.test(n)) status = 'cancelled';
    else if (/zaznam/.test(n)) status = 'recorded';
    else {
      const m = note.match(/z[áa]skok\s*[:\-–]?\s*(.+)$/i);
      if (m) { status = 'substitute'; substitute = m[1]!.trim(); }
    }
    entries.push({ date, startMin: time.startMin, show: cell.show, hosts, status, substitute, note });
  });
  return { entries, problems };
}
