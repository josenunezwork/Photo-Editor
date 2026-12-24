// @vitest-environment jsdom
// After a Keep, the next request is about the area marked now: what leaves is what its Send card shows.
import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageCapture, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { clearAskMarkedArea, resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ENGINE_FAILURE_COPY } from './engineProblemFixCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { taskAssetsForCapture } from './generalImageTaskAssets';
import { markScope } from './useKeptMark';

const SIZE = 16;
const pixels = (value: number, alpha: (index: number) => number = () => 255) => {
  const bytes = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i += 1) bytes.set([value, value, value, alpha(i)], i * 4);
  return encodeGeneralImagePixels(SIZE, SIZE, bytes)!;
};
const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', ...pixels(40) };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 }, repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null };
const candidate: GeneralImageCandidate = { id: 'candidate-1', pixels: pixels(90), summary: 'Candidate result', measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 }, hardChecks: 'passed', review: 'pending', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [] };

/** A mark over these squares of the photo. */
const mark = (...cells: readonly number[]) => { const mask = new Float32Array(SIZE * SIZE); for (const cell of cells) mask[cell] = 1; return mask; };
const at = (x: number, y: number) => y * SIZE + x;
const LEFT = [at(1, 1), at(2, 1), at(1, 2), at(2, 2)], TWO = [at(1, 1), at(2, 1), at(5, 5), at(6, 5)], DAB = [at(9, 9)];
const editor = () => useEditorStore.getState();
const setMark = (cells: readonly number[]) => act(() => {
  const { id, revision, width, height } = editor().document!;
  setAskMarkedArea({ documentId: id, revision, width, height }, mark(...cells));
});
const clearMark = () => act(() => clearAskMarkedArea(editor().document));
const setSelection = (cells: readonly number[]) => act(() => {
  useEditorStore.setState(state => ({ document: { ...state.document!, selection: { width: SIZE, height: SIZE, data: mark(...cells) } } }) as never);
});

/** Reads the mark as the task host does. */
const captureNow = async (selection: 'ignore' | 'editable' | 'protected'): Promise<GeneralImageCapture> => {
  const document = editor().document!, area = resolveActiveAskArea(document);
  const mask = selection === 'ignore' || area.ignoredDocumentSelection ? null : area.featheredMask;
  return { binding: { documentId: document.id, revision: document.revision, generation: 1 }, sourceKey: `key-${String(document.revision)}`, asset: source,
    ...(mask ? { selectionMask: { id: 'selection', name: 'Marked area', role: 'mask' as const, ...pixels(255, index => Math.round((selection === 'protected' ? 1 - mask[index]! : mask[index]!) * 255)) }, areaOrigin: 'person' as const } : {}) };
};
/** The squares a request may change, or null for the whole photo. */
const areaOf = (input: GeneralImageTaskInput) => {
  const mask = input.assets.find(asset => asset.role === 'mask');
  if (!mask) return null;
  const alpha = decodeGeneralImagePixels(mask)!;
  return Array.from({ length: SIZE * SIZE }, (_, index) => index).filter(index => alpha[index * 4 + 3]! > 127);
};
const cardNote = (card: HTMLElement) => card.querySelector('[data-general-image-send-mark-note]')?.textContent ?? null;
const cardAreas = (card: HTMLElement) => card.querySelector('[data-general-image-send-region-count]')?.getAttribute('data-general-image-send-region-count') ?? null;

interface Options { readonly goal?: string; readonly engineArea?: boolean; readonly guard?: boolean; readonly fail?: (input: GeneralImageTaskInput) => boolean }

