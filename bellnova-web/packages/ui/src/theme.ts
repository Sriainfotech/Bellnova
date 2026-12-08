/**
 * Light / dark / system colour theme, shared by every BELNOVA web app.
 * The person's choice is kept in localStorage; `system` follows the device. The page gets `data-color-scheme`
 * ("light" or "dark") on <html>, set by a tiny script before the first paint so there is no flash.
 */
export const THEME_STORAGE_KEY = 'bn.theme';
export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

/** Inline in <head>. Plain ES5 so it runs everywhere, and wrapped so a blocked storage never breaks the page. */
export const themeInitScript = `(function(){try{var c=null;try{c=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}var d=c==='dark'||(c!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.setAttribute('data-color-scheme',d?'dark':'light');r.style.colorScheme=d?'dark':'light'}catch(e){}})();`;

export function readThemeChoice(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  if (choice !== 'system') return choice;
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

const listeners = new Set<() => void>();

export function subscribeTheme(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener('storage', onChange);
  const media =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
  const onMedia = () => {
    if (readThemeChoice() === 'system') applyTheme('system', false);
    onChange();
  };
  media?.addEventListener?.('change', onMedia);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onChange);
    media?.removeEventListener?.('change', onMedia);
  };
}

/** Puts the theme on <html>; with `save`, also remembers the choice (system is remembered as "no choice"). */
export function applyTheme(choice: ThemeChoice, save = true): void {
  const resolved = resolveTheme(choice);
  const root = document.documentElement;
  root.setAttribute('data-color-scheme', resolved);
  root.style.colorScheme = resolved;
  if (save) {
    try {
      if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
      else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
    } catch {
      /* storage unavailable: the choice lasts for this page only */
    }
    listeners.forEach((l) => l());
  }
}
