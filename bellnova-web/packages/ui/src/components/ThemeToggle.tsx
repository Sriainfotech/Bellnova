import { useSyncExternalStore } from 'react';
import { applyTheme, readThemeChoice, subscribeTheme, type ThemeChoice } from '../theme';
import { Icon, type IconName } from './Icon';

const OPTIONS: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'system', label: 'System', icon: 'monitor' },
];

/** Three-way colour theme switch: Light, Dark, or follow the device. Each button says what it does. */
export function ThemeToggle({ className }: { className?: string }) {
  const choice = useSyncExternalStore(
    subscribeTheme,
    readThemeChoice,
    () => 'system' as ThemeChoice,
  );
  return (
    <div
      className={['theme-toggle', className].filter(Boolean).join(' ')}
      role="group"
      aria-label="Colour theme"
    >
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={choice === o.value}
          title={`${o.label} theme`}
          onClick={() => applyTheme(o.value)}
        >
          <Icon name={o.icon} size={16} />
          <span className="visually-hidden">{o.label}</span>
        </button>
      ))}
    </div>
  );
}
