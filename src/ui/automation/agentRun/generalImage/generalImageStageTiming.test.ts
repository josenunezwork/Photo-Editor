import { describe, expect, it } from 'vitest';
import type { GeneralImageTaskJournalEntry } from '@/lib/automation/generalImage/types';
import { generalImageStageTiming } from './generalImageStageTiming';

const entry = (sequence: number, at: number, stage: GeneralImageTaskJournalEntry['stage'], extra: Partial<GeneralImageTaskJournalEntry> = {}): GeneralImageTaskJournalEntry => ({ sequence, at, stage, event: stage === 'review' ? 'verdict' : 'plan', taskId: 'task', step: 1, summary: '', ...extra });
const view = { phase: 'ready', taskId: 'task', startedAt: 1000, tasks: [{ taskId: 'task', outcome: 'ready', endedAt: 11000 }], journal: [
  entry(1, 3000, 'plan'), entry(2, 8000, 'experiment', { candidateId: 'draft', measurement: {} as GeneralImageTaskJournalEntry['measurement'] }), entry(3, 11000, 'review'),
] } satisfies Parameters<typeof generalImageStageTiming>[0];

describe('recorded stage spans', () => {
  it('attributes the recorded boundaries and excludes another task', () => {
    expect(generalImageStageTiming(view)).toEqual({ preparation: 7000, checking: 3000 });
    expect(generalImageStageTiming({ ...view, journal: [entry(50, 0, 'plan', { taskId: 'other' }), ...view.journal] })).toEqual(generalImageStageTiming(view));
  });
  it('leaves missing, truncated, unfinished and backwards evidence unknown', () => {
    for (const change of [{ tasks: [] }, { startedAt: null }, { journal: [] }, { phase: 'reviewing' as const },
      { journal: view.journal.slice(1) }, { journal: [entry(1, 3000, 'plan')] },
      { journal: [view.journal[0]!, entry(2, 2000, 'review')] }, { journal: [...view.journal, entry(4, 12000, 'review')] }]) {
      expect(generalImageStageTiming({ ...view, ...change })).toBeNull();
    }
  });
  it('does not count a held interval or treat inspection during checking as editing', () => {
    expect(generalImageStageTiming({ ...view, journal: [view.journal[0]!, entry(2, 4000, 'plan', { event: 'hold' }), entry(3, 6000, 'plan', { event: 'resume' }), view.journal[1]!, entry(5, 9000, 'plan'), view.journal[2]!] })).toEqual({ preparation: 5000, checking: 3000 });
  });
});

it('excludes time spent looking at the finished result before Keep', () => {
  expect(generalImageStageTiming({ ...view, phase: 'published', tasks: [{ taskId: 'task', outcome: 'published', endedAt: 61000 }], journal: [...view.journal, entry(4, 61000, 'publish')] })).toEqual({ preparation: 7000, checking: 3000 });
});
