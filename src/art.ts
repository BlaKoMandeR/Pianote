/** Illustrations originales, dessinées par le code. Elles servent de bannière et de fond de jeu. */
export type Theme =
  | 'joie' | 'lune' | 'classique' | 'films' | 'jeux' | 'dessins' | 'pop' | 'varietes' | 'series' | 'autres';

export const CATEGORIES: Record<string, Theme> = {
  Classique: 'classique',
  Films: 'films',
  'Jeux vidéo': 'jeux',
  'Dessins animés': 'dessins',
  'Pop / Rock': 'pop',
  Variétés: 'varietes',
  Séries: 'series',
  Autres: 'autres',
};

const W = 1600;
const H = 1000;

function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const list = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');
const hill = (y: number, a: number, fill: string) =>
  `<path d="M0 ${y}Q400 ${y - a} 800 ${y}T1600 ${y}V1000H0Z" fill="${fill}"/>`;

const DRAW: Record<Theme, { sky: [string, string, string]; body: () => string }> = {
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
  autres: {
    sky: ['#0b3c49', '#13746b', '#052129'],
    body: () =>
      list(7, (i) => {
        const y = 330 + i * 90;
        return `<path d="M0 ${y}C400 ${y - 170} 500 ${y + 170} 800 ${y}S1300 ${y - 150} 1600 ${y}V1000H0Z" fill="#7de2c3" opacity="${0.08 + i * 0.03}"/>`;
      }),
  },
};

const cache = new Map<Theme, string>();

export function artUrl(theme: Theme): string {
  let url = cache.get(theme);
  if (!url) {
    const { sky, body } = DRAW[theme];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset=".55" stop-color="${sky[1]}"/><stop offset="1" stop-color="${sky[2]}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#s)"/>${body()}</svg>`;
    url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    cache.set(theme, url);
  }
  return url;
}
