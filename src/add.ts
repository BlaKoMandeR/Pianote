import { notesFrom, writeMidi, type Activity, type Amount, type Heard } from './heard';
import type { Synth } from './synth';
import { button, el, h, input, plural } from './ui';

type Step = 'choose' | 'record' | 'convert' | 'done';
const AMOUNTS: [Amount, string][] = [['less', 'Moins'], ['normal', 'Normal'], ['more', 'Plus']];
const PREVIEW_SECONDS = 20;
const MAX_RECORD_SECONDS = 12 * 60;

const errorText = (e: unknown, otherwise: string) => (e instanceof Error && e.message ? e.message : otherwise);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Fenêtre d'ajout : un fichier MIDI, un enregistrement audio, ou une prise au micro. */
export class AddSong {
  private readonly dialog = el<HTMLDialogElement>('add');
  /** Change à chaque annulation, pour ignorer un travail devenu inutile. */
  private turn = 0;
  private heard: Activity | null = null;
  private notes: Heard[] = [];
  private amount: Amount = 'normal';
  private recorder: MediaRecorder | null = null;
  private timer = 0;
  private wake: WakeLockSentinel | null = null;

  constructor(
    private readonly save: (file: File) => Promise<void>,
    private readonly synth: Synth,
  ) {
    input('add-song').onchange = () => {
      const file = this.take('add-song');
      if (file) void this.finish(file);
    };
    input('add-audio').onchange = () => {
      const file = this.take('add-audio');
      if (!file) return;
      input('add-title').value = file.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim();
      void this.convert(file);
    };
    button('add-mic').onclick = () => void this.record();
    button('mic-stop').onclick = () => this.recorder?.stop();
    button('add-preview').onclick = () => this.preview();
    this.dialog.addEventListener('close', () => this.cancel());
    // Un appui sur Échap ne doit pas perdre une longue conversion.
    this.dialog.addEventListener('cancel', (e) => {
      if (this.step !== 'choose') e.preventDefault();
    });
    el('add-amount').replaceChildren(...AMOUNTS.map(([value, label]) => {
      const choice = h('button', { onclick: () => {
        this.amount = value;
        this.showNotes();
      } }, label);
      choice.type = 'button';
      choice.setAttribute('role', 'radio');
      choice.dataset.value = value;
      return choice;
    }));
    el('add-done').addEventListener('submit', (e) => {
      e.preventDefault();
      const title = input('add-title').value.trim() || 'Sans titre';
      void this.finish(new File([writeMidi(this.notes)], `${title}.mid`, { type: 'audio/midi' }));
    });
  }

  open(): void {
    this.go('choose');
    this.say();
    this.dialog.showModal();
    // Prépare la conversion à l'avance, pour qu'elle marche ensuite sans Internet.
    void import('./transcribe').then((t) => t.prepare()).catch(() => {});
  }

  private step: Step = 'choose';

  private go(step: Step): void {
    this.step = step;
    for (const s of ['choose', 'record', 'convert', 'done']) el(`add-${s}`).hidden = s !== step;
  }

  private say(text = ''): void {
    el('add-message').textContent = text;
    el('add-message').hidden = !text;
  }

  private take(id: string): File | undefined {
    const file = input(id).files?.[0];
    input(id).value = '';
    this.say();
    return file;
  }

  private async finish(file: File): Promise<void> {
    try {
      await this.save(file);
      this.dialog.close();
    } catch (e) {
      this.say(errorText(e, 'Ce morceau n’a pas pu être ajouté.'));
    }
  }

  private cancel(): void {
    this.turn++;
    this.heard = null;
    this.notes = [];
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.quiet();
    this.sleep();
  }

