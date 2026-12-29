/** Réception MIDI. Écoute toutes les entrées, car MIDIWeb peut relayer le piano par une autre entrée. */

export type MidiState =
  | 'unsupported' // le navigateur ne sait pas recevoir le MIDI (Safari)
  | 'waiting' // autorisation pas encore donnée
  | 'denied'
  | 'none' // aucun piano branché
  | 'detected' // un piano est visible, mais n'a encore rien envoyé
  | 'live'; // des messages du piano ont réellement été reçus

export type MidiEvent =
  | { type: 'on'; note: number; velocity: number; channel: number }
  | { type: 'off'; note: number; velocity: number; channel: number }
  | { type: 'pedal'; controller: number; value: number; channel: number }
  | { type: 'other'; label: string };

export interface Received {
  event: MidiEvent;
  bytes: number[];
  port: string;
  time: number;
}

export interface PortInfo {
  id: string;
  name: string;
  /** Entrée créée par MIDIWeb lui-même : ce n'est pas un piano. */
  internal: boolean;
  messages: number;
}

/** Délai pendant lequel un message identique venant d'une autre entrée est un doublon. */
const DUPLICATE_MS = 40;
const REFRESH_MS = 2000;

const lengthOf = (status: number): number => {
  const kind = status & 0xf0;
  if (kind === 0xc0 || kind === 0xd0 || status === 0xf1 || status === 0xf3) return 2;
  if (status === 0xf2) return 3;
  return status >= 0xf0 ? 1 : 3;
};

/** Découpe un paquet, qui peut contenir plusieurs messages. */
export function split(data: ArrayLike<number>): number[][] {
  const out: number[][] = [];
  let i = 0;
  while (i < data.length) {
    const status = data[i]!;
    if (status < 0x80) {
      i++;
      continue;
    }
    let end = i + lengthOf(status);
    if (status === 0xf0) {
      end = i + 1;
      while (end < data.length && data[end] !== 0xf7) end++;
      end++;
    }
    if (end > data.length && status !== 0xf0) break;
    out.push(Array.from({ length: Math.min(end, data.length) - i }, (_, k) => data[i + k]!));
    i = end;
  }
  return out;
}

export function decode(bytes: number[]): MidiEvent {
  const [status = 0, a = 0, b = 0] = bytes;
  const channel = (status & 0x0f) + 1;
  switch (status & 0xf0) {
    case 0x90:
      // Une note jouée avec une force nulle est, par convention, un relâchement.
      return b > 0
        ? { type: 'on', note: a, velocity: b, channel }
        : { type: 'off', note: a, velocity: 0, channel };
    case 0x80:
      return { type: 'off', note: a, velocity: b, channel };
    case 0xb0:
      return a === 64 || a === 66 || a === 67
        ? { type: 'pedal', controller: a, value: b, channel }
        : { type: 'other', label: `Contrôle ${a} = ${b}` };
    case 0xc0:
      return { type: 'other', label: `Changement de son ${a}` };
    case 0xf0:
      return { type: 'other', label: status === 0xf0 ? 'Message système' : 'Signal système' };
    default:
      return { type: 'other', label: 'Autre message' };
  }
}

/** Signaux envoyés en continu par certains pianos : utiles pour l'état, pas pour la liste. */
const isHeartbeat = (bytes: number[]): boolean => bytes[0] === 0xfe || bytes[0] === 0xf8;

export class Deduplicator {
  private recent = new Map<string, { port: string; time: number }>();

  isDuplicate(bytes: number[], port: string, time: number): boolean {
    const key = bytes.join(',');
    const last = this.recent.get(key);
    if (last && last.port !== port && time - last.time < DUPLICATE_MS) return true;
    this.recent.set(key, { port, time });
    if (this.recent.size > 500) this.recent.clear();
    return false;
  }
}

export class MidiInput {
  state: MidiState = 'waiting';
  error = '';
  ports: PortInfo[] = [];
  total = 0;
  duplicates = 0;

  private access: MIDIAccess | null = null;
  private pending: Promise<void> | null = null;
  private counts = new Map<string, number>();
  private dedupe = new Deduplicator();
  private live = false;

  constructor(
    private readonly onMessage: (m: Received) => void,
    private readonly onChange: () => void,
    /** Le piano a disparu : il faut relâcher les touches restées allumées. */
    private readonly onLost: () => void,
  ) {
    window.setInterval(() => this.access && this.refresh(), REFRESH_MS);
  }

  get deviceName(): string {
    return this.ports.find((p) => !p.internal)?.name ?? '';
  }

  connect(): Promise<void> {
    this.pending ??= this.request().finally(() => (this.pending = null));
    return this.pending;
  }

  private async request(): Promise<void> {
    if (typeof navigator.requestMIDIAccess !== 'function') {
      this.setState('unsupported');
      return;
    }
    try {
      this.error = '';
      this.access = await navigator.requestMIDIAccess();
      this.access.onstatechange = () => this.refresh();
      this.refresh();
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.setState('denied');
    }
  }

  /** Relit la liste des entrées et se rebranche dessus. */
  refresh(): void {
    if (!this.access) return;
    const ports: PortInfo[] = [];
    this.access.inputs.forEach((input) => {
      if (input.state === 'disconnected') return;
      const name = input.name || 'Entrée sans nom';
      input.onmidimessage = (e) => this.receive(e.data, input.id, name);
      ports.push({
        id: input.id,
        name,
        internal: /^MIDIWeb\b/i.test(name),
        messages: this.counts.get(input.id) ?? 0,
      });
    });
    const present = ports.some((p) => !p.internal);
    const changed =
      ports.length !== this.ports.length || ports.some((p, i) => p.id !== this.ports[i]?.id);
    this.ports = ports;
    if (!present && this.live) {
      this.live = false;
      this.onLost();
    }
    this.setState(!present ? 'none' : this.live ? 'live' : 'detected', changed);
  }

  private receive(data: Uint8Array | null, id: string, name: string): void {
    if (!data) return;
    const time = performance.now();
    for (const bytes of split(data)) {
      this.counts.set(id, (this.counts.get(id) ?? 0) + 1);
      const port = this.ports.find((p) => p.id === id);
      if (port) port.messages++;
      if (!this.live && this.ports.some((p) => !p.internal)) {
        this.live = true;
        this.setState('live');
      }
      if (isHeartbeat(bytes)) continue;
      if (this.dedupe.isDuplicate(bytes, id, time)) {
        this.duplicates++;
        continue;
      }
      this.total++;
      this.onMessage({ event: decode(bytes), bytes, port: name, time });
    }
  }

  private setState(state: MidiState, force = false): void {
    if (state === this.state && !force) return;
    this.state = state;
    this.onChange();
  }
}