/** Ask's words go to the panel; a declined follow-up opens a new panel that repeats the remembered free setup, as the task entry does. */
function open({ goal: firstGoal = 'Brighten it', engineArea = false, guard = true, fail = () => false }: Options = {}) {
  const sent: GeneralImageTaskInput[] = [], declined: string[] = [];
  let tasks = 0;
  const child = (): GeneralImageTaskController => {
    let view = idle;
    const listeners = new Set<() => void>();
    const set = (next: GeneralImageTaskView) => { view = next; for (const listener of listeners) listener(); };
    return { getSnapshot: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      start: vi.fn(async (input: GeneralImageTaskInput) => {
        sent.push(input);
        const task = { ...idle, taskId: `task-${String(tasks += 1)}`, source: input.assets[0]!, goal: input.goal };
        const id = `candidate-${String(tasks)}`;
        set(fail(input) ? { ...task, phase: 'failed', error: 'No result.' } : { ...task, phase: 'ready', selectedCandidateId: id,
          candidates: [{ ...candidate, id, pixels: pixels(90 + tasks), ...(engineArea ? { canonicalRegionKey: 'lp-target-1' } : {}) }] });
      }),
      keep: vi.fn(async () => { editor().addLayer({ name: 'Engine result' });
        return { status: 'published' as const, historyEntryId: 'keep', layerId: editor().activeLayerId!, form: 'replacement' as const, binding: { documentId: editor().document!.id, revision: editor().document!.revision, generation: 1 }, sourceKey: 'kept' }; }),
      answer: vi.fn(), correct: vi.fn(), steer: vi.fn(() => 'refused' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => false), resume: vi.fn(), setPace: vi.fn(),
      selectCandidate: vi.fn(), proceed: vi.fn(), continueAssignment: vi.fn(), stop: vi.fn(), dispose: vi.fn() } as unknown as GeneralImageTaskController;
  };
  let controller = null as GeneralImageTaskController | null;
  const pairWorker = vi.fn(async () => {
    controller = createGeneralImageFollowupController(child, {
      capture: vi.fn(async () => ({ asset: { ...source, ...pixels(91) }, binding: { documentId: editor().document!.id, revision: editor().document!.revision, generation: 1 }, sourceKey: 'kept' })),
      publish: vi.fn(async publication => { editor().addLayer({ name: 'Engine result' });
        return { status: 'published' as const, historyEntryId: 'keep', layerId: editor().activeLayerId!, form: publication.form, binding: { documentId: editor().document!.id, revision: editor().document!.revision, generation: 1 }, sourceKey: 'kept' }; }),
    }, worker.modelRouting.routine.maxCostMicrosPerCall);
    return { controller, status: worker };
  });
  let ask = (_words: string): void => {};
  function Ask() {
    const [request, setRequest] = useState({ id: 0, goal: firstGoal });
    const [words, setWords] = useState<{ id: number; goal: string; send: boolean } | null>(null);
    ask = goal => setWords(previous => ({ id: (previous?.id ?? 0) + 1, goal, send: true }));
    return <GeneralImageTaskPanel key={request.id} initialGoal={request.goal} express onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => source)}
      captureCurrentPhoto={captureNow} previewPhoto={() => 'data:image/png;base64,AAAA'} {...(words ? { continueGoal: words } : {})}
      onContinueDeclined={goal => { declined.push(goal); setWords(null); setRequest(previous => ({ id: previous.id + 1, goal })); }} />;
  }
  render(<StrictMode><TooltipProvider><Ask /></TooltipProvider></StrictMode>);
  return { sent, declined, followups: () => generalImageFollowups(controller)!,
    ask: (words: string) => act(async () => { ask(words); }),
    async kept() {
      await waitFor(() => expect(sent).toHaveLength(1));
      fireEvent.click(await screen.findByRole('button', { name: COPY.keep }));
      await waitFor(() => expect(controller!.getSnapshot().phase).toBe('published'));
      if (!guard) generalImageFollowups(controller)!.onKeptRequest(null);
    } };
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
async function sendCard() {
  const card = await screen.findByRole('region', { name: CARD.region });
  const send = within(card).getByRole<HTMLButtonElement>('button', { name: CARD.sendWithPhoto });
  await waitFor(() => expect(send.disabled).toBe(false));
  await settle();
  return { card, send };
}

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  act(() => { editor().setDocument(createBlankDocument(SIZE, SIZE, 'Photo')); editor().clearHistory(); });
  // The hardest case: a free setup that starts by itself.
  generalImageSessionSetup.set({ pairingAddress: 'remembered', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); generalImageSessionSetup.clear(); resetAskAreaState(); act(() => useEditorStore.setState({ document: null })); });

