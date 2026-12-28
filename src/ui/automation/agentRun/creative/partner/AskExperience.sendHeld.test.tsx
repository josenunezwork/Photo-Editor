// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { allowAskAreaFinder, askForAskAreaFinder, declineAskAreaFinder, noteAskAreaClickPick, noteAskAreaFinderFailure, readAskAreaFinderQuestion, resetAskAreaFinderQuestionForTests } from './area/askAreaFinderQuestion';
import { getAskAreaMenuHandlers } from './area/askAreaMenu';
import { clearAskMarkedArea, resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from './area/askAreaState';
import { renderStrict } from './testing/renderStrict';
import '@/test/askLateModules';

/*
 * While a clicked object waits on the object finder's download question, the request would go without it. The first
 * Send says so beside the question and sends nothing; the next deliberate one sends the very request it always sent.
 */

const HELD = 'Your mark is not included until you answer this question; press Send again to send without it.';
const FINDING = 'Your mark is still being found, so it is not included yet. Wait a moment, or press Send again to send without it.';
const QUESTION = 'To outline the object you mark, Ask needs a one-time 97 MB download. It runs on this device.';
const initialEditor = useEditorStore.getState();
const view = creativeAssignmentViewFixtureV1({});
let workspace: HTMLDivElement;
let now = 1_000_000;
/** Whether the photo had an area at the moment each request went. */
let areaAtSend: boolean[] = [];

beforeEach(() => {
  areaAtSend = [];
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => {
  cleanup(); workspace.remove();
  act(() => { resetAskAreaFinderQuestionForTests(); resetAskAreaState(); });
  vi.restoreAllMocks();
  act(() => useEditorStore.setState(initialEditor));
});

function mount(text = 'make it red', overrides: Partial<AskExperienceProps> = {}) {
  const onInput = vi.fn((input: { type: string }) => { if (input.type === 'submit' || input.type === 'steer') areaAtSend.push(resolveActiveAskArea(useEditorStore.getState().document).hasArea); });
  renderStrict(<AskExperience view={view} draft={{ text, context: view.inputContext }} onDraftChange={vi.fn()} onInput={onInput} onKeep={vi.fn()}
    presentation="column" activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} {...overrides} />);
  return () => onInput.mock.calls.map(([input]) => input).filter(input => input.type === 'submit' || input.type === 'steer');
}
/** A mark that waits on the question: a click by default, else a brush stroke. */
const wait = async (click = true) => {
  const abort = new AbortController();
  act(() => { void askForAskAreaFinder(abort.signal, click); });
  await screen.findByText(QUESTION, { selector: 'p' });
  return abort;
};
const enter = (repeat = false) => fireEvent.keyDown(document.querySelector('[data-ask-composer="true"]')!, { key: 'Enter', repeat });

describe('Send while a clicked object waits on the download question', () => {
  it('sends nothing the first time and says why; the second press sends the same request as with no question', async () => {
    const sent = mount();
    enter();
    const plain = sent();
    expect(plain).toHaveLength(1);
    await wait();
    fireEvent.click(screen.getByTestId('drive-ask-send'));
    expect(sent()).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe(HELD);
    expect(screen.getByText(QUESTION, { selector: 'p' })).toBeTruthy();
    now += 1_000;
    fireEvent.click(screen.getByTestId('drive-ask-send'));
    expect(sent()).toEqual([plain[0], plain[0]]);
    expect(screen.queryByText(HELD)).toBeNull();
  });

  it('takes neither a double click nor a held-down Enter as the second press', async () => {
    const sent = mount();
    await wait();
    enter();
    now += 50;
    enter();
    now += 5_000;
    enter(true);
    expect(sent()).toHaveLength(0);
    enter();
    expect(sent()).toHaveLength(1);
  });

  it.each([['Not Now', declineAskAreaFinder], ['Download', allowAskAreaFinder]])('an answer (%s) ends the hold: Send sends at once', async (_name, answer) => {
    const sent = mount();
    await wait();
    enter();
    expect(screen.getByText(HELD)).toBeTruthy();
    act(() => { answer(); });
    expect(screen.queryByText(HELD)).toBeNull();
    enter();
    expect(sent()).toHaveLength(1);
  });

  it('a mark that goes away takes the sentence with it, and the next mark is told afresh', async () => {
    const sent = mount();
    const first = await wait();
    enter();
    act(() => first.abort());
    expect(readAskAreaFinderQuestion()).toBe('none');
    now += 1_000;
    await wait();
    expect(screen.queryByText(HELD)).toBeNull();
    enter();
    expect(sent()).toHaveLength(0);
    expect(screen.getByText(HELD)).toBeTruthy();
  });

  it('a brushed area is already part of the request, so nothing is held', async () => {
    const sent = mount();
    await wait(false);
    enter();
    expect(sent()).toHaveLength(1);
    expect(screen.queryByText(HELD)).toBeNull();
  });
});

/** Marks part of the open photo, as an earlier click did. */
const markOld = () => act(() => {
  const { id, revision, width, height } = useEditorStore.getState().document!;
  setAskMarkedArea({ documentId: id, revision, width, height }, new Float32Array(width * height).fill(1, 0, 5));
});
/** A click being found, as the canvas names it. */
const find = () => {
  const cancel = vi.fn(() => { end(); clearAskMarkedArea(useEditorStore.getState().document); });
  const end = noteAskAreaClickPick({ lands: () => true, held: vi.fn(), cancel });
  return { cancel, end };
};
const hasArea = () => resolveActiveAskArea(useEditorStore.getState().document).hasArea;

describe('Send while a clicked object is still being found', () => {
  it('says only that when the finder\'s download fails meanwhile: no question is open to answer', async () => {
    mount();
    act(() => { allowAskAreaFinder(); });
    act(() => { find(); });
    enter();
    expect(screen.getByRole('alert').textContent).toBe(FINDING);
    act(() => noteAskAreaFinderFailure('download-failed'));
    expect(await screen.findByRole('button', { name: 'Try Again' })).toBeTruthy();
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual([FINDING]);
  });

  it('holds the first press; the second sends the request typed with no mark, stops the find and leaves the older mark out', async () => {
    const sent = mount();
    enter();
    const plain = JSON.stringify(sent()[0]);
    markOld();
    const pick = find();
    fireEvent.click(screen.getByTestId('drive-ask-send'));
    expect(sent()).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe(FINDING);
    expect(pick.cancel).not.toHaveBeenCalled();
    // The photo and the route line already show the request the next press sends.
    expect(hasArea()).toBe(false);
    now += 1_000;
    fireEvent.click(screen.getByTestId('drive-ask-send'));
    expect(sent().map(input => JSON.stringify(input))).toEqual([plain, plain]);
    expect(areaAtSend).toEqual([false, false]);
    expect(pick.cancel).toHaveBeenCalledTimes(1);
    expect(hasArea()).toBe(false);
    expect(screen.queryByText(FINDING)).toBeNull();
  });

  it('takes neither a double click nor a held-down Enter as the second press', () => {
    const sent = mount();
    find();
    enter();
    now += 50;
    enter();
    now += 5_000;
    enter(true);
    expect(sent()).toHaveLength(0);
    enter();
    expect(sent()).toHaveLength(1);
  });

  it('the mark landing clears the sentence and sends nothing; the next press sends with it', async () => {
    const sent = mount();
    const pick = find();
    enter();
    act(() => { pick.end(); markOld(); });
    expect(screen.queryByText(FINDING)).toBeNull();
    now += 5_000;
    await act(async () => { await Promise.resolve(); });
    expect(sent()).toHaveLength(0);
    enter();
    expect(areaAtSend).toEqual([true]);
  });

  it('neither a press that meets the mark as it lands nor a held-down Enter sends with it', () => {
    const sent = mount();
    const pick = find();
    enter();
    now += 1_000;
    act(() => { pick.end(); markOld(); });
    now += 100;
    enter();
    now += 5_000;
    enter(true);
    expect(sent()).toHaveLength(0);
    enter();
    expect(areaAtSend).toEqual([true]);
  });

  it('on another photo the hold is over: its own mark shows, and is sent', () => {
    const sent = mount();
    const first = useEditorStore.getState().document!.id;
    noteAskAreaClickPick({ lands: () => useEditorStore.getState().document?.id === first, held: vi.fn(), cancel: vi.fn() });
    markOld();
    enter();
    expect(hasArea()).toBe(false);
    act(() => useEditorStore.setState({ document: createBlankDocument(20, 20, 'Other') }));
    markOld();
    expect(hasArea()).toBe(true);
    expect(screen.queryByText(FINDING)).toBeNull();
    enter(true);
    expect(sent()).toHaveLength(0);
    enter();
    expect(sent()).toHaveLength(1);
    expect(areaAtSend).toEqual([true]);
  });

  it('an area hidden for a click that can no longer mark this photo is shown again before it is sent', () => {
    const sent = mount();
    let lands = true;
    noteAskAreaClickPick({ lands: () => lands, held: vi.fn(), cancel: vi.fn() });
    markOld();
    enter();
    lands = false;
    now += 1_000;
    enter();
    expect(sent()).toHaveLength(0);
    expect(hasArea()).toBe(true);
    now += 1_000;
    enter();
    expect(areaAtSend).toEqual([true]);
  });

  it('a find that ends with nothing clears the sentence and brings the older mark back', () => {
    const sent = mount();
    markOld();
    const pick = find();
    enter();
    expect(hasArea()).toBe(false);
    act(() => pick.end());
    expect(screen.queryByText(FINDING)).toBeNull();
    expect(hasArea()).toBe(true);
    expect(sent()).toHaveLength(0);
  });

  it('a click that can no longer mark this photo holds nothing', () => {
    const sent = mount();
    noteAskAreaClickPick({ lands: () => false, held: vi.fn(), cancel: vi.fn() });
    enter();
    expect(sent()).toHaveLength(1);
  });
});

describe('the other presses that send, beside an open photo', () => {
  const fresh = creativeAssignmentViewFixtureV1({ brief: null });
  const refused = { currentDraft: null, refusal: 'unsupported' as const, reply: { kind: 'hint' as const, reason: 'not-understood' as const, text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood } };
  // Words about the light, so that a starter stands under the refusal.
  const asked = [{ id: 'm1', role: 'user' as const, text: 'it feels so gloomy in here' }];
  const job = (words: string) => act(() => getAskAreaMenuHandlers()?.onJob?.({ words, label: words } as never));
  const jobRow = () => fireEvent.click(document.querySelector('[data-ask-job-row="white-background"]')!);
  const starter = () => fireEvent.click(document.querySelector('[data-ask-starter="on-device"]')!);
  const checked = async (overrides: object) => ({ ...await creativeAssignmentCheckedViewFixtureV1(), ...overrides }) as typeof view;

  // Each path: how the press is made, over which view.
  const paths: [string, () => Promise<Partial<AskExperienceProps>>, () => void][] = [
    ['a job row (submitPick, pickJob)', async () => ({ view: fresh }), jobRow],
    ['a starter (chooseStarter)', async () => ({ view: await checked(refused), messages: asked }), starter],
    ['a chip’s words (sendWords)', async () => ({ view: await checked({ currentDraft: null }) }), () => job('make it warmer')],
  ];
  describe.each(paths)('%s', (_name, view, press) => {
    it.each([['the open question', HELD, () => wait()], ['a running find', FINDING, async () => { find(); }]])('waits once for %s, then goes with no mark', async (_why, sentence, start) => {
      const sent = mount('', { ...await view(), draft: { text: '', context: null } });
      await start();
      press();
      expect(sent()).toHaveLength(0);
      expect(screen.getByText(sentence)).toBeTruthy();
      now += 50;
      press();
      expect(sent()).toHaveLength(0);
      now += 1_000;
      press();
      expect(sent()).toHaveLength(1);
      expect(areaAtSend).toEqual([false]);
      expect(screen.queryByText(sentence)).toBeNull();
    });

    it('is never held for a set of photos', async () => {
      const sent = mount('', { ...await view(), draft: { text: '', context: null }, isSetRequest: () => true });
      find();
      press();
      expect(sent()).toHaveLength(1);
      expect(screen.queryByText(FINDING)).toBeNull();
    });
  });

  it('a typed set request is never held', () => {
    const sent = mount('make all my photos warmer', { isSetRequest: () => true });
    find();
    enter();
    expect(sent()).toHaveLength(1);
  });

  it('a job row that opens the engine waits too, and its list stays open for the next press', () => {
    const onOpenEngineStarter = vi.fn();
    mount('', { view: fresh, draft: { text: '', context: null }, onOpenEngineStarter, engineConnected: true });
    find();
    const engineRow = document.querySelector<HTMLElement>('[data-ask-job-row="shadow"]')!;
    fireEvent.click(engineRow);
    expect(onOpenEngineStarter).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ask-job-row="shadow"]')).toBe(engineRow);
    now += 1_000;
    fireEvent.click(engineRow);
    expect(onOpenEngineStarter).toHaveBeenCalledTimes(1);
  });

  it('a chip held down by its key is one press, however long it is held', async () => {
    const sent = mount('', { view: fresh, draft: { text: '', context: null } });
    find();
    const row = document.querySelector<HTMLElement>('[data-ask-job-row="white-background"]')!;
    const key = (repeat: boolean) => { fireEvent.keyDown(row, { key: 'Enter', repeat }); fireEvent.click(row); };
    key(false);
    for (let i = 0; i < 5; i += 1) { now += 500; key(true); }
    expect(sent()).toHaveLength(0);
    fireEvent.keyUp(row, { key: 'Enter' });
    key(false);
    expect(sent()).toHaveLength(1);
  });

  it('an engine button that would start at once waits; one that opens the Send card does not', async () => {
    const onOpenEngine = vi.fn();
    const route = vi.fn(() => 'express' as 'express' | 'review');
    mount('', { view: await checked(refused), messages: [{ id: 'm1', role: 'user', text: 'remove the cable' }], draft: { text: '', context: null }, onOpenEngine, engineOpenRoute: route });
    find();
    const press = () => fireEvent.click(screen.getAllByRole('button', { name: ASK_OFFER_COPY.sendToEngine })[0]!);
    press();
    expect(onOpenEngine).not.toHaveBeenCalled();
    now += 1_000;
    press();
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
    cleanup();
    route.mockReturnValue('review');
    mount('', { view: await checked(refused), messages: [{ id: 'm1', role: 'user', text: 'remove the cable' }], draft: { text: '', context: null }, onOpenEngine, engineOpenRoute: route });
    find();
    fireEvent.click(screen.getAllByRole('button', { name: ASK_OFFER_COPY.reviewInEngine })[0]!);
    expect(onOpenEngine).toHaveBeenCalledTimes(2);
  });

  it('an undo and a change to the draft on the photo do not wait', async () => {
    const sent = mount('', { view: await checked({ currentDraft: null }), draft: { text: '', context: null } });
    find();
    job('undo that');
    expect(sent()).toHaveLength(1);
    cleanup();
    const steered = mount('', { view: await creativeAssignmentCheckedViewFixtureV1(), draft: { text: '', context: null } });
    job('a bit less');
    expect(steered()).toHaveLength(1);
    expect(screen.queryByText(FINDING)).toBeNull();
  });
});

