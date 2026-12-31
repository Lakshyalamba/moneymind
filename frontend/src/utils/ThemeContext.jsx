import { createContext, useContext, useEffect, useState } from 'react';
import { normalizeTheme, resolveTheme, themeStorageKey } from './theme';

const ThemeContext = createContext();
const darkQuery = '(prefers-color-scheme: dark)';

function savedTheme() {
  try { return normalizeTheme(localStorage.getItem(themeStorageKey)); } catch { return 'system'; }
}

export function ThemeProvider({ children }) {
  const [theme, setPreference] = useState(savedTheme);
  const [prefersDark, setPrefersDark] = useState(() => window.matchMedia(darkQuery).matches);
  const setTheme = value => setPreference(normalizeTheme(value));
  const effective = resolveTheme(theme, prefersDark);

  useEffect(() => {
    const media = window.matchMedia(darkQuery);
    const update = () => setPrefersDark(media.matches);
    const sync = event => { if (event.key === themeStorageKey) setPreference(normalizeTheme(event.newValue)); };
    media.addEventListener('change', update);
    window.addEventListener('storage', sync);
    return () => {
      media.removeEventListener('change', update);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = effective;
  }, [effective]);

  useEffect(() => {
    try { localStorage.setItem(themeStorageKey, theme); } catch { /* Appearance still works for this tab. */ }
  }, [theme]);

  const toggleTheme = () => setTheme(effective === 'light' ? 'dark' : 'light');
  return <ThemeContext.Provider value={{ theme, effective, setTheme, toggleTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within a ThemeProvider');
  return context;
}
