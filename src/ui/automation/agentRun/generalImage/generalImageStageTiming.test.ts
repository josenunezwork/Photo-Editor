import { describe, expect, it } from 'vitest';
import type { GeneralImageTaskJournalEntry } from '@/lib/automation/generalImage/types';
import { generalImageLiveStage, generalImageStageTiming } from './generalImageStageTiming';

describe('live stages', () => {
  it('uses the operation ahead of the controller phase and distinguishes image service work from local work', () => {
    const phase = 'experimenting';
    expect(generalImageLiveStage({ phase, activeRequest: { kind: 'region', startedAt: 1 } })).toBe('findingArea');
    expect(generalImageLiveStage({ phase, activeRequest: { kind: 'compose', startedAt: 1 } })).toBe('draftingLocally');
    expect(generalImageLiveStage({ phase, activeRequest: { kind: 'image-edit', startedAt: 1 } })).toBe('waitingForService');
    expect(generalImageLiveStage({ phase, activeRequest: { kind: 'image-variants-select', startedAt: 1 } })).toBe('checking');
    expect(generalImageLiveStage({ phase, activeRequest: null, imageVariantsPending: true })).toBe('waitingForService');
    expect(generalImageLiveStage({ phase, activeRequest: null })).toBe('draftingLocally');
  });

  it('uses the phase when the operation is absent or no longer describes the request', () => {
    expect(generalImageLiveStage({ phase: 'planning', activeRequest: null })).toBe('preparing');
    expect(generalImageLiveStage({ phase: 'reviewing', activeRequest: null })).toBe('checking');
    expect(generalImageLiveStage({ phase: 'held', activeRequest: { kind: 'image-edit', startedAt: 1 } })).toBe('paused');
    expect(generalImageLiveStage({ phase: 'stopped', activeRequest: { kind: 'image-edit', startedAt: 1 } })).toBeNull();
  });
});

const entry = (sequence: number, at: number, stage: GeneralImageTaskJournalEntry['stage'], extra: Partial<GeneralImageTaskJournalEntry> = {}): GeneralImageTaskJournalEntry => ({ sequence, at, stage, event: stage === 'review' ? 'verdict' : 'plan', taskId: 'task', step: 1, summary: '', ...extra });
const view = { phase: 'ready', taskId: 'task', startedAt: 1000, tasks: [{ taskId: 'task', outcome: 'ready', endedAt: 11000 }], journal: [
  entry(1, 3000, 'plan'), entry(2, 8000, 'experiment', { candidateId: 'draft', measurement: {} as GeneralImageTaskJournalEntry['measurement'] }), entry(3, 11000, 'review'),
] } satisfies Parameters<typeof generalImageStageTiming>[0];

describe('recorded stage spans', () => {
  it('attributes the recorded boundaries and excludes another task', () => {
    expect(generalImageStageTiming(view)).toEqual({ preparation: 7000, checking: 3000, waiting: 0 });
    expect(generalImageStageTiming({ ...view, journal: [entry(50, 0, 'plan', { taskId: 'other' }), ...view.journal] })).toEqual(generalImageStageTiming(view));
  });
  it('leaves missing, truncated, unfinished and backwards evidence unknown', () => {
    for (const change of [{ tasks: [] }, { startedAt: null }, { journal: [] }, { phase: 'reviewing' as const },
      { journal: view.journal.slice(1) }, { journal: [entry(1, 3000, 'plan')] },
      { journal: [view.journal[0]!, entry(2, 2000, 'review')] }, { journal: [...view.journal, entry(4, 12000, 'review')] }]) {
      expect(generalImageStageTiming({ ...view, ...change })).toBeNull();
    }
  });
  it('names a held interval or treat inspection during checking as editing', () => {
    expect(generalImageStageTiming({ ...view, journal: [view.journal[0]!, entry(2, 4000, 'plan', { event: 'hold' }), entry(3, 6000, 'plan', { event: 'resume' }), view.journal[1]!, entry(5, 9000, 'plan'), view.journal[2]!] })).toEqual({ preparation: 5000, checking: 3000, waiting: 2000 });
  });
});

