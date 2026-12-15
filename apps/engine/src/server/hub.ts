import type { Op, ServerMessage } from '@r9/protocol';

export interface Subscriber {
  send(msg: ServerMessage): void;
}

type SnapshotFn = () => Record<string, unknown[]>;

/** Rozposiela zmeny po témach. Každá téma má vlastné rastúce číslo revízie. */
export class Hub {
  private subs = new Map<string, Set<Subscriber>>();
  private revs = new Map<string, number>();
  private snapshots: { match: (topic: string) => boolean; fn: (topic: string) => Record<string, unknown[]> }[] = [];

  registerSnapshot(match: (topic: string) => boolean, fn: (topic: string) => Record<string, unknown[]>) {
    this.snapshots.push({ match, fn });
  }

  rev(topic: string) {
    return this.revs.get(topic) ?? 0;
  }

  subscribe(topic: string, sub: Subscriber): boolean {
    const snap = this.snapshots.find((s) => s.match(topic));
    if (!snap) return false;
    let set = this.subs.get(topic);
    if (!set) this.subs.set(topic, (set = new Set()));
    set.add(sub);
    sub.send({ t: 'snap', topic, rev: this.rev(topic), rows: snap.fn(topic) });
    return true;
  }

  resync(topic: string, sub: Subscriber) {
    const snap = this.snapshots.find((s) => s.match(topic));
    if (snap) sub.send({ t: 'snap', topic, rev: this.rev(topic), rows: snap.fn(topic) });
  }

  unsubscribe(topic: string, sub: Subscriber) {
    this.subs.get(topic)?.delete(sub);
  }

  drop(sub: Subscriber) {
    for (const set of this.subs.values()) set.delete(sub);
  }

  publish(topic: string, ops: Op[]) {
    if (ops.length === 0) return;
    const rev = this.rev(topic) + 1;
    this.revs.set(topic, rev);
    const set = this.subs.get(topic);
    if (!set || set.size === 0) return;
    const msg: ServerMessage = { t: 'evt', topic, rev, ops };
    for (const s of set) s.send(msg);
  }
}
