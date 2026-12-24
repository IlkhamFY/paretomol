/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    // 2px is the maximum radius in the system; `full` is kept only for the
    // genuinely circular marks (spinners, legend dots).
    borderRadius: {
      none: '0px',
      sm: '2px',
      DEFAULT: '2px',
      md: '2px',
      lg: '2px',
      xl: '2px',
      '2xl': '2px',
      '3xl': '2px',
      full: '9999px',
    },
    // Depth is carried by 1px rules and void, never by a shadow.
    boxShadow: {
      none: 'none',
      sm: 'none',
      DEFAULT: 'none',
      md: 'none',
      lg: 'none',
      xl: 'none',
      '2xl': 'none',
      inner: 'none',
    },
    // Two weights only.
    fontWeight: {
      thin: '400',
      extralight: '400',
      light: '400',
      normal: '400',
      medium: '600',
      semibold: '600',
      bold: '600',
      extrabold: '600',
      black: '600',
    },
    extend: {
      fontFamily: {
        sans: ["'Inter Variable'", "'Inter'", 'system-ui', 'sans-serif'],
        mono: ["'JetBrains Mono'", 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      // 1.25 modular scale.
      fontSize: {
        'step--2': ['10px', '1.4'],
        'step--1': ['13px', '1.45'],
        'step-0': ['16px', '1.5'],
        'step-1': ['20px', '1.4'],
        'step-2': ['25px', '1.3'],
        'step-3': ['31px', '1.2'],
        'step-4': ['39px', '1.1'],
        'step-5': ['49px', '1.05'],
        'step-6': ['61px', '1.0'],
      },
    },
  },
  plugins: [],
}
