import { useEffect, useState } from 'react';
import { engineNow } from '../net/store';

/** Čas enginu, obnovovaný v zadanom intervale (ms). */
export function useNow(intervalMs = 200): number {
  const [now, setNow] = useState(engineNow);
  useEffect(() => {
    const t = setInterval(() => setNow(engineNow()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
