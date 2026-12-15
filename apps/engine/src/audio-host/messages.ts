import type { Markers, MidiBinding, OutputMode, PlayerId } from '@r9/protocol';

/** Príkazy z hlavného procesu (engine) do audio hostu. */
export type HostCommand =
  | {
      type: 'load'; player: PlayerId; loadId: number; assetId: number; url: string;
      gainDb: number; device: string; markers: Markers; durationMs: number;
      introLoops: number; cutAtMs: number | null;
    }
  | { type: 'start'; player: PlayerId }
  | { type: 'stop'; player: PlayerId; fadeMs: number }
  | { type: 'eject'; player: PlayerId }
  | { type: 'chain'; from: PlayerId; to: PlayerId; startAtEngineMs: number; fadeFromMs: number; curve: 'linear' | 'equal_power' }
  | { type: 'unchain'; from: PlayerId }
  | { type: 'cut'; player: PlayerId; atEngineMs: number }
  | { type: 'jingle'; url: string; gainDb: number; device: string; fireId: number }
  | {
      type: 'config'; outputMode: OutputMode; deviceDefault: string; deviceByPlayer: Partial<Record<PlayerId, string>>;
      midiInputId: string; midiBindings: MidiBinding[]; stopOnFaderClose: boolean;
    }
  | { type: 'learn'; player: PlayerId | null; action: 'start' | 'stop' | 'cueNext' | null }
  | { type: 'devices' };

export type StartVia = 'cmd' | 'midi' | 'chain';

/** Udalosti z audio hostu do hlavného procesu. */
export type HostEvent =
  | { type: 'ready' }
  | { type: 'loaded'; player: PlayerId; loadId: number; ok: boolean; error?: string }
  | { type: 'started'; player: PlayerId; loadId: number; atEngineMs: number; via: StartVia; latencyMs?: number }
  | { type: 'ended'; player: PlayerId; loadId: number; atEngineMs: number; playedMs: number; reason: 'end' | 'stop' | 'cut' | 'error' }
  | { type: 'anchor'; player: PlayerId; loadId: number; posMs: number; atEngineMs: number }
  | { type: 'midi.learned'; binding: MidiBinding }
  | { type: 'midi.cueNext'; player: PlayerId }
  | { type: 'midi.log'; message: string }
  | { type: 'devices'; inputs: { id: string; name: string }[]; outputs: { id: string; label: string }[] }
  | { type: 'error'; message: string };

export interface AudioBridge {
  send(cmd: HostCommand): void;
  onEvent(cb: (ev: HostEvent) => void): void;
}
