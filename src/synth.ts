/** Son provisoire pour le clavier tactile. Le vrai moteur musical arrive en phase 2. */
export class Synth {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private wave: PeriodicWave | null = null;
  private voices = new Map<number, { gain: GainNode; osc: OscillatorNode }>();

  /** À appeler lors d'un toucher : l'iPad interdit le son avant. */
  unlock(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.out = this.ctx.createGain();
      this.out.gain.value = 0.35;
      this.out.connect(this.ctx.createDynamicsCompressor()).connect(this.ctx.destination);
      const partials = [0, 1, 0.5, 0.28, 0.16, 0.09, 0.05, 0.03];
      this.wave = this.ctx.createPeriodicWave(new Float32Array(partials.length), new Float32Array(partials));
    }
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }

  play(note: number, velocity: number): void {
    if (!this.ctx || !this.out || !this.wave) return;
    this.stop(note);
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.setPeriodicWave(this.wave);
    osc.frequency.value = 440 * 2 ** ((note - 69) / 12);
    // Les notes graves résonnent plus longtemps que les aiguës.
    const decay = 5 * 2 ** ((48 - note) / 24);
    const peak = 0.1 + 0.7 * (velocity / 127) ** 1.5;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.004);
    gain.gain.setTargetAtTime(0, now + 0.004, decay / 3);
    osc.connect(gain).connect(this.out);
    osc.start(now);
    osc.stop(now + decay * 3);
    this.voices.set(note, { gain, osc });
  }

  stop(note: number): void {
    const voice = this.voices.get(note);
    if (!voice || !this.ctx) return;
    this.voices.delete(note);
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, 0.06);
    voice.osc.stop(now + 0.5);
  }

  stopAll(): void {
    for (const note of [...this.voices.keys()]) this.stop(note);
  }
}
