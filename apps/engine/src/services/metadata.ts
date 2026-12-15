import type { MetaCandidate } from '@r9/protocol';
import { AppError } from './library';

export type FetchFn = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer>;
}>;

const UA = 'R9Playout/0.3';
const MIN_GAP_MS = 1100; // MusicBrainz dovoľuje najviac jednu požiadavku za sekundu

interface MbRecording {
  id: string; title: string; score?: number;
  'artist-credit'?: { name?: string; artist?: { name?: string } }[];
  releases?: { id: string; title: string; date?: string }[];
  isrcs?: string[];
}

/** Dohľadanie údajov na MusicBrainz, obalu v Cover Art Archive a textu pesničky. Siete sa dotýka iba na pokyn používateľa. */
export class MetadataService {
  private last = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private fetchFn: FetchFn = globalThis.fetch as unknown as FetchFn) {}

  private throttled<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const wait = this.last + MIN_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      return fn();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async get(url: string): Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }> {
    try {
      return await this.fetchFn(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
    } catch {
      throw new AppError('BAD_REQUEST', 'Služba nie je dostupná, skontroluj pripojenie na internet');
    }
  }

  async lookup(artist: string, title: string): Promise<MetaCandidate[]> {
    const esc = (v: string) => v.replace(/["\\]/g, ' ').trim();
    if (!esc(title)) throw new AppError('BAD_REQUEST', 'Zadaj názov skladby');
    const q = `recording:"${esc(title)}"${esc(artist) ? ` AND artist:"${esc(artist)}"` : ''}`;
    const res = await this.throttled(() => this.get(`https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(q)}&fmt=json&limit=8`));
    if (!res.ok) throw new AppError('BAD_REQUEST', `MusicBrainz odpovedal chybou ${res.status}`);
    const j = (await res.json()) as { recordings?: MbRecording[] };
    return (j.recordings ?? []).map((r) => {
      const rel = r.releases?.[0];
      const year = Number.parseInt((rel?.date ?? '').slice(0, 4), 10);
      return {
        recordingId: r.id,
        title: r.title,
        artist: (r['artist-credit'] ?? []).map((c) => c.name ?? c.artist?.name ?? '').join('').trim(),
        album: rel?.title ?? '',
        year: Number.isFinite(year) ? year : null,
        isrc: r.isrcs?.[0] ?? '',
        releaseId: rel?.id ?? '',
        score: r.score ?? 0,
      };
    });
  }

  /** Obal z Cover Art Archive; null, ak pre vydanie neexistuje. */
  async cover(releaseId: string): Promise<Buffer | null> {
    if (!/^[0-9a-f-]{36}$/i.test(releaseId)) return null;
    const res = await this.throttled(() => this.get(`https://coverartarchive.org/release/${releaseId}/front-500`));
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }

  async lyrics(artist: string, title: string): Promise<string | null> {
    if (!artist.trim() || !title.trim()) throw new AppError('BAD_REQUEST', 'Na hľadanie textu treba interpreta aj názov');
    const res = await this.get(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist.trim())}/${encodeURIComponent(title.trim())}`);
    if (!res.ok) return null;
    const j = (await res.json()) as { lyrics?: string };
    return j.lyrics?.trim() || null;
  }
}
