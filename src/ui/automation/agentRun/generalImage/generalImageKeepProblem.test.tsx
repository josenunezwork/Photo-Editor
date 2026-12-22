/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImagePublication, type GeneralImageTaskController, type GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { initialGeneralImageTaskView } from '@/automationRuntime/generalImage/generalImageTaskView';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { preloadEngineDoorBody } from './engineDoorSeat';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_KEEP_PROBLEM_COPY as KEEP_COPY, generalImageKeepProblem } from './generalImageKeepProblem';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';

beforeAll(() => Promise.all([preloadEngineDoorBody()]));
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); localStorage.clear(); });

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: source, summary: 'Result', hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null,
  requirementIds: [], metRequirementIds: [], measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 } };
const ready: GeneralImageTaskView = { ...initialGeneralImageTaskView(), taskId: 'task', assignmentId: 'a', phase: 'ready', source, candidates: [candidate], selectedCandidateId: candidate.id };

async function openResult(keep: (set: (next: Partial<GeneralImageTaskView>) => void) => Promise<GeneralImagePublication>) {
  let view = ready;
  const listeners = new Set<() => void>();
  const set = (next: Partial<GeneralImageTaskView>, silent = false) => { view = { ...view, ...next }; if (!silent) listeners.forEach(listener => listener()); };
  const nothing = vi.fn(async () => {});
  const controller = { getSnapshot: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: nothing, answer: nothing, correct: nothing, steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: nothing,
    setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(() => keep(set)), proceed: nothing, continueAssignment: nothing, stop: vi.fn(), dispose: vi.fn() } as GeneralImageTaskController;
  const pairWorker = vi.fn(async () => ({ controller, status: { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready' as const, provider: 'openai' as const,
    model: 'test', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null } }));
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Replace the sign" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => source)}
    captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} /></TooltipProvider>);
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'pair' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.keep }).disabled).toBe(false));
  return { controller, set, press: () => act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.keep })); }) };
}
const said = () => screen.queryAllByRole('alert').map(element => element.textContent);

const OUTCOMES: readonly (readonly [string, GeneralImagePublication, string])[] = [
  ['refused with no reason', { status: 'invalid' }, KEEP_COPY.invalid],
  ['refused outside the mark', { status: 'invalid', reason: PIXEL_LOCK_COPY.keepOutsideViolation }, `${PIXEL_LOCK_COPY.keepOutsideViolation} ${KEEP_COPY.next}`],
  ['refused without its area', { status: 'invalid', reason: PIXEL_LOCK_COPY.missingCanonicalRegion }, PIXEL_LOCK_COPY.missingCanonicalRegion],
  ['failed', { status: 'failed' }, KEEP_COPY.failed],
  ['stale', { status: 'stale' }, KEEP_COPY.stale],
  ['cancelled', { status: 'cancelled' }, KEEP_COPY.cancelled],
  ['unavailable', { status: 'unavailable' }, KEEP_COPY.unavailable],
  ['uncertain', { status: 'uncertain' }, KEEP_COPY.uncertain],
];

describe('a Keep that does not land says so', () => {
  it.each(OUTCOMES)('%s: one sentence beside the result', async (_name, publication, sentence) => {
    expect(generalImageKeepProblem(publication)).toBe(sentence);
    const task = await openResult(async () => publication);
    expect(said()).toEqual([]);
    await task.press();
    expect(task.controller.keep).toHaveBeenCalledTimes(1);
    expect(said()).toEqual([sentence]);
  });

  it('a Keep that throws is reported as unconfirmed, never as unchanged', async () => {
    const task = await openResult(async () => { throw new Error('lost'); });
    await task.press();
    expect(said()).toEqual([KEEP_COPY.uncertain]);
  });

  it('a press on a result that moved on says so and keeps nothing', async () => {
    const task = await openResult(async () => ({ status: 'invalid' }));
    task.set({ intentRevision: 1 }, true);
    await task.press();
    expect(task.controller.keep).not.toHaveBeenCalled();
    // The panel then draws the state the controller had already reached.
    act(() => task.set({}));
    expect(said()).toEqual([KEEP_COPY.moved]);
  });

  it('the sentence goes when the next Keep lands, and does not follow the person to another result', async () => {
    const answers: GeneralImagePublication[] = [{ status: 'failed' }, { status: 'failed' }, { status: 'published', historyEntryId: 'h', layerId: 'l', form: 'overlay',
      binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null }];
    const task = await openResult(async set => { const next = answers.shift()!; if (next.status === 'published') set({ phase: 'published' }); return next; });
    await task.press();
    expect(said()).toEqual([KEEP_COPY.failed]);
    act(() => task.set({ candidates: [{ ...candidate, id: 'candidate-2' }], selectedCandidateId: 'candidate-2' }));
    expect(said()).toEqual([]);
    await task.press();
    expect(said()).toEqual([KEEP_COPY.failed]);
    await task.press();
    expect(said()).toEqual([]);
  });

  it.each([
    ['stale', { terminalReason: 'source-changed' }],
    ['uncertain', { notice: { kind: 'publication-uncertain', text: 'Keep may have completed.' } }],
  ] as const)('%s: when the failure card already says it, it is said once', async (status, view) => {
    const task = await openResult(async set => { set({ phase: 'failed', ...view }); return { status }; });
    await task.press();
    expect(document.querySelector('[data-general-image-keep-problem]')).toBeNull();
    expect(document.querySelector('[data-general-image-failure-sentence],[data-general-image-failure]')?.textContent ?? document.body.textContent).toMatch(status === 'stale' ? /photo changed/iu : /History/u);
  });
});
