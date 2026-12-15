import { Topics, type Op, type Presence, type Role } from '@r9/protocol';

type Publish = (topic: string, ops: Op[]) => void;

interface Entry { row: Presence; close: () => void }

/** Zoznam pripojených klientov a ich prihlásených používateľov. */
export class PresenceService {
  private map = new Map<string, Entry>();
  private n = 0;
  constructor(private publish: Publish) {}

  add(user: { id: number; name: string; role: Role }, client: string, device: string, close: () => void): string {
    const id = `k${++this.n}`;
    const row: Presence = { id, userId: user.id, name: user.name, role: user.role, client, device, since: Date.now() };
    this.map.set(id, { row, close });
    this.publish(Topics.users, [{ op: 'upsert', entity: 'presence', id, row }]);
    return id;
  }

  remove(id: string) {
    if (this.map.delete(id)) this.publish(Topics.users, [{ op: 'remove', entity: 'presence', id }]);
  }

  list(): Presence[] {
    return [...this.map.values()].map((e) => e.row);
  }

  /** Po zmene roly alebo mena sa údaje spojení aktualizujú. */
  refreshUser(user: { id: number; name: string; role: Role }) {
    for (const e of this.map.values()) {
      if (e.row.userId !== user.id) continue;
      e.row = { ...e.row, name: user.name, role: user.role };
      this.publish(Topics.users, [{ op: 'upsert', entity: 'presence', id: e.row.id, row: e.row }]);
    }
  }

  /** Odpojí všetky spojenia používateľa (zablokovanie, zmena PIN-u). */
  kick(userId: number, exceptId?: string) {
    for (const e of [...this.map.values()]) if (e.row.userId === userId && e.row.id !== exceptId) e.close();
  }
}
