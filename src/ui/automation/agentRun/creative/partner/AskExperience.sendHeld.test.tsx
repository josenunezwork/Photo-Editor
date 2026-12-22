// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { allowAskAreaFinder, askForAskAreaFinder, declineAskAreaFinder, noteAskAreaClickPick, readAskAreaFinderQuestion, resetAskAreaFinderQuestionForTests } from './area/askAreaFinderQuestion';
import { clearAskMarkedArea, resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from './area/askAreaState';
import { renderStrict } from './testing/renderStrict';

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
