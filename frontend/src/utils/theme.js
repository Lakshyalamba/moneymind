export const themeStorageKey = 'moneymind-theme';
const themes = ['system', 'light', 'dark'];

export const normalizeTheme = value => themes.includes(value) ? value : 'system';
export const resolveTheme = (preference, prefersDark) =>
  preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;
