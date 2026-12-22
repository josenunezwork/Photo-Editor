// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { allowAskAreaFinder, askForAskAreaFinder, declineAskAreaFinder, readAskAreaFinderQuestion, resetAskAreaFinderQuestionForTests } from './area/askAreaFinderQuestion';
import { resetAskAreaState } from './area/askAreaState';
import { renderStrict } from './testing/renderStrict';

/*
 * While a clicked object waits on the object finder's download question, the request would go without it. The first
 * Send says so beside the question and sends nothing; the next deliberate one sends the very request it always sent.
 */

const HELD = 'Your mark is not included until you answer this question; press Send again to send without it.';
const QUESTION = 'To outline the object you mark, Ask needs a one-time 97 MB download. It runs on this device.';
const initialEditor = useEditorStore.getState();
const view = creativeAssignmentViewFixtureV1({});
let workspace: HTMLDivElement;
let now = 1_000_000;

beforeEach(() => {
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
  const onInput = vi.fn();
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
