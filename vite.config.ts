import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' => i percorsi sono relativi, quindi la build funziona anche in una
// sottocartella (es. GitHub Pages: https://utente.github.io/nome-repo/).
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
