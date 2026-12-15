import { client } from '../net/client';

const cache = new Map<number, Promise<Uint8Array | null>>();

export function fetchPeaks(assetId: number): Promise<Uint8Array | null> {
  let p = cache.get(assetId);
  if (!p) {
    p = fetch(`/peaks/${assetId}?token=${client.token ?? ''}`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? new Uint8Array(b) : null))
      .catch(() => null);
    cache.set(assetId, p);
    if (cache.size > 40) cache.delete(cache.keys().next().value as number);
  }
  return p;
}

export const invalidatePeaks = (assetId: number) => cache.delete(assetId);
export const BUCKET_MS = 20;
