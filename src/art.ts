/** Illustrations originales, dessinées par le code. Elles servent de bannière et de fond de jeu. */
export type Theme =
  | 'joie' | 'lune' | 'classique' | 'films' | 'jeux' | 'dessins' | 'pop' | 'varietes' | 'series' | 'moderne' | 'autres';

export const CATEGORIES: Record<string, Theme> = {
  Classique: 'classique',
  'Piano moderne': 'moderne',
  Films: 'films',
  'Jeux vidéo': 'jeux',
  'Dessins animés': 'dessins',
  'Pop / Rock': 'pop',
  Variétés: 'varietes',
  Séries: 'series',
  Autres: 'autres',
};

/** Du plus facile au plus difficile. */
export const LEVELS = ['Débutant', 'Facile', 'Intermédiaire', 'Avancé'];

const W = 1600;
const H = 1000;

function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const list = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');
const hill = (y: number, a: number, fill: string) =>
  `<path d="M0 ${y}Q400 ${y - a} 800 ${y}T1600 ${y}V1000H0Z" fill="${fill}"/>`;

interface Drawing { sky: [string, string, string]; body: () => string }

const DRAW: Record<Theme, Drawing> = {
  joie: {
    sky: ['#ffcf6b', '#f08a3c', '#7a2f3b'],
    body: () =>
      list(24, (i) => {
        const a = (i / 24) * Math.PI * 2;
        const p = (r: number, d: number) => `${800 + Math.cos(a + d) * r} ${540 + Math.sin(a + d) * r}`;
        return `<path d="M${p(250, 0)}L${p(1300, -0.05)}L${p(1300, 0.05)}Z" fill="#fff3d6" opacity=".13"/>`;
      }) + `<circle cx="800" cy="540" r="215" fill="#fff3d6"/>${hill(720, 130, '#8f3a3a')}${hill(810, 110, '#58202f')}${hill(900, 90, '#321422')}`,
  },
  lune: {
    sky: ['#0d1638', '#27407c', '#6d79b8'],
    body: () => {
      const r = random(11);
      return (
        list(110, () => `<circle cx="${r() * W}" cy="${r() * 640}" r="${1 + r() * 2.6}" fill="#fff" opacity="${0.3 + r() * 0.7}"/>`) +
        `<circle cx="800" cy="400" r="330" fill="#fff3c4" opacity=".08"/><circle cx="800" cy="400" r="205" fill="#fff1c9"/><circle cx="735" cy="345" r="34" fill="#ecd9a2"/><circle cx="868" cy="455" r="48" fill="#ecd9a2"/><circle cx="862" cy="318" r="20" fill="#ecd9a2"/>` +
        hill(800, 90, '#1d2c5c') +
        list(11, (i) => {
          const x = i * 150 - 20;
          const y = 800 + (i % 3) * 32;
          return `<path d="M${x} 1000V${y}L${x + 70} ${y - 68}L${x + 140} ${y}V1000Z" fill="#0c1430"/><rect x="${x + 56}" y="${y + 40}" width="28" height="36" rx="4" fill="#ffd77a"/>`;
        })
      );
    },
  },
  classique: {
    sky: ['#3a0f1a', '#7b1f2c', '#2a0a12'],
    body: () =>
      `<ellipse cx="800" cy="470" rx="470" ry="420" fill="#ffd89a" opacity=".22"/><ellipse cx="800" cy="520" rx="300" ry="330" fill="#ffe6bd" opacity=".3"/>` +
      list(16, (i) => {
        const x = i < 8 ? i * 62 : 1600 - (i - 7) * 62;
        return `<path d="M${x} 0h62v1000h-62z" fill="${i % 2 ? '#8e2231' : '#651622'}"/>`;
      }) +
      `<path d="M0 0H1600V110Q1400 210 1200 110T800 110T400 110T0 110Z" fill="#a52a3a"/><path d="M0 850H1600V1000H0Z" fill="#1c070c"/>`,
  },
  films: {
    sky: ['#0c1017', '#1d2a3d', '#0c1017'],
    body: () =>
      `<path d="M800 -40 180 1000H1420Z" fill="#ffe9b8" opacity=".2"/><path d="M800 -40 470 1000H1130Z" fill="#fff4da" opacity=".25"/><circle cx="800" cy="500" r="190" fill="none" stroke="#ffe9b8" stroke-width="26"/><circle cx="800" cy="500" r="30" fill="#ffe9b8"/>` +
      list(5, (i) => {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
        return `<circle cx="${800 + Math.cos(a) * 105}" cy="${500 + Math.sin(a) * 105}" r="42" fill="#ffe9b8"/>`;
      }) +
      list(16, (i) => `<path d="M${i * 100 + 20} 24h60v44h-60zM${i * 100 + 20} 932h60v44h-60z" fill="#ffe9b8" opacity=".5"/>`),
  },
  jeux: {
    sky: ['#1b1464', '#5b2a9d', '#ff6f91'],
    body: () => {
      const r = random(5);
      const layer = (y: number, h: number, fill: string) =>
        list(40, (i) => `<rect x="${i * 40}" y="${y - Math.floor(r() * h) * 40}" width="41" height="1000" fill="${fill}"/>`);
      return (
        list(60, () => `<rect x="${Math.floor(r() * 160) * 10}" y="${Math.floor(r() * 50) * 10}" width="8" height="8" fill="#fff" opacity="${r()}"/>`) +
        `<path d="M680 280h240v40h40v160h-40v40h-240v-40h-40v-160h40z" fill="#ffe066"/>` +
        layer(760, 5, '#3c1a78') + layer(860, 4, '#241052') + layer(960, 3, '#12082e')
      );
    },
  },
  dessins: {
    sky: ['#4cc3ff', '#9be4ff', '#fff2b0'],
    body: () =>
      list(5, (i) => `<circle cx="800" cy="900" r="${680 - i * 58}" fill="none" stroke="${['#ff6b6b', '#ffa94d', '#ffe066', '#69db7c', '#748ffc'][i]}" stroke-width="58"/>`) +
      list(3, (i) => {
        const x = [220, 1290, 760][i]!;
        const y = [300, 240, 170][i]!;
        return `<g fill="#fff"><circle cx="${x}" cy="${y}" r="70"/><circle cx="${x + 85}" cy="${y - 25}" r="90"/><circle cx="${x + 180}" cy="${y}" r="66"/><rect x="${x}" y="${y}" width="180" height="68"/></g>`;
      }) + hill(840, 110, '#5cc26a') + hill(920, 80, '#2f9450'),
  },
  pop: {
    sky: ['#ff2e74', '#a21caf', '#1e1048'],
    body: () => {
      const r = random(23);
      return (
        list(6, (i) => `<circle cx="800" cy="480" r="${120 + i * 110}" fill="none" stroke="#fff" stroke-width="10" opacity="${0.4 - i * 0.06}"/>`) +
        list(40, (i) => {
          const h = 80 + r() * 380;
          return `<rect x="${i * 40 + 6}" y="${1000 - h}" width="28" height="${h}" rx="14" fill="#ffd43b" opacity="${0.55 + (i % 2) * 0.35}"/>`;
        })
      );
    },
  },
  varietes: {
    sky: ['#14213d', '#26547c', '#0b132b'],
    body: () =>
      list(5, (i) => `<path d="M${200 + i * 300} -20 ${20 + i * 260} 1000H${340 + i * 260}Z" fill="${['#ff9f1c', '#ff5d8f', '#ffe066', '#4cc9f0', '#b388ff'][i]}" opacity=".3"/>`) +
      `<circle cx="800" cy="400" r="120" fill="#e8ebf2"/><path d="M688 420h224" stroke="#8e98ab" stroke-width="26"/><path d="M722 500h156l-36 330h-84z" fill="#a9b2c4"/><path d="M0 860H1600V1000H0Z" fill="#070c1c"/>`,
  },
  series: {
    sky: ['#2b1b4d', '#e0607e', '#ffc27a'],
    body: () => {
      const r = random(41);
      return (
        `<circle cx="800" cy="560" r="190" fill="#ffe3ad"/>` +
        list(20, (i) => {
          const y = 480 + r() * 260;
          return `<rect x="${i * 82 - 10}" y="${y}" width="80" height="600" fill="#24143d"/>${list(6, (k) => (r() > 0.45 ? `<rect x="${i * 82 + 8 + (k % 2) * 28}" y="${y + 26 + Math.floor(k / 2) * 56}" width="16" height="26" fill="#ffd98a"/>` : ''))}`;
        })
      );
    },
  },
  moderne: {
    sky: ['#1a2540', '#5b6c9c', '#e3b7b0'],
    body: () =>
      `<circle cx="800" cy="430" r="170" fill="#ffeedd" opacity=".9"/><path d="M0 560H1600V1000H0Z" fill="#2c3a63"/>` +
      list(7, (i) => `<ellipse cx="800" cy="${610 + i * 24}" rx="${150 + i * 105}" ry="${9 + i * 5}" fill="none" stroke="#ffeedd" stroke-width="5" opacity="${0.6 - i * 0.07}"/>`) +
      list(16, (i) => `<rect x="${i * 100 + 2}" y="800" width="96" height="220" rx="10" fill="#f4f1f3"/>`) +
      list(16, (i) => ([2, 6].includes(i % 7) ? '' : `<rect x="${i * 100 + 70}" y="800" width="60" height="118" rx="7" fill="#141b30"/>`)) +
      `<path d="M0 790H1600V806H0Z" fill="#141b30"/>`,
  },
  autres: {
    sky: ['#0b3c49', '#13746b', '#052129'],
    body: () =>
      list(7, (i) => {
        const y = 330 + i * 90;
        return `<path d="M0 ${y}C400 ${y - 170} 500 ${y + 170} 800 ${y}S1300 ${y - 150} 1600 ${y}V1000H0Z" fill="#7de2c3" opacity="${0.08 + i * 0.03}"/>`;
      }),
  },
};

