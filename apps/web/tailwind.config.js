/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        terminal: {
          bg: '#0b0f17',
          panel: '#111827',
          border: '#1f2937',
        },
      },
    },
  },
  plugins: [],
};
