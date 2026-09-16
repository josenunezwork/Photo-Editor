import { describe, expect, it } from 'vitest';
import { ReportersMap } from 'vitest/reporters';
import { resolveCiReporters } from '../tests/runner/ci-reporters';

/**
 * Guards the CI-only reporter selection wired into `vitest.config.ts`.
 *
 * The run that motivated it exited 1 with every test green, on
 * `[vitest-worker]: Timeout calling "onTaskUpdate"` — a hard-coded 60 s birpc
 * ceiling with no config knob. See `tests/runner/ci-reporters.ts` for the
 * vitest source reading, with file:line.
 */
describe('CI reporter selection', () => {
  it('leaves the local default untouched when CI is unset', () => {
    expect(resolveCiReporters({})).toBeUndefined();
    expect(resolveCiReporters({ GITHUB_ACTIONS: 'true' })).toBeUndefined();
    // An empty string is what an unset-but-declared CI variable looks like.
    expect(resolveCiReporters({ CI: '' })).toBeUndefined();
  });

  it('uses the dot reporter under a non-GitHub CI', () => {
    expect(resolveCiReporters({ CI: '1' })).toEqual(['dot']);
    expect(resolveCiReporters({ CI: 'true', GITHUB_ACTIONS: 'false' })).toEqual(['dot']);
  });

  it('re-adds the annotations reporter vitest only auto-appends to an empty list', () => {
    // vitest pushes `github-actions` itself, but ONLY when the user configured
    // no reporters at all. Declaring `reporters` would drop today's inline CI
    // annotations unless we put it back here.
    expect(resolveCiReporters({ CI: 'true', GITHUB_ACTIONS: 'true' })).toEqual([
      'dot',
      'github-actions',
    ]);
  });

  it('names only reporters the installed vitest actually ships', () => {
    const names = [
      ...resolveCiReporters({ CI: '1' })!,
      ...resolveCiReporters({ CI: '1', GITHUB_ACTIONS: 'true' })!,
    ];
    for (const name of names) {
      expect(Object.keys(ReportersMap)).toContain(name);
    }
  });
});

describe('vitest.config.ts wiring', () => {
  it('declares reporters only under CI, and never weakens coverage reporting', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile(new URL('../vitest.config.ts', import.meta.url), 'utf-8'),
    );
    // The config must consult the helper rather than hard-code a reporter list,
    // so the non-CI path stays vitest's own default.
    expect(source).toContain('resolveCiReporters');
    expect(source).toMatch(/\.\.\.\(ciReporters \? \{ reporters: \[\.\.\.ciReporters\] \} : \{\}\)/);
    // Coverage reporting is untouched by this change: the text summary the CI
    // log reads, and the html report, both stay.
    expect(source).toContain("reporter: ['text-summary', 'html']");
  });
});
