import { defineConfig } from 'vite';

// Chemins relatifs : l'application doit marcher dans un sous-dossier (hébergement gratuit).
export default defineConfig({ base: './', build: { target: 'es2022' } });