describe('a request after a Keep, when the mark changed', () => {
  it.each<[string, () => void, () => void, readonly number[] | null, Options?]>([
    ['mark removed', () => setMark(LEFT), clearMark, null],
    ['mark moved', () => setMark(LEFT), () => setMark(TWO), TWO],
    ['selection taken off the request', () => setSelection(LEFT), clearMark, null],
    ['a spot marked on a photo that had none', () => {}, () => setMark(TWO), TWO],
    ['a spot marked where the engine had chosen its own area', () => {}, () => setMark(TWO), TWO, { engineArea: true }],
    ['mark moved after a second request that failed', () => setMark(LEFT), () => setMark(TWO), TWO, { fail: input => input.goal.includes('Fail') }],
  ])('%s: nothing is sent before a new Send card, and that card shows the area sent', async (_name, before, change, area, options) => {
    before();
    const x = open(options);
    await x.kept();
    if (options?.fail) { await x.ask('Fail this one'); await waitFor(() => expect(x.sent).toHaveLength(2)); await waitFor(() => expect(x.followups().snapshot().busy).toBe(false)); }
    const already = x.sent.length;
    change();
    if (options?.fail) await act(async () => { await x.followups().send('Make it warmer'); });
    else await x.ask('Make it warmer');
    const { card, send } = await sendCard();
    expect(x.sent).toHaveLength(already);
    expect(x.declined).toEqual(['Make it warmer']);
    expect(card.textContent).toContain('Make it warmer');
    expect(cardAreas(card)).toBe(area === null ? null : '2');
    // Why Ask stopped, and what Send does now; never a step to take while Send is ready.
    expect(cardNote(card)).toBe(CARD.markNote('changed', area === null ? 'none' : 'area'));
    expect(card.textContent).not.toContain(CARD.markAreaHint);
    fireEvent.click(send);
    await waitFor(() => expect(x.sent).toHaveLength(already + 1));
    expect(areaOf(x.sent.at(-1)!)).toEqual(area);
    expect(x.sent.at(-1)!.goal).toBe('Make it warmer');
  });

  it('a later draft undone, then the mark moved: the next request stops too, and takes the new mark', async () => {
    setMark(LEFT);
    const x = open();
    await x.kept();
    await x.ask('Make it warmer');
    await waitFor(() => expect(x.sent).toHaveLength(2));
    await act(async () => { await x.followups().send(GENERAL_IMAGE_FOLLOWUP_COPY.undo); });
    expect(x.followups().snapshot().selected).toBe(0);
    setMark(TWO);
    await act(async () => { await x.followups().send('Make it cooler'); });
    await settle();
    expect(x.sent).toHaveLength(2);
    expect(x.declined).toEqual(['Make it cooler']);
    fireEvent.click((await sendCard()).send);
    await waitFor(() => expect(x.sent).toHaveLength(3));
    expect(areaOf(x.sent[2]!)).toEqual(TWO);
  });

  it.each([false, true])('a mark that only pointed at what to remove is the area of the next request, shown on its card first (engine area: %s)', async engineArea => {
    setMark(LEFT);
    const x = open({ goal: 'Remove this cable', engineArea });
    await x.kept();
    expect(areaOf(x.sent[0]!)).toBeNull();
    await x.ask('Make it warmer');
    await settle();
    expect(x.sent).toHaveLength(1);
    const { card, send } = await sendCard();
    expect(cardAreas(card)).toBe('1');
    expect(cardNote(card)).toBe(CARD.markNote('pointed', 'area'));
    fireEvent.click(send);
    await waitFor(() => expect(x.sent).toHaveLength(2));
    expect(areaOf(x.sent[1]!)).toEqual(LEFT);
  });

  // What the card says is checked against the request its Send then makes: its area, and whether the mark points at a thing.
  const markStates: readonly (readonly [string, () => void])[] = [
    ['the mark moved', () => setMark(TWO)], ['a small dab', () => setMark(DAB)], ['an editor selection', () => { clearMark(); setSelection(TWO); }], ['the mark removed', clearMark],
  ];
  it.each(['Make it warmer', 'Remove this screw', 'Remove this', 'Remove this area', 'Remove the logo'].flatMap(words => markStates.map(([state, change]) => [words, state, change] as const)))(
    '%s, %s: the card\'s sentence is what is sent', async (words, _state, change) => {
      setMark(LEFT);
      const x = open();
      await x.kept();
      change();
      // A selection's soft edge is part of the mark, so the mark is read as the app reads it.
      const marked = resolveActiveAskArea(editor().document).featheredMask;
      const area = marked && Array.from(marked.keys()).filter(index => marked[index]! > 0.5);
      await x.ask(words);
      const { card, send } = await sendCard();
      const note = cardNote(card)!;
      fireEvent.click(send);
      await waitFor(() => expect(x.sent).toHaveLength(2));
      const request = x.sent[1]!, points = request.goal.includes('(Where: the person drew a rough mark');
      const kind = areaOf(request) !== null ? 'area' : points ? 'points' : 'none';
      expect(note).toBe(CARD.markNote('changed', kind));
      expect(areaOf(request)).toEqual(kind === 'area' ? area : null);
      if (kind === 'none') expect(marked).toBeNull();
    });

  it('a second removal with the same mark: the card says the mark points, and no area is sent', async () => {
    setMark(LEFT);
    const x = open({ goal: 'Remove this cable' });
    await x.kept();
    await x.ask('Remove this screw');
    const { card, send } = await sendCard();
    expect(cardNote(card)).toBe(CARD.markNote('pointed', 'points'));
    fireEvent.click(send);
    await waitFor(() => expect(x.sent).toHaveLength(2));
    expect(areaOf(x.sent[1]!)).toBeNull();
  });

  // The choices made on the full form, which a card may come back with.
  it.each((['ignore', 'editable', 'protected'] as const).flatMap(choice => [true, false].flatMap(marked => [true, false].map(imported => [choice, marked, imported] as const))))(
    'choice %s, marked %s, added mask %s: the sentence\'s kind is the kind of the request', async (choice, marked, imported) => {
      if (marked) setMark(TWO);
      const added: GeneralImageAsset = { id: 'added', name: 'Mask', role: 'mask', ...pixels(255, index => TWO.includes(index) || index === at(9, 9) ? 255 : 0) };
      const capture = await captureNow(choice);
      const assets = taskAssetsForCapture([source, ...(imported ? [added] : [])], capture)!;
      const area = areaOf({ assets } as GeneralImageTaskInput);
      const outside = Array.from({ length: SIZE * SIZE }, (_, index) => index).filter(index => !TWO.includes(index));
      const kind = markScope(choice, 'Make it warmer', editor().document, imported);
      if (kind === 'mask') expect(area!.every(index => TWO.includes(index) || index === at(9, 9))).toBe(true);
      else expect(area).toEqual(kind === 'area' ? TWO : kind === 'outside' ? outside : null);
      expect(kind === 'unused' || kind === 'none').toBe(area === null);
      if (area === null) expect(kind).toBe(marked ? 'unused' : 'none');
    });

  it('the card\'s note follows the mark while the card is open', async () => {
    setMark(LEFT);
    const x = open();
    await x.kept();
    setMark(TWO);
    await x.ask('Make it warmer');
    const { card } = await sendCard();
    clearMark();
    expect(cardNote(card)).toBe(CARD.markNote('changed', 'none'));
  });

  it('"try again" asks for the words the person typed last', async () => {
    setMark(LEFT);
    const x = open();
    await x.kept();
    clearMark();
    await act(async () => { await x.followups().send(GENERAL_IMAGE_FOLLOWUP_COPY.retry); });
    const { card } = await sendCard();
    expect(card.textContent).toContain('Brighten it');
    expect(x.declined).toEqual(['Brighten it']);
    expect(x.sent).toHaveLength(1);
  });

  it('undoing the kept result or lowering its strength still works at once', async () => {
    setMark(LEFT);
    const x = open();
    await x.kept();
    clearMark();
    await act(async () => { await x.followups().send(GENERAL_IMAGE_FOLLOWUP_COPY.undo); });
    expect(x.followups().snapshot().selected).toBe(0);
    expect(x.declined).toEqual([]);
    expect(x.sent).toHaveLength(1);
  });
});

