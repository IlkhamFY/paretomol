/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      borderColor: {
        DEFAULT: 'rgba(255, 255, 255, 0.08)',
      },
      colors: {
        bg: 'rgb(var(--bg-rgb) / <alpha-value>)',
        'bg-deep': 'rgb(var(--bg-deep-rgb) / <alpha-value>)',
        surface: 'rgb(var(--surface-rgb) / <alpha-value>)',
        surface2: 'rgb(var(--surface2-rgb) / <alpha-value>)',
        text: 'rgb(var(--text-rgb) / <alpha-value>)',
        text2: 'rgb(var(--text2-rgb) / <alpha-value>)',
        'text-heading': 'rgb(var(--text-heading-rgb) / <alpha-value>)',
        accent: 'rgb(var(--accent-rgb) / <alpha-value>)',
        accent2: 'rgb(var(--accent2-rgb) / <alpha-value>)',
        'accent-fg': 'rgb(var(--accent-fg-rgb) / <alpha-value>)',
        green: 'rgb(var(--green-rgb) / <alpha-value>)',
        red: 'rgb(var(--red-rgb) / <alpha-value>)',
        yellow: 'rgb(var(--yellow-rgb) / <alpha-value>)',
        cyan: 'rgb(var(--cyan-rgb) / <alpha-value>)',
        pink: 'rgb(var(--pink-rgb) / <alpha-value>)',
        orange: 'rgb(var(--orange-rgb) / <alpha-value>)',
        'status-pass': 'rgb(var(--status-pass-rgb) / <alpha-value>)',
        'status-warn': 'rgb(var(--status-warn-rgb) / <alpha-value>)',
        'status-fail': 'rgb(var(--status-fail-rgb) / <alpha-value>)',
        selection: 'rgb(var(--selection-rgb) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Geist', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['Geist Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
