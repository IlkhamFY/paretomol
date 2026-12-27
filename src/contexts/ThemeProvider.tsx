import { useEffect, useState, useCallback, type ReactNode } from 'react';
import { clearSvgCache } from '../utils/chem';
import { ThemeContext, type Theme } from './ThemeContext';

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  try {
    localStorage.setItem('paretomol-theme', theme);
  } catch {
    /* storage unavailable */
  }
  clearSvgCache();
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const stored = localStorage.getItem('paretomol-theme');
      return stored === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [themeVersion, setThemeVersion] = useState(0);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      return next;
    });
    setThemeVersion((v) => v + 1);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, themeVersion }}>
      {children}
    </ThemeContext.Provider>
  );
}