describe('Enter while the request before is still being read', () => {
  /** The next words typed and sent during a run; `settle` is the view the run ends in. */
  const during = () => {
    const sent = vi.fn();
    let settle = (_next: typeof view) => {};
    const running = { ...view, execution: 'interpreting' as const, actions: { ...view.actions,
      submit: { enabled: false as const, reason: 'busy' as const }, steer: { enabled: false as const, reason: 'busy' as const } } } as typeof view;
    const Box = () => {
      const [shown, setShown] = useState(running);
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      settle = setShown;
      return <AskExperience view={shown} draft={draft} onDraftChange={setDraft} onInput={sent} onKeep={vi.fn()} presentation="column"
        activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} />;
    };
    renderStrict(<Box />);
    fireEvent.change(document.querySelector('[data-ask-composer="true"]')!, { target: { value: 'make it brighter' } });
    enter();
    expect(sent).not.toHaveBeenCalled();
    return { sent, settle: (next: typeof view) => act(() => settle(next)) };
  };
  const later = (sourceDigest = view.inputContext!.sourceDigest) => ({ ...view, inputContext: { ...view.inputContext!, sourceDigest, workEpoch: view.inputContext!.workEpoch + 1 } });

  it('sends the words once, about the result, when the reading is done', () => {
    const { sent, settle } = during();
    settle(later());
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]![0]).toMatchObject({ text: 'make it brighter', context: later().inputContext });
  });

  it('keeps the words in the box when the photo changed under them', () => {
    const { sent, settle } = during();
    settle(later('f'.repeat(64)));
    expect(sent).not.toHaveBeenCalled();
  });

  it('sends the words once when typed and sent during Undo renewal, waiting across the restoring gap until the draft settles', () => {
    const sent = vi.fn();
    let setShown!: (next: typeof view) => void;
    let setRestoring!: (next: boolean) => void;
    const changed = { ...view, sourceStatus: 'changed' as const, execution: 'idle' as const,
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'stale-source' as const },
        steer: { enabled: false as const, reason: 'stale-source' as const } } } as typeof view;
    const reconciledGap = { ...view, sourceStatus: 'current' as const, execution: 'idle' as const, inputContext: null } as typeof view;
    const restoringRun = { ...view, sourceStatus: 'current' as const, execution: 'interpreting' as const,
      inputContext: { ...view.inputContext!, sourceDigest: 'e'.repeat(64), workEpoch: view.inputContext!.workEpoch + 1 },
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'busy' as const },
        steer: { enabled: false as const, reason: 'busy' as const } } } as typeof view;
    const restored = later('e'.repeat(64));
    const Box = () => {
      const [shown, updateShown] = useState(changed);
      const [restoring, updateRestoring] = useState(false);
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      setShown = updateShown;
      setRestoring = updateRestoring;
      return <AskExperience view={shown} draft={draft} onDraftChange={setDraft} onInput={sent} onKeep={vi.fn()} presentation="column"
        keptUndo={{ available: true, onUndo: vi.fn(), undone: true, restoring }}
        activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} />;
    };
    renderStrict(<Box />);
    fireEvent.change(document.querySelector('[data-ask-composer="true"]')!, { target: { value: 'More contrast' } });
    enter();
    expect(sent).not.toHaveBeenCalled();
    // Host finishes reconcile-source (current + idle + inputContext: null) while restoreUndoneKeep is still pending.
    act(() => { setRestoring(true); setShown(reconciledGap); });
    expect(sent).not.toHaveBeenCalled();
    // restoreUndoneKeep starts running and clears restoring in the same batch.
    act(() => { setRestoring(false); setShown(restoringRun); });
    expect(sent).not.toHaveBeenCalled();
    act(() => { setShown(restored); });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]![0]).toMatchObject({ type: 'steer', text: 'More contrast', context: restored.inputContext });
  });

  it('rebinds words typed during Undo renewal without sending when Send was not pressed', () => {
    const sent = vi.fn();
    let setShown!: (next: typeof view) => void;
    let setRestoring!: (next: boolean) => void;
    const changed = { ...view, sourceStatus: 'changed' as const, execution: 'idle' as const,
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'stale-source' as const },
        steer: { enabled: false as const, reason: 'stale-source' as const } } } as typeof view;
    const reconciledGap = { ...view, sourceStatus: 'current' as const, execution: 'idle' as const, inputContext: null } as typeof view;
    const restored = later('e'.repeat(64));
    const Box = () => {
      const [shown, updateShown] = useState(changed);
      const [restoring, updateRestoring] = useState(false);
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      setShown = updateShown;
      setRestoring = updateRestoring;
      return <AskExperience view={shown} draft={draft} onDraftChange={setDraft} onInput={sent} onKeep={vi.fn()} presentation="column"
        keptUndo={{ available: true, onUndo: vi.fn(), undone: true, restoring }}
        activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} />;
    };
    renderStrict(<Box />);
    fireEvent.change(document.querySelector('[data-ask-composer="true"]')!, { target: { value: 'More contrast' } });
    act(() => { setRestoring(true); setShown(reconciledGap); });
    act(() => { setRestoring(false); setShown(restored); });
    expect(sent).not.toHaveBeenCalled();
    enter();
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]![0]).toMatchObject({ type: 'steer', text: 'More contrast', context: restored.inputContext });
  });

  it('holds and rebinds words typed during the restoring gap between reconcile-source and draft restore', () => {
    const sent = vi.fn();
    let setShown!: (next: typeof view) => void;
    let setRestoring!: (next: boolean) => void;
    const reconciledGap = { ...view, sourceStatus: 'current' as const, execution: 'idle' as const, inputContext: null } as typeof view;
    const restored = later('e'.repeat(64));
    const Box = () => {
      const [shown, updateShown] = useState(reconciledGap);
      const [restoring, updateRestoring] = useState(true);
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      setShown = updateShown;
      setRestoring = updateRestoring;
      return <AskExperience view={shown} draft={draft} onDraftChange={setDraft} onInput={sent} onKeep={vi.fn()} presentation="column"
        keptUndo={{ available: true, onUndo: vi.fn(), undone: true, restoring }}
        activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} />;
    };
    renderStrict(<Box />);
    fireEvent.change(document.querySelector('[data-ask-composer="true"]')!, { target: { value: 'More contrast' } });
    enter();
    expect(sent).not.toHaveBeenCalled();
    act(() => { setRestoring(false); setShown(restored); });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]![0]).toMatchObject({ type: 'steer', text: 'More contrast', context: restored.inputContext });
  });

  it('keeps pre-existing words stale across current -> changed -> current with a new digest', () => {
    const sent = vi.fn();
    let setShown!: (next: typeof view) => void;
    const changed = { ...view, sourceStatus: 'changed' as const, execution: 'idle' as const,
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'stale-source' as const },
        steer: { enabled: false as const, reason: 'stale-source' as const } } } as typeof view;
    const afterChange = later('e'.repeat(64));
    const Box = () => {
      const [shown, updateShown] = useState(view);
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      setShown = updateShown;
      return <AskExperience view={shown} draft={draft} onDraftChange={setDraft} onInput={sent} onKeep={vi.fn()} presentation="column"
        activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} />;
    };
    renderStrict(<Box />);
    fireEvent.change(document.querySelector('[data-ask-composer="true"]')!, { target: { value: 'Old words written before undo' } });
    act(() => { setShown(changed); });
    act(() => { setShown(afterChange); });
    expect(sent).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_COPY.staleDraft)).toBeTruthy();
    expect((screen.getByTestId('drive-ask-send') as HTMLButtonElement).disabled).toBe(true);
    enter();
    expect(sent).not.toHaveBeenCalled();
  });

  it('does not auto-send words held during an earlier run when the photo changes through changed to a new digest', () => {
    const { sent, settle } = during();
    const changed = { ...view, sourceStatus: 'changed' as const, execution: 'idle' as const,
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'stale-source' as const },
        steer: { enabled: false as const, reason: 'stale-source' as const } } } as typeof view;
    settle(changed);
    settle(later('f'.repeat(64)));
    expect(sent).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_COPY.staleDraft)).toBeTruthy();
    expect((screen.getByTestId('drive-ask-send') as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('[data-ask-send-held-ring]')).toBeNull();
  });

  it('still sends once when an active Undo reload takes longer than ASK_HELD_SEND_MS (e.g. a 24 MP photo)', () => {
    const sent = vi.fn();
    let setShown!: (next: typeof view) => void;
    let setRestoring!: (next: boolean) => void;
    const changed = { ...view, sourceStatus: 'changed' as const, execution: 'idle' as const,
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'stale-source' as const },
        steer: { enabled: false as const, reason: 'stale-source' as const } } } as typeof view;
    const reconciledGap = { ...view, sourceStatus: 'current' as const, execution: 'idle' as const, inputContext: null } as typeof view;
    const restoringRun = { ...view, sourceStatus: 'current' as const, execution: 'interpreting' as const,
      inputContext: { ...view.inputContext!, sourceDigest: 'e'.repeat(64), workEpoch: view.inputContext!.workEpoch + 1 },
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'busy' as const },
        steer: { enabled: false as const, reason: 'busy' as const } } } as typeof view;
    const restored = later('e'.repeat(64));
    const Box = () => {
      const [shown, updateShown] = useState(changed);
      const [restoring, updateRestoring] = useState(false);
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      setShown = updateShown;
      setRestoring = updateRestoring;
      return <AskExperience view={shown} draft={draft} onDraftChange={setDraft} onInput={sent} onKeep={vi.fn()} presentation="column"
        keptUndo={{ available: true, onUndo: vi.fn(), undone: true, restoring }}
        activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} />;
    };
    renderStrict(<Box />);
    fireEvent.change(document.querySelector('[data-ask-composer="true"]')!, { target: { value: 'More contrast' } });
    enter();
    now += 250;
    act(() => { setRestoring(true); });
    now += 6_000;
    act(() => { setShown(reconciledGap); });
    expect(sent).not.toHaveBeenCalled();
    now += 3_000;
    act(() => { setRestoring(false); setShown(restoringRun); });
    expect(sent).not.toHaveBeenCalled();
    now += 3_000;
    act(() => { setShown(restored); });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]![0]).toMatchObject({ type: 'steer', text: 'More contrast', context: restored.inputContext });
  });

  it('resets renewal follow state when switching to another photo session', () => {
    const sent = vi.fn();
    let switchToSecond!: () => void;
    const changedA = { ...view, sessionId: 'session-a', sourceStatus: 'changed' as const, execution: 'idle' as const,
      actions: { ...view.actions, submit: { enabled: false as const, reason: 'stale-source' as const },
        steer: { enabled: false as const, reason: 'stale-source' as const } } } as typeof view;
    const staleBContext = { ...view.inputContext!, sessionId: 'session-b', sourceDigest: '1'.repeat(64), workEpoch: 1 };
    const currentB = { ...view, sessionId: 'session-b', sourceStatus: 'current' as const, execution: 'idle' as const,
      inputContext: { ...staleBContext, sourceDigest: '2'.repeat(64), workEpoch: 2 } } as typeof view;
    const Box = () => {
      const [shown, setShown] = useState(changedA);
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      switchToSecond = () => {
        setShown(currentB);
        setDraft({ text: 'Saved words from earlier B view', context: staleBContext });
      };
      return <AskExperience view={shown} draft={draft} onDraftChange={setDraft} onInput={sent} onKeep={vi.fn()} presentation="column"
        activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} messages={[]} />;
    };
    renderStrict(<Box />);
    fireEvent.change(document.querySelector('[data-ask-composer="true"]')!, { target: { value: 'More contrast' } });
    act(() => { switchToSecond(); });
    expect(sent).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_COPY.staleDraft)).toBeTruthy();
    expect((screen.getByTestId('drive-ask-send') as HTMLButtonElement).disabled).toBe(true);
  });
});
