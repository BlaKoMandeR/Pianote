/** Profils gardés sur l'iPad, sans mot de passe. Chacun a ses scores et ses réglages ; les morceaux sont communs. */
export interface Profile {
  id: string;
  name: string;
}

export const KEY = 'pianote.profils';
/** Premier profil : il garde les scores et réglages faits avant l'arrivée des profils. */
export const FIRST = '1';
const COLORS = ['#ffc247', '#a583f5', '#3ddc97', '#4a9dff', '#ff8f87', '#f59a3b'];

export class Profiles {
  list: Profile[] = [{ id: FIRST, name: 'Joueur 1' }];
  private currentId = FIRST;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { list: Profile[]; current: string } | null;
      if (saved && Array.isArray(saved.list) && saved.list.length > 0) {
        this.list = saved.list;
        this.currentId = saved.list.some((p) => p.id === saved.current) ? saved.current : saved.list[0]!.id;
      }
    } catch {
      // Profils illisibles : on repart du premier, sans toucher aux scores.
    }
  }

  get current(): Profile {
    return this.list.find((p) => p.id === this.currentId) ?? this.list[0]!;
  }

  color(profile: Profile): string {
    return COLORS[this.list.indexOf(profile) % COLORS.length]!;
  }

  choose(id: string): void {
    this.currentId = id;
    this.save();
  }

  add(name: string): Profile {
    const profile = { id: `p${Date.now()}`, name };
    this.list.push(profile);
    this.save();
    return profile;
  }

  rename(id: string, name: string): void {
    const profile = this.list.find((p) => p.id === id);
    if (profile) profile.name = name;
    this.save();
  }

  remove(id: string): void {
    if (this.list.length < 2) return;
    this.list = this.list.filter((p) => p.id !== id);
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ list: this.list, current: this.current.id }));
    } catch {
      // Stockage indisponible : les profils restent valables jusqu'à la fermeture.
    }
  }
}
