/** Touches enfoncées. Une même touche peut être tenue par le piano et par un doigt à la fois. */
export class PressedKeys {
  private held = new Map<number, Map<string, number>>();

  press(note: number, source: string, velocity: number): void {
    const sources = this.held.get(note) ?? new Map<string, number>();
    sources.set(source, velocity);
    this.held.set(note, sources);
  }

  /** Renvoie vrai si plus rien ne tient la touche. */
  release(note: number, source: string): boolean {
    const sources = this.held.get(note);
    if (!sources) return false;
    sources.delete(source);
    if (sources.size > 0) return false;
    this.held.delete(note);
    return true;
  }

  releaseSource(source: string): number[] {
    return this.notes().filter((note) => this.held.get(note)!.has(source) && this.release(note, source));
  }

  has(note: number): boolean {
    return this.held.has(note);
  }

  velocity(note: number): number {
    return Math.max(0, ...(this.held.get(note)?.values() ?? []));
  }

  notes(): number[] {
    return [...this.held.keys()].sort((a, b) => a - b);
  }
}