it('excludes time spent looking at the finished result before Keep', () => {
  expect(generalImageStageTiming({ ...view, phase: 'published', tasks: [{ taskId: 'task', outcome: 'published', endedAt: 61000 }], journal: [...view.journal, entry(4, 61000, 'publish')] })).toEqual({ preparation: 7000, checking: 3000, waiting: 0 });
});

 it('accounts for the failure-to-repair wait as preparation', () => {
  const result = generalImageStageTiming({ ...view, journal: [view.journal[0]!, entry(2, 4000, 'failure'), entry(3, 7000, 'plan'), ...view.journal.slice(1)] });
  expect(result).toMatchObject({ preparation: 7000, checking: 3000, waiting: 0 });
 });

it('accounts for review-to-repair waiting and questions before the final result', () => {
  const result = generalImageStageTiming({ ...view, tasks: [{ taskId: 'task', outcome: 'ready', endedAt: 21000 }], journal: [...view.journal, entry(4, 13000, 'plan'), entry(5, 14000, 'question'), entry(6, 17000, 'plan'), entry(7, 18000, 'experiment', { candidateId: 'draft2', measurement: {} as GeneralImageTaskJournalEntry['measurement'] }), entry(8, 21000, 'review')] });
  expect(result).toEqual({ preparation: 11000, checking: 6000, waiting: 3000 });
});

describe('step rail track', () => {
  it('measures only the step changes it saw and never double-counts a repeated step', async () => {
    const { advanceGeneralImageStepTrack, generalImageRailStatus } = await import('./generalImageStageTiming');
    let track = advanceGeneralImageStepTrack(null, 'task', 'planning', 1_000);
    // Reading ran before this track began: it is done, with no measured time.
    expect(generalImageRailStatus(track, 'reading')).toBe('done');
    expect(track.totals.reading).toBeUndefined();
    expect(advanceGeneralImageStepTrack(track, 'task', 'planning', 9_000)).toBe(track);
    track = advanceGeneralImageStepTrack(track, 'task', 'painting', 5_000);
    track = advanceGeneralImageStepTrack(track, 'task', 'checking', 12_000);
    track = advanceGeneralImageStepTrack(track, 'task', 'painting', 15_000);
    expect(track.totals).toEqual({ planning: 4_000, painting: 7_000, checking: 3_000 });
    expect(track.drafts).toBe(2);
    expect(generalImageRailStatus(track, 'painting')).toBe('live');
    // The repair round's check is still to come, though the first check ran.
    expect(generalImageRailStatus(track, 'checking')).toBe('todo');
    expect(advanceGeneralImageStepTrack(track, 'other', 'reading', 16_000).totals).toEqual({});
  });

  it('counts a round only when drafting follows a check, and never moves back for a photo read mid-draft', async () => {
    const { advanceGeneralImageStepTrack, generalImageRailStatus } = await import('./generalImageStageTiming');
    let track = advanceGeneralImageStepTrack(null, 'task', 'reading', 0);
    track = advanceGeneralImageStepTrack(track, 'task', 'planning', 1_000);
    track = advanceGeneralImageStepTrack(track, 'task', 'painting', 2_000);
    const drafting = track;
    // A capture or region request maps to Reading; mid-drafting it leaves the rail where it is.
    expect(advanceGeneralImageStepTrack(track, 'task', 'reading', 3_000)).toBe(drafting);
    track = advanceGeneralImageStepTrack(track, 'task', 'painting', 4_000);
    expect(track.drafts).toBe(1);
    expect(generalImageRailStatus(track, 'reading')).toBe('done');
    expect(generalImageRailStatus(track, 'painting')).toBe('live');
    // A check that hands back to planning and then drafting is a repair round.
    track = advanceGeneralImageStepTrack(track, 'task', 'checking', 6_000);
    track = advanceGeneralImageStepTrack(track, 'task', 'planning', 7_000);
    track = advanceGeneralImageStepTrack(track, 'task', 'painting', 8_000);
    expect(track.drafts).toBe(2);
  });

  it('shows no time for the step that was already running when the panel first saw the request', async () => {
    const { advanceGeneralImageStepTrack } = await import('./generalImageStageTiming');
    let track = advanceGeneralImageStepTrack(null, 'task', 'planning', 30_000, true);
    track = advanceGeneralImageStepTrack(track, 'task', 'painting', 34_000);
    track = advanceGeneralImageStepTrack(track, 'task', 'checking', 40_000);
    expect(track.totals).toEqual({ painting: 6_000 });
    expect(track.untimed).toBeNull();
  });
});
