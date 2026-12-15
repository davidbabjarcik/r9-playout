import { useEffect, useRef, useState } from 'react';
import { BUCKET_MS, fetchPeaks } from './peaks';

export interface WaveMarker { key: string; ms: number; color: string; label: string }
export interface WaveRegion { startMs: number; endMs: number; color: string }
export interface View { startMs: number; spanMs: number }

interface Props {
  assetId: number | null;
  durationMs: number;
  className?: string;
  /** Aktuálna pozícia (ms v súbore), volá sa každý snímok; null skryje čiaru. */
  getPos?: () => number | null;
  markers?: WaveMarker[];
  regions?: WaveRegion[];
  view?: View;
  onSeek?: (ms: number) => void;
  onMarkerDrag?: (key: string, ms: number) => void;
  onWheelZoom?: (anchorMs: number, factor: number) => void;
  revision?: number;
}

export function Wave({ assetId, durationMs, className, getPos, markers = [], regions = [], view, onSeek, onMarkerDrag, onWheelZoom, revision = 0 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState<Uint8Array | null>(null);
  const [size, setSize] = useState({ w: 300, h: 60 });
  const drag = useRef<string | null>(null);
  const v = view ?? { startMs: 0, spanMs: Math.max(1, durationMs) };

  useEffect(() => {
    let live = true;
    setPeaks(null);
    if (assetId != null) void fetchPeaks(assetId).then((p) => live && setPeaks(p));
    return () => { live = false; };
  }, [assetId, revision]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: Math.max(50, el.clientWidth), h: Math.max(20, el.clientHeight) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const mid = size.h / 2;
    const css = getComputedStyle(document.documentElement);
    for (const r of regions) {
      const x0 = ((r.startMs - v.startMs) / v.spanMs) * size.w;
      const x1 = ((r.endMs - v.startMs) / v.spanMs) * size.w;
      g.fillStyle = r.color;
      g.fillRect(x0, 0, Math.max(1, x1 - x0), size.h);
    }
    if (!peaks) return;
    g.fillStyle = css.getPropertyValue('--text-2') || '#aaa';
    for (let x = 0; x < size.w; x++) {
      const b0 = Math.floor(((v.startMs + (x / size.w) * v.spanMs)) / BUCKET_MS);
      const b1 = Math.max(b0 + 1, Math.floor(((v.startMs + ((x + 1) / size.w) * v.spanMs)) / BUCKET_MS));
      let lo = 255;
      let hi = 0;
      for (let b = b0; b < b1; b++) {
        const l = peaks[b * 2];
        const h = peaks[b * 2 + 1];
        if (l === undefined || h === undefined) continue;
        if (l < lo) lo = l;
        if (h > hi) hi = h;
      }
      if (hi < lo) continue;
      const y0 = mid - ((hi - 128) / 128) * mid;
      const y1 = mid - ((lo - 128) / 128) * mid;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }, [peaks, size, v.startMs, v.spanMs, regions]);

  useEffect(() => {
    if (!getPos) return;
    let raf = 0;
    const tick = () => {
      const el = head.current;
      if (el) {
        const p = getPos();
        if (p == null || p < v.startMs || p > v.startMs + v.spanMs) el.style.display = 'none';
        else {
          el.style.display = 'block';
          el.style.transform = `translateX(${((p - v.startMs) / v.spanMs) * size.w}px)`;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getPos, v.startMs, v.spanMs, size.w]);

  const msAt = (clientX: number) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return 0;
    return Math.max(0, Math.min(durationMs, v.startMs + ((clientX - r.left) / r.width) * v.spanMs));
  };

  const onDown = (e: React.PointerEvent) => {
    if (!onSeek && !onMarkerDrag) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const ms = msAt(e.clientX);
    const tol = (8 / size.w) * v.spanMs;
    const hit = onMarkerDrag ? markers.find((m) => Math.abs(m.ms - ms) <= tol) : undefined;
    if (hit) drag.current = hit.key;
    else onSeek?.(ms);
  };
  const onMove = (e: React.PointerEvent) => {
    if (drag.current) onMarkerDrag?.(drag.current, Math.round(msAt(e.clientX)));
  };
  const onUp = () => { drag.current = null; };

  useEffect(() => {
    const el = wrap.current;
    if (!el || !onWheelZoom) return;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      onWheelZoom(msAt(e.clientX), e.deltaY > 0 ? 1.25 : 0.8);
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  });

  return (
    <div ref={wrap} className={className} style={{ position: 'relative', overflow: 'hidden' }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block' }} />
      {markers.map((m, mi) => {
        const x = ((m.ms - v.startMs) / v.spanMs) * size.w;
        if (x < -2 || x > size.w + 2) return null;
        return (
          <div key={m.key} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: 0, transform: `translateX(${x}px)`, pointerEvents: 'none' }}>
            <div style={{ position: 'absolute', top: 0, bottom: 0, width: 2, background: m.color, marginLeft: -1 }} />
            <div style={{ position: 'absolute', top: 2 + (mi % 3) * 18, left: 4, padding: '0 0.3rem', borderRadius: 3, fontSize: 12, fontWeight: 700, background: m.color, color: 'oklch(0.15 0.01 260)', whiteSpace: 'nowrap' }}>{m.label}</div>
          </div>
        );
      })}
      <div ref={head} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: 2, background: 'var(--text)', display: 'none', pointerEvents: 'none' }} />
    </div>
  );
}
