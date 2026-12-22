import { describe, expect, it } from 'vitest';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetProgress, countAskSetOutcomes } from './askSetProgress';
import type { AskSetTileView } from './useAskSetController';

type Status = AskSetTileView['status'];

function tile(status: Status, extra: Record<string, unknown> = {}) {
  return { status, afterUrl: status === 'ready' ? 'blob:preview' : null, skipped: false, isReferenceSource: false,
    matteConfidence: 'high' as AskSetTileView['matteConfidence'], checked: status === 'ready', busyAction: null, ...extra };
}
function set(ready: number, engine: number, extra: Record<string, unknown> = {}) {
  return [...Array.from({ length: ready }, () => tile('ready')), ...Array.from({ length: engine }, () => tile('needs-engine', extra))];
}
const idle = { preparing: false, keepingAll: false, keepProgress: null };

describe('set progress with photos still at the image engine', () => {
  it('names the photos still running when drafts are already ready', () => {
    const line = askSetProgress({ ...idle, tiles: set(5, 3), engineRunning: true });
    expect(line).toContain('3 still with the image engine');
    expect(line).toBe('5 drafts · 5 selected to keep · 3 still with the image engine');
  });
  it('says waiting when the engine is idle', () => {
    const line = askSetProgress({ ...idle, tiles: set(5, 3), engineRunning: false });
    expect(line).toBe('5 drafts · 5 selected to keep · 3 waiting for the image engine');
  });
  it('reads running when the engine started and these tiles hold an open task', () => {
    const line = askSetProgress({ ...idle, tiles: set(5, 3, { engineTaskOpen: true }), engineRunning: false, engineStarted: true });
    expect(line).toContain('3 still with the image engine');
  });
  it('does not count a skipped needs-engine tile', () => {
    const tiles = [...set(5, 2), tile('needs-engine', { skipped: true })];
    expect(countAskSetOutcomes(tiles).withEngine).toBe(2);
    expect(askSetProgress({ ...idle, tiles, engineRunning: true })).toContain('2 still with the image engine');
  });
  it('reads the singular correctly', () => {
    expect(askSetProgress({ ...idle, tiles: set(2, 1), engineRunning: true })).toBe('2 drafts · 2 selected to keep · 1 still with the image engine');
  });
  it('is byte-identical to the old line when no tile needs the engine', () => {
    const cases: [Status[], string][] = [
      [['ready', 'ready', 'ready'], '3 drafts · 3 selected to keep'],
      [['ready', 'error'], '1 draft · 1 selected to keep · 1 unavailable'],
    ];
    for (const [statuses, expected] of cases) {
      const tiles = statuses.map(status => tile(status));
      expect(askSetProgress({ ...idle, tiles, engineRunning: true })).toBe(expected);
      expect(askSetProgress({ ...idle, tiles })).toBe(expected);
    }
    expect(COPY.outcomeCounts({ total: 3, drafts: 3, eligible: 3, edgeChecks: 0, subjectChoices: 0, scenes: 0,
      skipped: 0, kept: 0, unchanged: 0, unavailable: 0 }, true)).toBe('3 drafts · 3 selected to keep');
  });
  it('leaves the no-drafts lines alone', () => {
    expect(askSetProgress({ ...idle, tiles: set(0, 3), engineRunning: true })).toBe(COPY.enginePreparingDrafts);
    expect(askSetProgress({ ...idle, tiles: set(0, 3), engineRunning: false })).toBe('3 waiting for the image engine');
    const kept = [tile('kept', { engineDraft: true }), tile('kept', { engineDraft: true })];
    expect(askSetProgress({ ...idle, tiles: kept })).toBe(COPY.replyKeptSet(2, 2));
  });
  it('names photos waiting on your answer instead of an indefinite working or needs-engine line', () => {
    const question = { text: 'Which color?', intentRevision: 1 };
    const wholePhoto = { taskId: 'task-1', intentRevision: 1 };
    // First photo in an all-engine set asked a question; others are queued and engineRunning is false.
    const firstAsking = [
      tile('needs-engine', { engineTaskOpen: true, engineQuestion: question }),
      tile('needs-engine'),
      tile('needs-engine'),
    ];
    expect(countAskSetOutcomes(firstAsking)).toMatchObject({ waitingOnAnswer: 1, withEngine: 2 });
    expect(askSetProgress({ ...idle, tiles: firstAsking, engineRunning: false, engineStarted: true })).toBe('1 waiting on your answer');
    // Whole-photo authorization questions count the same way, and skipped tiles do not.
    const wholeAsking = [
      tile('needs-engine', { engineTaskOpen: true, engineWholePhotoQuestion: wholePhoto }),
      tile('needs-engine', { engineTaskOpen: true, engineQuestion: question }),
      tile('needs-engine', { skipped: true, engineQuestion: question }),
    ];
    expect(countAskSetOutcomes(wholeAsking)).toMatchObject({ waitingOnAnswer: 2, withEngine: 0, skipped: 1 });
    expect(askSetProgress({ ...idle, tiles: wholeAsking, engineRunning: false, engineStarted: true })).toBe('2 waiting on your answer');
    // One photo asking while another in the batch is still running, with a third queued waiting its turn.
    const mixedNoDrafts = [
      tile('needs-engine', { engineTaskOpen: true, engineQuestion: question }),
      tile('needs-engine', { engineTaskOpen: true }),
      tile('needs-engine'),
    ];
    expect(askSetProgress({ ...idle, tiles: mixedNoDrafts, engineRunning: true, engineStarted: true }))
      .toBe('1 waiting on your answer · 1 still with the image engine');
    // Kept photos alongside a question still surface the question instead of saying only Kept.
    const keptAndAsking = [
      tile('kept', { engineDraft: true }),
      tile('needs-engine', { engineTaskOpen: true, engineQuestion: question }),
    ];
    expect(askSetProgress({ ...idle, tiles: keptAndAsking, engineRunning: false, engineStarted: true }))
      .toBe('1 waiting on your answer · 1 kept');
    // With drafts ready: an open question does not make the remaining queued tiles read "still with the image engine".
    const draftsAndAsking = [
      tile('ready'),
      tile('ready'),
      tile('needs-engine', { engineTaskOpen: true, engineQuestion: question }),
      tile('needs-engine'),
      tile('needs-engine'),
    ];
    expect(askSetProgress({ ...idle, tiles: draftsAndAsking, engineRunning: false, engineStarted: true }))
      .toBe('2 drafts · 2 selected to keep · 1 waiting on your answer · 2 waiting for the image engine');
    expect(askSetProgress({ ...idle, tiles: draftsAndAsking, engineRunning: true, engineStarted: true }))
      .toBe('2 drafts · 2 selected to keep · 1 waiting on your answer · 2 still with the image engine');
  });
});
