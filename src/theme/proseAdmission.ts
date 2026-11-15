import { type ResolvedThemeMode } from '@/lib/platform/appearance';

/*
 * Executable contrast admission for dense prose. tokens.contrast.test.ts measures the shipped
 * CSS against every entry; check-ui-contract.ts uses the same table to reject unsafe pairs.
 * Graphite admits muted prose on raised and hover surfaces (ADR 0111); active rows still
 * require primary text. Light-theme admission remains independent of the dark palette.
 */
export const ELEVATED_SURFACES = ['bg-panel-raised', 'bg-hover', 'bg-active'] as const;
export const TEXT_TOKENS = ['text-primary', 'text-secondary', 'text-muted'] as const;

export type ElevatedSurface = (typeof ELEVATED_SURFACES)[number];
export type TextToken = (typeof TEXT_TOKENS)[number];

export const CARRIES_PROSE: Readonly<
  Record<ResolvedThemeMode, Readonly<Record<ElevatedSurface, Readonly<Record<TextToken, boolean>>>>>
> = {
  dark: {
    // 10.42 / 5.13 / 5.07
    'bg-panel-raised': { 'text-primary': true, 'text-secondary': true, 'text-muted': true },
    // 10.42 / 5.13 / 5.07
    'bg-hover': { 'text-primary': true, 'text-secondary': true, 'text-muted': true },
    // 8.38 / 4.13 / 4.08
    'bg-active': { 'text-primary': true, 'text-secondary': false, 'text-muted': false },
  },
  light: {
    // 16.29 / 7.14 / 5.50
    'bg-panel-raised': { 'text-primary': true, 'text-secondary': true, 'text-muted': true },
    // 13.62 / 5.97 / 4.60
    'bg-hover': { 'text-primary': true, 'text-secondary': true, 'text-muted': true },
    // 11.92 / 5.22 / 4.02
    'bg-active': { 'text-primary': true, 'text-secondary': true, 'text-muted': false },
  },
};

/**
 * The text tokens no component may use for prose on `surface` in EITHER theme.
 *
 * A static scan cannot know which theme a user is in, so a token is bannable
 * only when it fails the floor in the theme that is worse for it. Reading the
 * answer out of the table, rather than writing a second list beside it, is the
 * point: retune a token past the floor and it drops out of the ban the same day.
 */
export function inadmissibleProseTokens(surface: ElevatedSurface): readonly TextToken[] {
  return TEXT_TOKENS.filter(
    (token) => !CARRIES_PROSE.dark[surface][token] || !CARRIES_PROSE.light[surface][token],
  );
}
