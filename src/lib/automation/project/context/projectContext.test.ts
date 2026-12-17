import { describe, expect, it } from 'vitest';
import type { ContextOutcomeKind } from './contextTypes';
import { buildProjectContext, type ProjectContextEvent } from './projectContext';

const ev = (jobId: string, ordinal: number, reason: string, outcome: ContextOutcomeKind, at: number): ProjectContextEvent =>
  ({ jobId, ordinal, reason, outcome, at });

function shuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const events: ProjectContextEvent[] = [
  ev('job-a', 0, 'source-enlargement-required', 'smaller-result', 100),
  ev('job-a', 1, 'source-enlargement-required', 'smaller-result', 101),
  ev('job-b', 0, 'source-enlargement-required', 'keep-size', 200),
  ev('job-b', 3, 'margin-text', 'margin-text-leave-out', 150),
  ev('job-b', 4, 'not-separated; model-unsure', 'point-override', 160),
  ev('job-c', 2, 'capability-verdict:glass-rim', 'original', 160),
  ev('job-c', 2, 'capability-verdict:glass-rim', 'omit', 160),
  ev('job-c', 9, 'something-new', 'discarded', 170),
];

describe('buildProjectContext', () => {
  it('counts outcomes, runs and photos per reason, newest outcome first', () => {
    expect(buildProjectContext(events, 1_000)).toEqual({
      version: 1, builtAt: 1_000, events: 8,
      reasons: [
        { reason: 'capability-verdict', outcomes: { original: 1, omit: 1 }, runs: 1, photos: 1, newest: 'original', newestAt: 160 },
        { reason: 'margin-text', outcomes: { 'margin-text-leave-out': 1 }, runs: 1, photos: 1, newest: 'margin-text-leave-out', newestAt: 150 },
        { reason: 'not-separated', outcomes: { 'point-override': 1 }, runs: 1, photos: 1, newest: 'point-override', newestAt: 160 },
        { reason: 'source-enlargement-required', outcomes: { 'keep-size': 1, 'smaller-result': 2 }, runs: 2, photos: 3, newest: 'keep-size', newestAt: 200 },
        { reason: 'unknown', outcomes: { discarded: 1 }, runs: 1, photos: 1, newest: 'discarded', newestAt: 170 },
      ],
    });
  });

  it('is deterministic for shuffled input', () => {
    const reference = JSON.stringify(buildProjectContext(events, 1_000));
    for (let seed = 1; seed <= 40; seed++) {
      expect(JSON.stringify(buildProjectContext(shuffle(events, seed), 1_000))).toBe(reference);
    }
  });

  it('leaves out malformed and future-dated events', () => {
    const bad = [
      ev('', 0, 'margin-text', 'kept', 10), ev('job a', 0, 'margin-text', 'kept', 10),
      ev('job-a', -1, 'margin-text', 'kept', 10), ev('job-a', 0, 'margin-text', 'kept', 2_000),
      { ...ev('job-a', 0, 'margin-text', 'kept', 10), outcome: 'approved' as ContextOutcomeKind },
      ev('job-a', 0, 'margin-text', 'kept', Number.NaN),
    ];
    expect(buildProjectContext(bad, 1_000)).toEqual({ version: 1, builtAt: 1_000, events: 0, reasons: [] });
    expect(buildProjectContext(events, Number.NaN)).toEqual({ version: 1, builtAt: 0, events: 0, reasons: [] });
  });
});