const balloon = (x: number, y: number, s: number, a: string, b: string) =>
  `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 130C-60 80-130 40-130-40A130 130 0 0 1 130-40C130 40 60 80 0 130Z" fill="${a}"/><path d="M0 130C-24 80-62 40-62-40Q-62-140 0-170Q62-140 62-40C62 40 24 80 0 130Z" fill="${b}"/><path d="M-24 118-18 172M24 118 18 172" stroke="#4a2430" stroke-width="5"/><rect x="-26" y="170" width="52" height="40" rx="8" fill="#6b3a2c"/></g>`;
const flower = (x: number, y: number, s: number, fill: string) =>
  `<path d="M${x} ${y}Q${x + 12} ${y + 90} ${x} 1000" stroke="#1f3a26" stroke-width="9" fill="none"/><g transform="translate(${x} ${y}) scale(${s})">${list(6, (i) => `<ellipse transform="rotate(${i * 60})" cy="-34" rx="21" ry="34" fill="${fill}"/>`)}<circle r="17" fill="#5b2a1e"/></g>`;
const roof = (x: number, y: number, w: number, fill: string, lit: string) =>
  `<path d="M${x} 1000V${y}L${x + w / 2} ${y - w * 0.42}L${x + w} ${y}V1000Z" fill="${fill}"/><path d="M${x + w * 0.68} ${y - w * 0.4}h${w * 0.13}v${w * 0.36}h${-w * 0.13}z" fill="${fill}"/>${lit}`;
