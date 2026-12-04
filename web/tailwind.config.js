/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Los colores del logo: el amarillo de fondo, el azul de la gorra y el
      // marrón del carpincho.
      colors: {
        marca: { 50: '#fffbe6', 100: '#fef3b3', 400: '#fcd535', 500: '#fbcb09', 600: '#e2b600' },
        tinta: { 700: '#33475e', 800: '#223347', 900: '#051525' },
        carpincho: '#de9956',
      },
    },
  },
  plugins: [],
};
