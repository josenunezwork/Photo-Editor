import { describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImageDraftSettle } from './generalImageDraftSettle';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

const draft = (id: string, overrides: Partial<GeneralImageCandidate> = {}): GeneralImageCandidate => ({
  id, pixels: { id: 'p', name: 'p.png', role: 'candidate', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'Draft', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 },
  hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [], ...overrides,
} as GeneralImageCandidate);
const view = (phase: GeneralImageTaskView['phase'], candidates: readonly GeneralImageCandidate[], extra: Partial<GeneralImageTaskView> = {}) =>
  ({ phase, candidates, intentRevision: 0, pendingDirection: null, ...extra }) as unknown as GeneralImageTaskView;

describe('generalImageDraftSettle', () => {
  it('gives Keep the accent only on a settled draft', () => {
    const one = draft('c1');
    expect(generalImageDraftSettle(view('ready', [one]), one)).toMatchObject({ number: 1, state: 'settled', note: null, keepPrimary: true, checkedAlternative: null });
  });

  it('names the draft and takes the accent off Keep while its check is running', () => {
    const one = draft('c1'); const two = draft('c2', { review: 'pending', reviewRevision: null });
    const settle = generalImageDraftSettle(view('ready', [one, two]), two)!;
    expect(settle).toMatchObject({ number: 2, state: 'checking', keepPrimary: false });
    expect(settle.note).toBe(COPY.draftChecking(2));
  });

  it('says a repair round is still running and never offers a switch the controller would refuse', () => {
    const one = draft('c1', { review: 'revise' });
    const settle = generalImageDraftSettle(view('experimenting', [one]), one)!;
    expect(settle).toMatchObject({ state: 'working', keepPrimary: false, checkedAlternative: null });
    expect(settle.note).toBe(COPY.draftStillWorking(1));
  });

  it('offers the latest draft that passed its check when the one in view was flagged', () => {
    const one = draft('c1'); const two = draft('c2'); const three = draft('c3', { review: 'revise' });
    const settle = generalImageDraftSettle(view('partial', [one, two, three]), three)!;
    expect(settle).toMatchObject({ number: 3, state: 'flagged', keepPrimary: false, checkedAlternative: { id: 'c2', number: 2 } });
  });

  it('does not count an acceptance from an earlier direction as a passed check', () => {
    const one = draft('c1', { reviewRevision: 0 }); const two = draft('c2', { review: 'rejected', reviewRevision: 1 });
    expect(generalImageDraftSettle(view('ready', [one, two], { intentRevision: 1 }), two)!.checkedAlternative).toBeNull();
  });
});
