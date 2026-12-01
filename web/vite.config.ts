import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En desarrollo, Vite sirve la página en el puerto 5173 y le pasa al servidor
// de la API (puerto 3000) todo lo que empieza con /api. Así el navegador ve un
// solo origen y no hace falta CORS. En producción lo mismo lo hace Nginx (#42).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.API_URL ?? 'http://localhost:3000',
        rewrite: (ruta) => ruta.replace(/^\/api/, ''),
      },
    },
  },
});