  private async stayAwake(): Promise<void> {
    this.wake ??= (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
  }

  private sleep(): void {
    void this.wake?.release().catch(() => {});
    this.wake = null;
  }

  private async record(): Promise<void> {
    const turn = this.turn;
    this.say();
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    let stream: MediaStream;
    try {
      if (session) session.type = 'play-and-record';
      // Ces corrections sont faites pour la voix : elles abîment la musique.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      if (session) session.type = 'playback';
      return this.say('Le micro n’est pas disponible. Autorise-le pour MIDIWeb dans les Réglages de l’iPad, ou choisis un fichier audio.');
    }
    const end = () => {
      window.clearInterval(this.timer);
      stream.getTracks().forEach((t) => t.stop());
      if (session) session.type = 'playback';
    };
    if (turn !== this.turn) return end();
    let recorder: MediaRecorder;
    const parts: Blob[] = [];
    try {
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => parts.push(e.data);
      recorder.onstop = () => {
        end();
        this.recorder = null;
        if (turn !== this.turn) return;
        input('add-title').value = '';
        void this.convert(new Blob(parts, { type: recorder.mimeType }));
      };
      recorder.start();
    } catch {
      end();
      return this.say('L’enregistrement au micro ne marche pas ici. Choisis plutôt un fichier audio.');
    }
    this.recorder = recorder;
    this.go('record');
    void this.stayAwake();
    const start = Date.now();
    const show = () => {
      const seconds = (Date.now() - start) / 1000;
      el('mic-time').textContent = clock(seconds);
      if (seconds > MAX_RECORD_SECONDS - 5 && recorder.state === 'recording') recorder.stop();
    };
    show();
    this.timer = window.setInterval(show, 500);
  }

  private async convert(source: Blob): Promise<void> {
    const turn = this.turn;
    this.go('convert');
    this.progress(0);
    void this.stayAwake();
    try {
      const { readAudio, listen, Cancelled } = await import('./transcribe').catch(() => {
        throw new Error('La première conversion a besoin d’Internet. Connecte l’iPad, puis réessaie.');
      });
      try {
        const audio = await readAudio(source);
        const heard = await listen(audio, (part) => turn === this.turn && this.progress(part), () => turn !== this.turn);
        if (turn !== this.turn) return;
        this.heard = heard;
      } catch (e) {
        if (e instanceof Cancelled) return;
        throw e;
      }
      if (notesFrom(this.heard, 'normal').length < 4) throw new Error('Pianote n’a presque pas entendu de notes. Essaie un enregistrement plus net, avec du piano seul.');
      this.amount = 'normal';
      this.go('done');
      this.showNotes();
    } catch (e) {
      if (turn !== this.turn) return;
      this.go('choose');
      this.say(errorText(e, 'La conversion n’a pas marché. Essaie un autre enregistrement.'));
    } finally {
      if (turn === this.turn) this.sleep();
    }
  }

  private progress(part: number): void {
    const percent = Math.floor(part * 100);
    el('add-percent').textContent = `${percent}\u00a0%`;
    (el('add-bar').firstElementChild as HTMLElement).style.width = `${percent}%`;
  }

  private showNotes(): void {
    this.quiet();
    this.notes = this.heard ? notesFrom(this.heard, this.amount) : [];
    el('add-count').textContent = `${plural(this.notes.length, 'note trouvée', 'notes trouvées')}, tempo et mains estimés.`;
    button('add-create').disabled = button('add-preview').disabled = this.notes.length === 0;
    el('add-amount').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === this.amount)));
  }

  private stopPreview = 0;

  /** Fait entendre le début avec le son de Pianote, pour choisir le bon nombre de notes. */
  private preview(): void {
    if (this.stopPreview) return this.quiet();
    const first = this.notes[0]!.start;
    const part = this.notes.filter((n) => n.start < first + PREVIEW_SECONDS);
    const ctx = this.synth.unlock();
    this.synth.prepare(part.map((n) => n.note));
    const at = ctx.currentTime + 0.2;
    for (const n of part) this.synth.play(n.note, 45 + 65 * Math.min(1, n.strength), at + n.start - first, n.end - n.start);
    button('add-preview').textContent = 'Arrêter';
    this.stopPreview = window.setTimeout(() => this.quiet(), (PREVIEW_SECONDS + 1) * 1000);
  }

  private quiet(): void {
    if (!this.stopPreview) return;
    window.clearTimeout(this.stopPreview);
    this.stopPreview = 0;
    this.synth.stopAll();
    button('add-preview').textContent = 'Écouter le début';
  }
}
