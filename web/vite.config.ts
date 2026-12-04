import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Content-Security-Policy (CSP) de la página: la lista de lo que el navegador
// puede cargar y ejecutar. Si alguien lograra meter un <script> o un
// onerror="..." en la página (XSS), el navegador no lo corre: no está en la
// lista. Es la segunda línea de defensa; la primera es que React escapa todo
// lo que muestra.
//
// La página solo usa cosas propias: su JS, su CSS, sus imágenes (y las chicas
// que Vite mete como data:) y la API en /api (mismo origen). Nada de afuera.
const CSP_PRODUCCION: Record<string, string> = {
  'default-src': "'self'",
  'script-src': "'self'",
  'style-src': "'self'",
  'img-src': "'self' data:",
  'font-src': "'self'",
  // fetch a /api, incluido el seguimiento en vivo (SSE).
  'connect-src': "'self'",
  'object-src': "'none'",
  'base-uri': "'self'",
  'form-action': "'self'",
  // Que ningún otro sitio pueda mostrar la página en un iframe (clickjacking).
  'frame-ancestors': "'none'",
};

// En desarrollo Vite necesita tres excepciones, solo acá:
// - script 'unsafe-inline': el script chico que agrega React para recargar
//   los componentes en caliente va dentro del HTML;
// - style 'unsafe-inline': Vite inyecta el CSS con <style> desde JS;
// - connect ws:: la conexión con la que Vite avisa que cambió un archivo.
const CSP_DESARROLLO: Record<string, string> = {
  ...CSP_PRODUCCION,
  'script-src': "'self' 'unsafe-inline'",
  'style-src': "'self' 'unsafe-inline'",
  'connect-src': "'self' ws://localhost:5173",
};

const comoTexto = (csp: Record<string, string>) =>
  Object.entries(csp)
    .map(([directiva, valor]) => `${directiva} ${valor}`)
    .join('; ');

// Al construir (npm run build) la CSP queda también dentro del index.html,
// como <meta>: así vale la sirva quien la sirva (Nginx, #42). frame-ancestors
// no funciona en un <meta>, por eso además va como encabezado (preview, y
// Nginx cuando llegue).
function cspEnElHtml(): Plugin {
  const { 'frame-ancestors': _soloEnEncabezado, ...enMeta } = CSP_PRODUCCION;
  return {
    name: 'csp-en-el-html',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: comoTexto(enMeta) }, injectTo: 'head-prepend' },
    ],
  };
}

// En desarrollo, Vite sirve la página en el puerto 5173 y le pasa al servidor
// de la API (puerto 3000) todo lo que empieza con /api. Así el navegador ve un
// solo origen y no hace falta CORS. En producción lo mismo lo hace Nginx (#42).
export default defineConfig({
  plugins: [react(), cspEnElHtml()],
  server: {
    port: 5173,
    headers: { 'Content-Security-Policy': comoTexto(CSP_DESARROLLO) },
    proxy: {
      '/api': {
        target: process.env.API_URL ?? 'http://localhost:3000',
        rewrite: (ruta) => ruta.replace(/^\/api/, ''),
      },
    },
  },
  // npm run preview: la página ya construida, con la CSP estricta.
  preview: {
    port: 4173,
    headers: { 'Content-Security-Policy': comoTexto(CSP_PRODUCCION) },
    proxy: {
      '/api': {
        target: process.env.API_URL ?? 'http://localhost:3000',
        rewrite: (ruta) => ruta.replace(/^\/api/, ''),
      },
    },
  },
});
