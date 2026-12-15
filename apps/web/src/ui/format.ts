import { formatMs } from '@r9/protocol';

export { formatMs };

const pad = (n: number) => String(n).padStart(2, '0');

export function clockTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function clockHm(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const DAYS = ['nedeľa', 'pondelok', 'utorok', 'streda', 'štvrtok', 'piatok', 'sobota'];
const MONTHS = ['januára', 'februára', 'marca', 'apríla', 'mája', 'júna', 'júla', 'augusta', 'septembra', 'októbra', 'novembra', 'decembra'];

export function longDate(ms: number): string {
  const d = new Date(ms);
  return `${DAYS[d.getDay()]} ${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** "m:ss.mmm" na úpravu značiek. */
export function formatPrecise(ms: number | null): string {
  if (ms === null) return '';
  const a = Math.max(0, Math.round(ms));
  const m = Math.floor(a / 60000);
  const s = Math.floor((a % 60000) / 1000);
  const r = a % 1000;
  return `${m}:${pad(s)}.${String(r).padStart(3, '0')}`;
}

/** Prijíma "m:ss", "m:ss.mmm" alebo číslo v sekundách. Prázdny reťazec je null. */
export function parsePrecise(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const m = /^(?:(\d+):)?(\d+)(?:\.(\d{1,3}))?$/.exec(t);
  if (!m) return undefined;
  const min = m[1] ? Number(m[1]) : 0;
  const sec = Number(m[2]);
  const frac = m[3] ? Number(m[3].padEnd(3, '0')) : 0;
  return min * 60000 + sec * 1000 + frac;
}

export const KIND_SHORT: Record<string, string> = {
  song: 'Pesnička', jingle: 'Jingel', ad: 'Reklama', promo: 'Upútavka', news: 'Správy', voice: 'Vstup',
};
