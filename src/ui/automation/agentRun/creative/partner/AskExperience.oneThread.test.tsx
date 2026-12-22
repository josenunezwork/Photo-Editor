// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useMemo, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCapture, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GeneralImageTaskPanel } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskPanel';
import { GENERAL_IMAGE_SEND_CARD_COPY as SEND_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { GeneralImageThreadContext, type GeneralImageLiveTurn } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';
import type { AskDraft, AskMessage } from './askPresentationTypes';
import { resetAskAreaState } from './area/askAreaState';

const earlier: readonly AskMessage[] = [
  { id: 'm1', role: 'user', text: 'Make it warmer', reply: 'Warmer, +20 %.', requestOrdinal: 1 },
  { id: 'm2', role: 'user', text: 'Brighten it', reply: 'Brighter, +10 %.', requestOrdinal: 2 },
  { id: 'm3', role: 'user', text: 'Replace the background with a beach', requestOrdinal: 3 },
];

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...overrides };
}

/** Stands in for the host: the box's words live in state, and the engine's live turn (if any) is its queue. */
function Thread({ engine, onInput, onSendToEngine, onEngineFollowUp }: Readonly<{ engine: ReactNode; onInput: AskExperienceProps['onInput'];
  onSendToEngine: (text: string) => void; onEngineFollowUp?: (text: string) => boolean }>) {
  const [draft, setDraft] = useState<AskDraft>({ text: '', context: null });
  const [turn, setTurn] = useState<GeneralImageLiveTurn | null>(null);
  const composerHoldsWords = draft.text.trim().length > 0;
  const [startShown, setStartShown] = useState(false);
  const seat = useMemo(() => ({ onLiveTurn: setTurn, onStartShown: setStartShown, composerHoldsWords }), [composerHoldsWords]);
  const queue = onEngineFollowUp ?? (turn ? (text: string) => turn.queue(text) : undefined);
  // As the host does: the live turn's row takes the reply's seat and its Stop is the send seat's.
  return <AskExperience {...props({ draft, onDraftChange: setDraft, onInput, onSendToEngine, messages: earlier, taskWorkspaceActive: true,
    onEngineFollowUp: queue, engineStartShown: startShown, engineTurn: turn ? { live: turn.live ?? null, onStop: turn.stop } : null, slots: { workspaceSwitch: <GeneralImageThreadContext.Provider value={seat}>{engine}</GeneralImageThreadContext.Provider> } })} />;
}

const box = () => document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')!;
const typeAndEnter = (words: string) => {
  fireEvent.change(box(), { target: { value: words } });
  fireEvent.keyDown(box(), { key: 'Enter' });
};

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); generalImageSessionSetup.clear();
  if (!URL.createObjectURL) Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:mock') });
  if (!URL.revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn(() => undefined) });
});
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); generalImageSessionSetup.clear(); resetAskAreaState(); act(() => useEditorStore.setState({ document: null })); });

