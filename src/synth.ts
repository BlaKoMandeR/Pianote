/**
 * Son de piano calculé par l'application, sans fichier à télécharger.
 * Chaque hauteur est fabriquée une seule fois, puis rejouée.
 */
const RATE = 32000;
const SECONDS = 3.5;
/** Un modèle toutes les trois touches : les voisines en sont déduites. */
const STEP = 3;

interface Voice {
  note: number;
  gain: GainNode;
  source: AudioBufferSourceNode;
  /** Note tenue par un doigt, à arrêter au relâchement. */
  held: boolean;
}

const frequency = (note: number) => 440 * 2 ** ((note - 69) / 12);

function render(ctx: BaseAudioContext, note: number): AudioBuffer {
  const length = Math.floor(RATE * SECONDS);
  const buffer = ctx.createBuffer(1, length, RATE);
  const data = buffer.getChannelData(0);
  const f0 = frequency(note);
  const decay = 1.9 * 2 ** ((60 - note) / 20);
  const partials = Math.min(16, Math.floor((RATE * 0.45) / f0));
  for (let p = 1; p <= partials; p++) {
    // Les cordes d'un piano sont légèrement « fausses » dans l'aigu : c'est ce qui les rend vivantes.
    const f = f0 * p * Math.sqrt(1 + 0.0004 * p * p);
    const level = (p === 1 ? 1 : 0.85 / p ** 1.25) * (p % 7 === 0 ? 0.3 : 1);
    const tau = decay / (1 + 0.45 * (p - 1));
    for (const detune of [-0.0004, 0.0004]) {
      // Oscillateur récursif : bien plus rapide qu'un sinus par échantillon.
      const w = (2 * Math.PI * f * (1 + detune)) / RATE;
      const k = 2 * Math.cos(w);
      const fall = Math.exp(-1 / (tau * RATE));
      let y1 = 0;
      let y2 = -Math.sin(w);
      let amp = level * 0.5;
      for (let i = 0; i < length && amp > 1e-4; i++) {
        const y = k * y1 - y2;
        y2 = y1;
        y1 = y;
        data[i]! += y * amp;
        amp *= fall;
      }
    }
  }
  // Petit choc du marteau, puis attaque et fin adoucies.
  let seed = note * 7919;
  for (let i = 0; i < RATE * 0.02; i++) {
    seed = (seed * 16807) % 2147483647;
    data[i]! += (seed / 2147483647 - 0.5) * 0.25 * Math.exp(-i / (RATE * 0.004));
  }
  const attack = RATE * 0.002;
  const release = RATE * 0.3;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    data[i]! *= Math.min(1, i / attack, (length - i) / release);
    peak = Math.max(peak, Math.abs(data[i]!));
  }
  for (let i = 0; i < length; i++) data[i]! /= peak;
  return buffer;
}

export class Synth {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private models = new Map<number, AudioBuffer>();
  private voices = new Set<Voice>();
  private level = 0.8;

  /** À appeler lors d'un toucher : l'iPad interdit le son avant. */
  unlock(): AudioContext {
    if (this.stuck || this.ctx?.state === 'closed') this.close();
    if (!this.ctx) {
      // Sur iPad, joue le son même si le mode silencieux est actif.
      const session = (navigator as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.out = this.ctx.createGain();
      this.out.gain.value = this.level;
      this.out.connect(this.ctx.createDynamicsCompressor()).connect(this.ctx.destination);
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Le moteur ne répond plus : il sera refait au prochain toucher, car l'iPad l'exige. */
  stuck = false;

  private close(): void {
    this.stuck = false;
    this.voices.clear();
    void this.ctx?.close().catch(() => {});
    this.ctx = this.out = null;
  }

  /** État du son, pour le diagnostic. */
  get report(): string {
    return this.ctx ? `${this.ctx.state}, ${this.ctx.currentTime.toFixed(1)} s, ${this.ctx.sampleRate} Hz${this.stuck ? ', bloqué' : ''}` : 'pas encore démarré';
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  set volume(value: number) {
    this.level = value;
    if (this.out) this.out.gain.value = value;
  }

  /** Prépare les sons d'un morceau, pour ne pas ralentir le jeu. */
  prepare(notes: Iterable<number>): void {
    for (const note of new Set(notes)) this.model(note);
  }

  private model(note: number): { buffer: AudioBuffer; base: number } {
    const base = Math.round(note / STEP) * STEP;
    let buffer = this.models.get(base);
    if (!buffer) {
      buffer = render(this.ctx!, base);
      this.models.set(base, buffer);
    }
    return { buffer, base };
  }

  /** Joue une note. Sans `duration`, elle dure jusqu'à `release`. */
  play(note: number, velocity: number, when = 0, duration?: number, level = 1): void {
    if (!this.ctx || !this.out) return;
    const at = Math.max(this.ctx.currentTime, when);
    const { buffer, base } = this.model(note);
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    const tone = this.ctx.createBiquadFilter();
    const force = velocity / 127;
    source.buffer = buffer;
    source.playbackRate.value = frequency(note) / frequency(base);
    // Plus la note est jouée fort, plus elle est brillante.
    tone.type = 'lowpass';
    tone.frequency.value = Math.min(14000, frequency(note) * 3 + 600 + 7000 * force * force);
    gain.gain.value = (0.05 + 0.4 * force ** 1.4) * level;
    source.connect(tone).connect(gain).connect(this.out);
    source.start(at);
    const voice: Voice = { note, gain, source, held: duration === undefined };
    this.voices.add(voice);
    source.onended = () => this.voices.delete(voice);
    if (duration !== undefined) this.fade(voice, at + duration);
  }

  private fade(voice: Voice, at: number): void {
    voice.gain.gain.setTargetAtTime(0, at, 0.07);
    voice.source.stop(at + 0.5);
  }

  release(note: number): void {
    for (const voice of this.voices) {
      if (!voice.held || voice.note !== note) continue;
      voice.held = false;
      this.fade(voice, this.ctx!.currentTime);
    }
  }

  stopAll(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const { gain, source } of this.voices) {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.02);
      source.stop(now + 0.15);
    }
    this.voices.clear();
  }
}
