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
    expect(line).toBe('5 drafts · 5 in Keep All · 3 still with the image engine');
  });
  it('says waiting when the engine is idle', () => {
    const line = askSetProgress({ ...idle, tiles: set(5, 3), engineRunning: false });
    expect(line).toBe('5 drafts · 5 in Keep All · 3 waiting for the image engine');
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
    expect(askSetProgress({ ...idle, tiles: set(2, 1), engineRunning: true })).toBe('2 drafts · 2 in Keep All · 1 still with the image engine');
  });
  it('is byte-identical to the old line when no tile needs the engine', () => {
    const cases: [Status[], string][] = [
      [['ready', 'ready', 'ready'], '3 drafts · 3 in Keep All'],
      [['ready', 'error'], '1 draft · 1 in Keep All · 1 unavailable'],
    ];
    for (const [statuses, expected] of cases) {
      const tiles = statuses.map(status => tile(status));
      expect(askSetProgress({ ...idle, tiles, engineRunning: true })).toBe(expected);
      expect(askSetProgress({ ...idle, tiles })).toBe(expected);
    }
    expect(COPY.outcomeCounts({ total: 3, drafts: 3, eligible: 3, edgeChecks: 0, subjectChoices: 0, scenes: 0,
      skipped: 0, kept: 0, unchanged: 0, unavailable: 0 }, true)).toBe('3 drafts · 3 in Keep All');
  });
  it('leaves the no-drafts lines alone', () => {
    expect(askSetProgress({ ...idle, tiles: set(0, 3), engineRunning: true })).toBe(COPY.enginePreparingDrafts);
    expect(askSetProgress({ ...idle, tiles: set(0, 3), engineRunning: false })).toBe(COPY.replyNeedsEngine);
    const kept = [tile('kept', { engineDraft: true }), tile('kept', { engineDraft: true })];
    expect(askSetProgress({ ...idle, tiles: kept })).toBe(COPY.replyKeptSet(2, 2));
  });
});
