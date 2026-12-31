import { useTheme } from '../../utils/ThemeContext';

export default function ThemeSelect({ compact = false }) {
  const { theme, setTheme } = useTheme();
  return <label className={compact ? 'mm-theme-select mm-theme-select--compact' : 'mm-theme-select'}>
    <span className={compact ? 'mm-sr-only' : undefined}>Appearance</span>
    <select className="mm-field" value={theme} onChange={event => setTheme(event.target.value)}>
      <option value="system">System theme</option>
      <option value="light">Light theme</option>
      <option value="dark">Dark theme</option>
    </select>
  </label>;
}