describe('a request after a Keep, when the mark did not change', () => {
  it.each<[string, () => void, Options?]>([
    ['a mark', () => setMark(LEFT)],
    ['the same squares marked again', () => setMark(LEFT)],
    ['a selection', () => setSelection(LEFT)],
    ['no mark', () => {}],
    ['a later draft undone, the mark left alone', () => setMark(LEFT)],
    ['a pointed removal tried again', () => setMark(LEFT), { goal: 'Remove this cable' }],
    ['no mark, and an area the engine chose', () => {}, { engineArea: true }],
  ])('%s: it goes on with the same bytes and no extra step', async (name, before, options) => {
    const run = async (guard: boolean) => {
      resetAskAreaState();
      act(() => { editor().setDocument({ ...createBlankDocument(SIZE, SIZE, 'Photo'), id: 'photo' }); });
      before();
      const x = open({ ...options, guard });
      await x.kept();
      if (name.startsWith('the same')) setMark(LEFT);
      const undone = name.startsWith('a later draft');
      if (undone) { await x.ask('Make it brighter'); await waitFor(() => expect(x.sent).toHaveLength(2)); await act(async () => { await x.followups().send(GENERAL_IMAGE_FOLLOWUP_COPY.undo); }); }
      await act(async () => { await x.followups().send(name.startsWith('a pointed') ? GENERAL_IMAGE_FOLLOWUP_COPY.retry : 'Make it warmer'); });
      await waitFor(() => expect(x.sent).toHaveLength(undone ? 3 : 2));
      expect(x.declined).toEqual([]);
      expect(document.querySelector('[data-general-image-send-card]')).toBeNull();
      cleanup();
      return JSON.stringify(x.sent.at(-1));
    };
    expect(await run(true)).toBe(await run(false));
  });
});

