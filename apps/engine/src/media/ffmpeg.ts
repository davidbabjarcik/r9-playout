import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const req = createRequire(__filename);

function resolveBin(envName: string, pkg: string, fallback: string): string {
  if (process.env[envName]) return process.env[envName] as string;
  try {
    const m = req(pkg);
    const p = typeof m === 'string' ? m : m?.path;
    if (p) return p as string;
  } catch { /* balík nie je k dispozícii, použije sa systémový */ }
  return fallback;
}

export const FFMPEG = resolveBin('R9_FFMPEG', 'ffmpeg-static', 'ffmpeg');
export const FFPROBE = resolveBin('R9_FFPROBE', 'ffprobe-static', 'ffprobe');

function runCapture(bin: string, args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ stdout, stderr, code: code ?? -1 }));
  });
}

export interface ProbeResult {
  durationMs: number;
  format: string;
  bitrateKbps: number | null;
  sampleRate: number | null;
  channels: number | null;
  tags: Record<string, string>;
}

export async function probe(file: string): Promise<ProbeResult> {
  const r = await runCapture(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (r.code !== 0) throw new Error('Súbor sa nepodarilo prečítať: ' + r.stderr.split('\n')[0]);
  const j = JSON.parse(r.stdout) as {
    format?: { duration?: string; bit_rate?: string; format_name?: string; tags?: Record<string, string> };
    streams?: { codec_type?: string; codec_name?: string; sample_rate?: string; channels?: number; bit_rate?: string; tags?: Record<string, string> }[];
  };
  const a = j.streams?.find((s) => s.codec_type === 'audio');
  if (!a) throw new Error('Súbor neobsahuje zvuk');
  const tags: Record<string, string> = {};
  for (const src of [j.format?.tags, a.tags]) {
    for (const [k, v] of Object.entries(src ?? {})) tags[k.toLowerCase()] = String(v);
  }
  const br = Number(j.format?.bit_rate ?? a.bit_rate);
  return {
    durationMs: Math.round(Number(j.format?.duration ?? 0) * 1000),
    format: a.codec_name ?? j.format?.format_name ?? '',
    bitrateKbps: Number.isFinite(br) && br > 0 ? Math.round(br / 1000) : null,
    sampleRate: a.sample_rate ? Number(a.sample_rate) : null,
    channels: a.channels ?? null,
    tags,
  };
}

/** Integrovaná hlasitosť podľa EBU R128 (LUFS). */
export async function measureLoudness(file: string): Promise<number | null> {
  const r = await runCapture(FFMPEG, ['-nostats', '-hide_banner', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const idx = r.stderr.lastIndexOf('Summary:');
  const tail = idx >= 0 ? r.stderr.slice(idx) : r.stderr;
  const m = /I:\s+(-?[\d.]+)\s+LUFS/.exec(tail);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) && v > -70 ? v : null;
}

export const PEAK_BUCKET_MS = 20;
const PEAK_RATE = 8000;
const SAMPLES_PER_BUCKET = (PEAK_RATE * PEAK_BUCKET_MS) / 1000;

export interface PeaksResult {
  /** Dvojice (min, max) po bajtoch, 128 = ticho. */
  data: Uint8Array;
  /** Prvý milisekundový bod, kde zvuk presiahne prah (ticho na začiatku). */
  firstSoundMs: number;
}

export function computePeaks(file: string): Promise<PeaksResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(PEAK_RATE), '-f', 's16le', '-'], { windowsHide: true });
    const out: number[] = [];
    let carry: Buffer = Buffer.alloc(0);
    let min = 32767;
    let max = -32768;
    let n = 0;
    let firstSound = -1;
    const flush = () => {
      const lo = Math.round((min / 32768) * 127) + 128;
      const hi = Math.round((max / 32768) * 127) + 128;
      out.push(Math.max(0, Math.min(255, lo)), Math.max(0, Math.min(255, hi)));
      if (firstSound < 0 && Math.max(Math.abs(min), Math.abs(max)) > 330) firstSound = out.length / 2 - 1;
      min = 32767; max = -32768; n = 0;
    };
    p.stdout.on('data', (chunk: Buffer) => {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const usable = buf.length - (buf.length % 2);
      for (let i = 0; i < usable; i += 2) {
        const v = buf.readInt16LE(i);
        if (v < min) min = v;
        if (v > max) max = v;
        if (++n >= SAMPLES_PER_BUCKET) flush();
      }
      carry = buf.subarray(usable);
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (n > 0) flush();
      if (code !== 0 && out.length === 0) return reject(new Error('Dekódovanie zlyhalo'));
      resolve({ data: Uint8Array.from(out), firstSoundMs: Math.max(0, firstSound) * PEAK_BUCKET_MS });
    });
  });
}