describe('one thread: the engine turn is the Now turn of the same thread, with the same box', () => {
  it('keeps the earlier steps and the box, draws the engine inside the Now turn, and sends the box to the engine queue', () => {
    const onInput = vi.fn(), onSendToEngine = vi.fn(), onEngineFollowUp = vi.fn(() => true);
    render(<Thread engine={<section aria-label="Engine turn">Engine steps</section>} onInput={onInput} onSendToEngine={onSendToEngine} onEngineFollowUp={onEngineFollowUp} />);

    expect(document.querySelector('[data-ask-row-id="m1"]')).not.toBeNull();
    expect(document.querySelector('[data-ask-row-id="m2"]')).not.toBeNull();
    expect(document.querySelector('[data-ask-composer]')).not.toBeNull();
    const now = document.querySelector('[data-ask-now]')!;
    expect(now.contains(screen.getByRole('region', { name: 'Engine turn' }))).toBe(true);
    // The person's words are their own bubble in the Now turn, not a quote inside the engine.
    expect(now.querySelector('[data-ask-row-id="m3"] [data-ask-turn-bubble]')?.textContent).toBe('Replace the background with a beach');

    typeAndEnter('Also make the shadow softer');
    expect(onEngineFollowUp).toHaveBeenCalledWith('Also make the shadow softer');
    expect(onInput).not.toHaveBeenCalled();
    expect(onSendToEngine).not.toHaveBeenCalled();
    expect(box().value).toBe('');
  });

  it('emits no engine input before the Send card\'s Start; after Start the box joins the run\'s queue', async () => {
    window.history.replaceState(null, '', `/#engine=${'ab'.repeat(32)}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    act(() => { useEditorStore.setState({ document: createBlankDocument(4, 4, 'Photo') }); });
    const task = makeController();
    const onInput = vi.fn(), onSendToEngine = vi.fn();
    render(<Thread onInput={onInput} onSendToEngine={onSendToEngine} engine={<GeneralImageTaskPanel initialGoal="Replace the background with a beach" confirmFromAsk onClose={vi.fn()}
      pairWorker={vi.fn(async () => ({ controller: task.controller, status: worker }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => capture)} />} />);

    const send = await screen.findByRole('button', { name: SEND_COPY.sendWithPhoto }) as HTMLButtonElement;
    await waitFor(() => expect(send.disabled).toBe(false));
    // The Send card is the Now turn's reply seat; the engine draws no header or request quote of its own there.
    expect(document.querySelector('[data-ask-now]')!.contains(send)).toBe(true);
    expect(document.querySelector('[data-general-image-task] header h3')?.closest('.sr-only')).not.toBeNull();

    typeAndEnter('Also make the shadow softer');
    await act(async () => {});
    expect(task.controller.start).not.toHaveBeenCalled();
    expect(task.controller.steer).not.toHaveBeenCalled();
    expect(onInput).not.toHaveBeenCalled();
    expect(onSendToEngine).not.toHaveBeenCalled();
    expect(box().value).toBe('Also make the shadow softer');
    // Idle engine panel: the bottom box explains where to act instead of blaming a false "Still working" busy state.
    expect(screen.getByText(ASK_COPY.engineIdleComposer)).toBeTruthy();
    expect(screen.getByRole('group', { name: ASK_COPY.engineIdleComposer })).toBeTruthy();
    expect(screen.queryByRole('group', { name: ASK_REFUSAL_COPY.busy })).toBeNull();

    fireEvent.click(send);
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('[data-general-image-phase="planning"]')).not.toBeNull());
    expect(screen.queryByText(ASK_COPY.engineIdleComposer)).toBeNull();
    typeAndEnter('Also make the shadow softer');
    await waitFor(() => expect(task.controller.steer).toHaveBeenCalledWith('Also make the shadow softer'));
    expect(onInput).not.toHaveBeenCalled();
    expect(task.controller.start).toHaveBeenCalledTimes(1);
  });

  it.each([
    { paid: true, said: 'Sent to the image engine · paid images on, up to $2.00', imageCap: 2_000_000 },
    { paid: false, said: 'Sent to the image engine · paid images off', imageCap: 0 },
  ])('says under the engine’s rail that the turn went to the engine, with the paid images it started with (paid: $paid)', async ({ paid, said, imageCap }) => {
    window.history.replaceState(null, '', `/#engine=${'ab'.repeat(32)}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    act(() => { useEditorStore.setState({ document: createBlankDocument(4, 4, 'Photo') }); });
    const task = makeController();
    const status = paid ? worker : { ...worker, imageService: null };
    render(<Thread onInput={vi.fn()} onSendToEngine={vi.fn()} engine={<GeneralImageTaskPanel initialGoal="Replace the background with a beach" confirmFromAsk onClose={vi.fn()}
      pairWorker={vi.fn(async () => ({ controller: task.controller, status }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => capture)} />} />);
    const send = await screen.findByRole('button', { name: SEND_COPY.sendWithPhoto }) as HTMLButtonElement;
    await waitFor(() => expect(send.disabled).toBe(false));
    // Nothing has gone yet: the Send card says what would, and no line claims a route.
    expect(document.querySelector('[data-ask-turn-route]')).toBeNull();
    fireEvent.click(send);
    await waitFor(() => expect(document.querySelector('[data-general-image-phase="planning"]')).not.toBeNull());
    // The line says exactly the image cap the run was started with.
    expect(task.controller.start).toHaveBeenCalledWith(expect.objectContaining({ maxImageCostMicros: imageCap }));
    const line = await waitFor(() => { const found = document.querySelector('[data-ask-turn-route="engine"]'); expect(found?.textContent).toBe(said); return found; });
    // The run is live, so the rail is the thread's one row and the line sits directly under it.
    expect(document.querySelector('[data-ask-now-reply] [data-ask-engine-live-line]')?.nextElementSibling).toBe(line);
  });

  it('draws a live run as one row in the reply\'s seat whose dots open the rail; the panel keeps no rail, requirements or tries of its own', async () => {
    window.history.replaceState(null, '', `/#engine=${'ab'.repeat(32)}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    act(() => { useEditorStore.setState({ document: createBlankDocument(4, 4, 'Photo') }); });
    const task = makeController();
    render(<Thread onInput={vi.fn()} onSendToEngine={vi.fn()} engine={<GeneralImageTaskPanel initialGoal="Replace the background with a beach" confirmFromAsk onClose={vi.fn()}
      pairWorker={vi.fn(async () => ({ controller: task.controller, status: worker }))} readAsset={vi.fn(async () => null)} captureCurrentPhoto={vi.fn(async () => capture)} />} />);
    const send = await screen.findByRole('button', { name: SEND_COPY.sendWithPhoto }) as HTMLButtonElement;
    await waitFor(() => expect(send.disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(document.querySelector('[data-general-image-phase="planning"]')).not.toBeNull());
    act(() => { task.setView({ ...task.controller.getSnapshot(), startedAt: Date.now(), requirements: [{ id: 'r1', text: 'Beach behind the subject', status: 'open', step: null, basis: 'model' },
      { id: 'r2', text: 'Keep the subject sharp', status: 'open', step: null, basis: 'model' }] }); });

    const row = await waitFor(() => { const found = document.querySelector<HTMLElement>('[data-ask-now-reply] [data-ask-engine-live-line]'); expect(found).not.toBeNull(); return found!; });
    const panel = document.querySelector<HTMLElement>('[data-general-image-task]')!;
    expect(panel.querySelector('[data-general-image-progress]')).toBeNull();
    expect(panel.querySelector('[data-general-image-rail]')).toBeNull();
    expect(panel.querySelector('[data-general-image-live-requirements]')).toBeNull();
    expect(panel.querySelector('[data-general-image-tries]')).toBeNull();
    // The rail's Stop moved onto the row; the panel draws none. With an empty box the send seat is the turn's Stop, so the
    // row has none; once the box holds words the seat is Send and the row draws the one Stop. One press sends one stop.
    expect(panel.querySelector('[data-ask-stop]')).toBeNull();
    expect(row.querySelector('[data-ask-live-stop]')).toBeNull();
    fireEvent.change(box(), { target: { value: 'softer shadow' } });
    const stops = await waitFor(() => { const found = row.querySelectorAll<HTMLButtonElement>('[data-ask-live-stop] [data-ask-stop]'); expect(found).toHaveLength(1); return found; });
    fireEvent.click(stops[0]!);
    fireEvent.click(stops[0]!);
    expect(task.controller.stop).toHaveBeenCalledTimes(1);

    fireEvent.click(row.querySelector('[data-ask-live-dots]')!);
    await waitFor(() => expect(row.querySelector('[data-ask-live-body] [data-general-image-rail]')).not.toBeNull());
    expect(row.querySelector('[data-ask-live-body] [data-general-image-live-requirements]')).not.toBeNull();
    expect(panel.querySelector('[data-general-image-rail]')).toBeNull();

    // Once the run is no longer live the row leaves the reply's seat.
    act(() => { task.setView({ ...task.controller.getSnapshot(), phase: 'stopped', activeRequest: null }); });
    await waitFor(() => expect(document.querySelector('[data-ask-engine-live-line]')).toBeNull());
    // The card that started it is gone too, so the box no longer points at one; words in it are told where to go.
    expect(screen.queryByText(ASK_COPY.engineIdleComposer)).toBeNull();
    expect(screen.getByText('Choose Back to Ask to send this.')).toBeTruthy();
    fireEvent.change(box(), { target: { value: '' } });
    expect(screen.queryByText('Choose Back to Ask to send this.')).toBeNull();
    expect(screen.queryByText(ASK_COPY.engineIdleComposer)).toBeNull();
  });
});

const sourceAsset: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))! };
const capture: GeneralImageCapture = { binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-1', asset: sourceAsset };
const worker: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-gemini', runtime: 'ready', provider: 'codex-cli', model: 'gpt-6.2-sol', providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' },
};
const idleView: GeneralImageTaskView = {
  taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle',
  pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null,
  activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [],
  noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000,
  modelReceipts: [], error: null,
};

function makeController() {
  let view = idleView;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => { view = next; for (const listener of listeners) listener(); };
  const controller = {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: vi.fn(async () => { setView({ ...view, taskId: 'task-1', assignmentId: 'asg-1', phase: 'planning', source: sourceAsset, goal: 'Replace the background with a beach' }); }),
    answer: vi.fn(async () => undefined), correct: vi.fn(async () => undefined), steer: vi.fn(() => 'queued' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => true),
    resume: vi.fn(async () => undefined), setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'invalid' as const })), proceed: vi.fn(async () => undefined),
    continueAssignment: vi.fn(async () => undefined), stop: vi.fn(), dispose: vi.fn(),
  } as unknown as GeneralImageTaskController;
  return { controller, setView };
}
