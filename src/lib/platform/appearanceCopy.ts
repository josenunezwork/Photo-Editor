import type { ThemeMode } from './appearance';

export const APPEARANCE_COPY = { menu: 'Appearance' } as const;
export const APPEARANCE_CHOICES: readonly { value: ThemeMode; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];
