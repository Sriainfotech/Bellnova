import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY, applyTheme, readThemeChoice, themeInitScript } from '../theme';
import { ThemeToggle } from './ThemeToggle';

const root = () => document.documentElement;

describe('colour theme', () => {
  beforeEach(() => {
    window.localStorage.clear();
    root().removeAttribute('data-color-scheme');
    root().style.colorScheme = '';
  });

  it('offers Light, Dark and System, and marks the one in use', () => {
    render(<ThemeToggle />);
    const group = screen.getByRole('group', { name: 'Colour theme' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('choosing Dark puts it on the page, remembers it, and the choice is read back', async () => {
    render(<ThemeToggle />);
    await userEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(root().getAttribute('data-color-scheme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(readThemeChoice()).toBe('dark');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('choosing Light after Dark switches back; choosing System forgets the choice', async () => {
    render(<ThemeToggle />);
    await userEvent.click(screen.getByRole('button', { name: 'Dark' }));
    await userEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(root().getAttribute('data-color-scheme')).toBe('light');
    await userEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(readThemeChoice()).toBe('system');
  });

  it('the start-up script applies a saved choice before the page paints', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    new Function(themeInitScript)();
    expect(root().getAttribute('data-color-scheme')).toBe('dark');
    applyTheme('light');
    new Function(themeInitScript)();
    expect(root().getAttribute('data-color-scheme')).toBe('light');
  });

  it('the start-up script never throws when storage is blocked', () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('blocked');
    };
    try {
      expect(() => new Function(themeInitScript)()).not.toThrow();
    } finally {
      Storage.prototype.getItem = original;
    }
  });
});