const pane = (x: number, y: number) =>
  `<rect x="${x - 6}" y="${y}" width="44" height="58" rx="5" fill="#ffd77a"/><path d="M${x + 16} ${y}v58M${x - 6} ${y + 28}h44" stroke="#8a6a2f" stroke-width="5"/>`;

/**
 * Fonds de jeu propres à un morceau. À l'écran, le haut est coupé et passe sous les commandes :
 * le sujet reste entre 40 et 92 % de la hauteur, et là où passent le moins de notes du morceau.
 */
const BACKDROPS: Partial<Record<Theme, Drawing>> = {
  joie: {
    sky: ['#f4a94a', '#ee7f45', '#a23f4c'],
    body: () => {
      const r = random(17);
      const colors = ['#ffd84d', '#ff6f61', '#fff0d0', '#ff9ec4'];
      return (
        list(16, (i) => `<path transform="rotate(${i * 22.5} 800 690)" d="M800 690L2300 620V760Z" fill="#fff3d6" opacity=".12"/>`) +
        `<circle cx="800" cy="690" r="230" fill="#fff3d6" opacity=".25"/><circle cx="800" cy="690" r="160" fill="#fff0c8"/>` +
        hill(730, 90, '#94404a') + hill(800, 80, '#6d2f43') +
        balloon(270, 545, 1.05, '#e9484d', '#ffd45c') + balloon(1330, 560, 1.2, '#2f8f9d', '#fff0d0') + balloon(1055, 470, 0.5, '#ffd45c', '#e9484d') +
        hill(880, 50, '#43203a') +
        list(22, (i) => flower(i * 76 + r() * 26, 850 + r() * 70, 0.62 + r() * 0.34, colors[i % 4]!))
      );
    },
  },
  lune: {
    sky: ['#0b1333', '#20376f', '#5566a8'],
    body: () => {
      const r = random(11);
      return (
        list(120, () => `<circle cx="${r() * W}" cy="${r() * 720}" r="${1.4 + r() * 3}" fill="#fff" opacity="${0.3 + r() * 0.7}"/>`) +
        // Le croissant de lune, avec Pierrot assis dessus, sa plume à la main.
        `<g transform="translate(-370)"><circle cx="1210" cy="600" r="290" fill="#fff3c4" opacity=".1"/><path d="M1130 385A215 215 0 1 0 1412 655A190 190 0 0 1 1130 385Z" fill="#ffeab0"/></g>` +
        `<g transform="translate(892 585)"><path d="M-46 66Q10 44 58 66L88 170 58 178 28 104-8 106-14 184-46 184Z" fill="#d3daf0"/><path d="M-58 84Q-66-10-24-62H24Q66-10 66 84Q4 100-58 84Z" fill="#fff"/><path d="M58 176h46v16H54ZM-48 182H4v16h-52Z" fill="#141c3e"/><path d="M-30-36Q-96-10-104 34L-82 42Q-66 8-22-2Z" fill="#f4f6ff"/><path d="M-94 36Q-150-20-138-92Q-96-46-90 34Z" fill="#8fd0ff"/><path d="M28-40Q80-4 78 50L56 54Q48 14 16-4Z" fill="#dfe4f6"/><ellipse cy="-58" rx="50" ry="17" fill="#fff"/><circle cy="-96" r="36" fill="#ffe9da"/><path d="M-38-100A38 38 0 0 1 38-100Q0-122-38-100Z" fill="#141c3e"/><path d="M-20-88v8M10-88v8M-14-74Q-4-66 6-74" stroke="#141c3e" stroke-width="5" fill="none" stroke-linecap="round"/><g fill="#141c3e"><circle cy="-22" r="7"/><circle cy="10" r="7"/><circle cy="42" r="7"/></g></g>` +
        hill(850, 60, '#1a2856') +
        roof(-60, 760, 300, '#0c1430', pane(20, 800) + pane(130, 800)) + roof(210, 830, 240, '#121c40', pane(310, 862)) +
        roof(430, 870, 210, '#0c1430', pane(490, 894)) + roof(620, 900, 230, '#121c40', '') + roof(830, 890, 220, '#0c1430', pane(900, 908)) +
        roof(1030, 905, 230, '#121c40', '') + roof(1240, 895, 210, '#0c1430', pane(1330, 912)) + roof(1430, 860, 260, '#121c40', pane(1520, 890))
      );
    },
  },
};

const cache = new Map<string, string>();

export function artUrl(theme: Theme, use: 'cover' | 'background' = 'cover'): string {
  const key = `${theme} ${use}`;
  let url = cache.get(key);
  if (!url) {
    const { sky, body } = (use === 'background' && BACKDROPS[theme]) || DRAW[theme];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset=".55" stop-color="${sky[1]}"/><stop offset="1" stop-color="${sky[2]}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#s)"/>${body()}</svg>`;
    url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    cache.set(key, url);
  }
  return url;
}