it('says once that the plan is back, in the words on the card, when its time passes', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-01-05T10:00:00Z') });
  const until = Date.now() + 60_000;
  let view = idle;
  const listeners = new Set<() => void>();
  const controller = { getSnapshot: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, setPace: vi.fn(), stop: vi.fn(), dispose: vi.fn(),
    start: vi.fn(async () => { view = { ...idle, taskId: 'limit', phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-quota', source, error: 'Model provider unavailable.',
      engineProblem: { kind: 'usage-limit', tool: 'claude-cli', until } }; for (const listener of listeners) listener(); }) } as unknown as GeneralImageTaskController;
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Brighten it" express onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller, status: worker }))}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureNow} /></TooltipProvider>);
  for (let i = 0; i < 20; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  const status = [...document.querySelectorAll('[role="status"].sr-only')].find(node => node.textContent !== '')!;
  const waiting = status.textContent;
  expect(waiting).not.toBe(ENGINE_FAILURE_COPY.back);
  const said: string[] = [];
  const watch = new MutationObserver(() => { said.push(status.textContent ?? ''); });
  watch.observe(status, { childList: true, characterData: true, subtree: true });
  for (let i = 0; i < 20; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(said).toEqual([ENGINE_FAILURE_COPY.back]);
  expect(document.querySelector('[data-engine-failure-sentence]')?.textContent).toBe(ENGINE_FAILURE_COPY.back);
  watch.disconnect();
});
