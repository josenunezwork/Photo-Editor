// The held-photo recount keys holds as the 2026-12-08 analysis did and splits them into wrong and right holds by the
// manifest's expected outcome. Synthetic rows only; no run folder or image is read.
import { describe, expect, it } from 'vitest';

import {
  compareRuns, expectedOutcome, formatTable, holdReasonKey, refuseUnsafePath, tallyRun,
  type ManifestEntry, type ReleaseRow,
} from './recount';

const manifest: ManifestEntry[] = [
  { file: 'a.jpg', kind: 'jpeg', expect: 'released: same square size, white backdrop, centred; corner logo removed' },
  { file: 'b.jpg', kind: 'jpeg', expect: 'released: same square size, white backdrop, centred' },
  { file: 'scene.jpg', kind: 'lifestyle', expect: 'held (room scene / busy background), reason stated' },
  { file: 'tiny.jpg', kind: 'tiny', expect: 'held: source too small (named reason), not enlarged 5x' },
  { file: 'bad.jpg', kind: 'broken', expect: 'reported as unreadable, run continues' },
  { file: 'a copy.jpg', kind: 'duplicate-bytes', expect: 'same outcome as a.jpg' },
  { file: 'x.webp', kind: 'webp', expect: 'opened, or reported as unsupported' },
  { file: 'big.jpg', kind: 'large-24mp', expect: 'released at the set size; logo removed' },
];

const held = (source: string, methodReasons: string[] | null, prepareReasons: string[] = []): ReleaseRow =>
  ({ source, status: 'held', route: null, methodReasons, prepareReasons });

describe('holdReasonKey', () => {
  it('takes the first Method reason, else the first Prepare reason, cut at the first parenthesis', () => {
    expect(holdReasonKey(held('a.jpg', ['not-separated; model-unsure', 'x']))).toBe('not-separated; model-unsure');
    expect(holdReasonKey(held('a.jpg', [], ['qualification:framing(fill=0.8)']))).toBe('qualification:framing');
    expect(holdReasonKey(held('a.jpg', null, []))).toBe('?');
  });
});

describe('expectedOutcome', () => {
  const byFile = new Map(manifest.map((m) => [m.file, m]));
  it('reads release, hold, either and follows a twin', () => {
    expect(manifest.map((m) => expectedOutcome(m, byFile))).toEqual(
      ['release', 'release', 'hold', 'hold', 'hold', 'release', 'either', 'release']);
  });
});

describe('tallyRun and compareRuns', () => {
  const then: ReleaseRow[] = [
    held('a.jpg', ['more-than-one-product']),
    held('a copy.jpg', ['more-than-one-product']),
    held('b.jpg', ['not-separated; person-or-animal']),
    held('scene.jpg', ['room-scene:lifestyle-source']),
    held('tiny.jpg', null, ['source-too-small(800)']),
    held('bad.jpg', null, ['source-unreadable']),
    { source: 'big.jpg', status: 'released', route: 'method' },
  ];
  const now: ReleaseRow[] = [
    { source: 'a.jpg', status: 'released', route: 'method' },
    held('a copy.jpg', ['more-than-one-product']),
    held('b.jpg', ['not-separated']),
    { source: 'scene.jpg', status: 'released', route: 'method' },
    held('tiny.jpg', null, ['source-too-small(800)']),
    held('bad.jpg', null, ['source-unreadable']),
    held('big.jpg', ['source-enlargement-required']),
  ];

  it('splits holds into wrong and right and counts owner minutes', () => {
    const t = tallyRun(then, manifest);
    expect(t.held).toBe(6);
    expect(t.totals).toEqual({ held: 6, wrong: 3, right: 3, either: 0, ownerMinutes: 3 * 2 + 3 * 0.5 });
    expect(t.byGroup['more-than-one-product']).toMatchObject({ held: 2, wrong: 2 });
    expect(t.wrongSources['more-than-one-product']).toEqual(['a copy.jpg', 'a.jpg']);
  });

  it('groups not-separated variants, flags releases the manifest says should hold, and sorts by wrong holds now', () => {
    const a = tallyRun(then, manifest), b = tallyRun(now, manifest);
    expect(b.byGroup['not-separated (all variants)']).toMatchObject({ held: 1, wrong: 1 });
    expect(b.byKey['not-separated']).toMatchObject({ held: 1 });
    expect(b.wrongReleases).toEqual(['scene.jpg']);
    const order = compareRuns(a, b).map((c) => c.group);
    expect(order.slice(0, 3)).toEqual(['more-than-one-product', 'not-separated (all variants)', 'source-enlargement-required']);
    expect(formatTable(a, b)).toContain('| **total** | 6 | 5 | 3 | 3 | 3 | 2 |');
  });
});

describe('refuseUnsafePath', () => {
  it('refuses held-out paths', () => {
    expect(() => refuseUnsafePath('/x/heldout/run')).toThrow(/held-out/);
    expect(() => refuseUnsafePath('/x/hold-out/run')).toThrow(/held-out/);
    expect(refuseUnsafePath('/x/run')).toBe('/x/run');
  });
});
