import { createContext, useContext } from 'react';

export type Theme = 'light' | 'dark';

export interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
  /** Increments on every theme change. Use as a dependency to force SVG re-render. */
  themeVersion: number;
}

export const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
  themeVersion: 0,
});

export function useTheme() {
  return useContext(ThemeContext);
}
