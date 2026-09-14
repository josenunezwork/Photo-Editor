import { type ResolvedThemeMode } from '@/lib/platform/appearance';

/*
 * Which text token may carry a SENTENCE on the ELEVATED surfaces.
 *
 * The wash table above covers the flat surfaces. `text-muted` clears AA on those
 * and was then reused, unmeasured, on the raised and state-washed ones — where a
 * dropdown's shortcut chord sat at 4.27 at rest and 3.91 on the very row a
 * keyboard user reads it from.
 *
 * Two-sided on purpose: it records where each token is admissible AND where it
 * is not, so retuning a surface stays possible but cannot quietly change which
 * token a dense control may use. A retune that lifts a token over the floor
 * updates this table in the same commit, which is the review it exists to force.
 *
 * Ratios measured 2026-09-13 and recorded beside each row.
 *
 * THIS FILE IS NOT IN THE RUNTIME GRAPH. It carries the table alone, so that
 * `tokens.contrast.test.ts` can assert the ratios and `check-ui-contract.ts`
 * rule 13 can read the same table when it walks the rendered class stack. For
 * its whole life before that rule existed the table asserted its own numbers
 * and never asked a single component which pair it renders, which is how seven
 * live breaches stayed green.
 */
export const ELEVATED_SURFACES = ['bg-panel-raised', 'bg-hover', 'bg-active'] as const;
export const TEXT_TOKENS = ['text-primary', 'text-secondary', 'text-muted'] as const;

export type ElevatedSurface = (typeof ELEVATED_SURFACES)[number];
export type TextToken = (typeof TEXT_TOKENS)[number];

export const CARRIES_PROSE: Readonly<
  Record<ResolvedThemeMode, Readonly<Record<ElevatedSurface, Readonly<Record<TextToken, boolean>>>>>
> = {
  dark: {
    // 11.45 / 5.59 / 4.27 — every dropdown menu renders here.
    'bg-panel-raised': { 'text-primary': true, 'text-secondary': true, 'text-muted': false },
    // 10.47 / 5.11 / 3.91 — the keyboard-highlighted row.
    'bg-hover': { 'text-primary': true, 'text-secondary': true, 'text-muted': false },
    // 8.28 / 4.04 / 3.09 — selected rows; only text-primary is prose here.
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
