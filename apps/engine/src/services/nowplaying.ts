import { writeFile } from 'node:fs/promises';
import type { AssetKind } from '@r9/protocol';

export interface NowEntry { artist: string; title: string; kind: AssetKind; startedAt: number; durationMs: number }

export class NowPlayingService {
  private current: NowEntry | null = null;
  private next: { artist: string; title: string; kind: AssetKind } | null = null;
  private history: NowEntry[] = [];
  file = '';

  setCurrent(e: NowEntry | null) {
    if (this.current && (!e || e.startedAt !== this.current.startedAt)) {
      this.history.unshift(this.current);
      this.history.length = Math.min(this.history.length, 10);
    }
    this.current = e;
    void this.writeFile();
  }

  setNext(n: { artist: string; title: string; kind: AssetKind } | null) {
    this.next = n;
  }

  json() {
    return { playing: this.current, next: this.next, history: this.history, serverTime: Date.now() };
  }

  text(): string {
    const c = this.current;
    return c ? (c.artist ? `${c.artist} - ${c.title}` : c.title) : '';
  }

  private async writeFile() {
    if (!this.file) return;
    try { await writeFile(this.file, this.text(), 'utf8'); } catch { /* cieľ nemusí byť dostupný, vysielanie to nesmie zastaviť */ }
  }
}
