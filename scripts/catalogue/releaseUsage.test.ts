import { describe, expect, it } from 'vitest';
import { parseReleaseArgs } from './release';
import { RELEASE_USAGE } from './releaseUsage';

const flagsNamed = (text: string): string[] => {
  const head = text.split('\n')[0]!;
  const named = new Set([...head.matchAll(/--[a-z][a-z-]*/gu)].map(m => m[0]));
  for (const line of text.split('\n')) { const m = /^--[a-z][a-z-]*/u.exec(line); if (m) named.add(m[0]); }
  return [...named];
};

describe('release usage text', () => {
  it('names only flags the parser accepts', () => {
    const flags = flagsNamed(RELEASE_USAGE);
    expect(flags.length).toBeGreaterThanOrEqual(6);
    const needsValue = new Set(['--in', '--out', '--look', '--baseline', '--concurrency', '--jobs', '--brand-marks', '--save-brand-marks']);
    for (const flag of flags) {
      if (flag === '--help') continue; // handled by releaseCli before parsing
      const args = ['--in', '/tmp/a', '--out', '/tmp/b'];
      // The paid outline pair is only valid together.
      if (flag === '--paid-outline' || flag === '--spend-cap' || flag === '--paid-outline-max') args.push('--paid-outline', '--spend-cap', '2', '--paid-outline-max', '3');
      else if (flag !== '--in' && flag !== '--out') args.push(flag, ...(needsValue.has(flag) ? [flag === '--look' || flag === '--brand-marks' || flag === '--save-brand-marks' ? '/tmp/l.json' : flag === '--baseline' ? '0.85' : '2'] : []));
      expect(() => parseReleaseArgs(args), flag).not.toThrow();
    }
  });

  it('does not state a fixed 2000 px default and explains the folder-derived size', () => {
    expect(RELEASE_USAGE).not.toMatch(/Default:\s*2000/u);
    expect(RELEASE_USAGE).not.toMatch(/2000 × 2000/u);
    expect(RELEASE_USAGE).toMatch(/sized from the folder/u);
    // The rule ignores unreadable headers when any is readable (folderCanvasEdge); it once said "any original".
    expect(RELEASE_USAGE).toMatch(/no original's size can be read/u);
    expect(RELEASE_USAGE).not.toMatch(/any original's size cannot be read/u);
  });

  it('lists HEIC and DNG as admitted inputs and does not list HEIC as skipped', () => {
    expect(RELEASE_USAGE).toMatch(/PNG, JPEG, WebP, HEIC or DNG originals/u);
    const skippedLine = RELEASE_USAGE.split('\n').find(line => line.includes('listed under "skipped"')) ?? '';
    expect(skippedLine).not.toContain('HEIC');
  });
});
