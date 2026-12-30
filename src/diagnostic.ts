import { TINTS, drawKeyboard, fit } from './canvas';
import { frenchOf, isOnKeyboard, letterOf, octaveOf } from './notes';
import { FULL_VIEW } from './view';
import type { PressedKeys } from './keys-state';
import type { MidiInput, Received } from './midi';

const PEDALS: Record<number, string> = { 64: 'Pédale forte', 66: 'Pédale tonale', 67: 'Pédale douce' };
const LOG_SIZE = 60;
const byId = (id: string) => document.getElementById(id)!;

export const noteName = (note: number): string => `${frenchOf(note)} (${letterOf(note)}${octaveOf(note)})`;

/** Écran qui montre ce que l'iPad reçoit réellement du piano, sans rien simuler. */
export class Diagnostic {
  readonly dialog = byId('diagnostic') as HTMLDialogElement;
  private log: Received[] = [];
  private pedals = new Map<number, number>();
  private last: { note: number; velocity: number; down: boolean } | null = null;
  private scheduled = false;

  constructor(
    private readonly midi: MidiInput,
    private readonly pressed: PressedKeys,
    private readonly stateText: () => string,
    private readonly soundText: () => string,
    testSound: () => void,
  ) {
    byId('diag-clear').onclick = () => {
      this.log = [];
      this.draw();
    };
    byId('diag-test').onclick = () => {
      testSound();
      window.setTimeout(() => this.draw(), 400);
    };
    window.setInterval(() => this.dialog.open && this.draw(), 1000);
  }

  open(): void {
    this.dialog.showModal();
    this.draw();
  }

  receive(m: Received): void {
    const e = m.event;
    if (e.type === 'on') this.last = { note: e.note, velocity: e.velocity, down: true };
    if (e.type === 'off' && this.last?.note === e.note) this.last.down = false;
    if (e.type === 'pedal') this.pedals.set(e.controller, e.value);
    this.log.unshift(m);
    this.log.length = Math.min(this.log.length, LOG_SIZE);
    if (this.dialog.open) this.draw();
  }

  draw(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.render();
    });
  }

  private render(): void {
    byId('diag-state').textContent = this.stateText();
    byId('diag-sound').textContent = this.soundText();
    const { ctx, w, h } = fit(byId('diag-keys') as HTMLCanvasElement);
    ctx.clearRect(0, 0, w, h);
    drawKeyboard(ctx, { view: FULL_VIEW, letters: false, tint: (n) => (this.pressed.has(n) ? TINTS.played : null), x: 0, y: 0, w, h });

    const rows: [string, string][] = this.last
      ? [
          ['Note', isOnKeyboard(this.last.note) ? noteName(this.last.note) : 'Hors du clavier'],
          ['Numéro', String(this.last.note)],
          ['Force', `${this.last.velocity} sur 127`],
          ['État', this.last.down ? 'Enfoncée' : 'Relâchée'],
        ]
      : [['Note', 'Aucune pour l’instant']];
    for (const [c, value] of this.pedals) rows.push([PEDALS[c]!, value > 0 ? `Appuyée (${value})` : 'Relâchée']);
    byId('diag-note').replaceChildren(
      ...rows.flatMap(([k, v]) => [element('dt', k), element('dd', v)]),
    );

    byId('diag-ports').replaceChildren(
      ...(this.midi.ports.length === 0
        ? [element('li', 'Aucune')]
        : this.midi.ports.map((p) => {
            const li = element('li', `${p.name} `);
            const count = `${p.messages} message${p.messages > 1 ? 's' : ''}`;
            li.append(element('small', p.internal ? `entrée interne de MIDIWeb, ${count}` : count));
            return li;
          })),
    );

    const { total, duplicates } = this.midi;
    byId('diag-count').textContent = `${total}${duplicates > 0 ? `, ${duplicates} doublons ignorés` : ''}`;
    byId('diag-log').replaceChildren(
      ...(this.log.length === 0
        ? [element('li', 'Joue une touche sur le piano.')]
        : this.log.map((m) => {
            const li = document.createElement('li');
            li.append(element('b', describe(m)), element('span', m.bytes.slice(0, 6).join(' ')));
            return li;
          })),
    );
  }
}

function describe({ event: e }: Received): string {
  if (e.type === 'on') return `Jouée : ${noteName(e.note)}, force ${e.velocity}`;
  if (e.type === 'off') return `Relâchée : ${noteName(e.note)}`;
  if (e.type === 'pedal') return `${PEDALS[e.controller]} : ${e.value > 0 ? 'appuyée' : 'relâchée'}`;
  return e.label;
}

function element(tag: string, text: string): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
