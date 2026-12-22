// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { AskExperience, ASK_STOP_SEAT_GUARD_MS, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import { resetAskAreaState } from './area/askAreaState';
import { ASK_AREA_REMOVE_JOB, getAskAreaMenuHandlers } from './area/askAreaMenu';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';
import { passTime, skippableClock } from '@/test/skippableClock';

// One assembled test per wave-1 mount: the panel is one thing (step stack, one live turn, the job list over a quiet box).

afterEach(() => { cleanup(); resetAskAreaState(); });

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1({ brief: null }), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...overrides };
}
const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => {}); };
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[data-ask-job-row]')];
const asked = [{ id: 'turn-1', role: 'user' as const, text: 'make it warmer', replyDrafted: true }];

describe('job list', () => {
  it('sits directly above the box on a fresh photo, and the starting-points grid is gone', () => {
    render(<AskExperience {...props()} />);
    const list = document.querySelector('[data-ask-job-list]');
    expect(list).not.toBeNull();
    expect(rows().length).toBeGreaterThan(0);
    // Directly above the composer: the list's seat is followed by the box's form with nothing but the receipt slot between.
    const seat = list!.closest('[data-ask-job-list-seat]')!;
    expect(seat.compareDocumentPosition(document.querySelector('form')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[data-ask-starter-tiles], [data-ask-starters-more], [data-ask-starter-tile]')).toBeNull();
    expect(document.querySelector('.max-h-\\[40vh\\]')).toBeNull();
  });

  it('is closed after a request and opens on typing, filtered by the words', () => {
    const mounted = render(<AskExperience {...props({ messages: asked })} />);
    expect(document.querySelector('[data-ask-job-list]')).toBeNull();
    mounted.rerender(<AskExperience {...props({ messages: asked, draft: { text: 'warm', context: null } })} />);
    const names = rows().map(row => row.textContent ?? '');
    expect(names.length).toBeGreaterThan(0);
    expect(names.every(name => /warm/i.test(name))).toBe(true);
    cleanup();
    render(<AskExperience {...props()} />);
    expect(rows().length).toBeGreaterThan(names.length);
  });

  it('opens from the Ideas button and Down Arrow in the empty box, and Esc closes it', () => {
    render(<AskExperience {...props({ messages: asked })} />);
    fireEvent.click(document.querySelector('[data-ask-composer-ideas]')!);
    expect(rows().length).toBeGreaterThan(0);
    fireEvent.keyDown(rows()[0]!, { key: 'Escape' });
    expect(document.querySelector('[data-ask-job-list]')).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('opens every row from Ideas over words no job matches, keeps the words, and filters again once they change', () => {
    const onDraftChange = vi.fn();
    const typed = (text: string) => <AskExperience {...props({ onDraftChange, draft: { text, context: null } })} />;
    const view = render(typed('Preserve the original texture'));
    expect(rows()).toHaveLength(0);
    const ideas = document.querySelector('[data-ask-composer-ideas]')!;
    fireEvent.click(ideas);
    expect(rows().length).toBeGreaterThan(1);
    expect(ideas.getAttribute('aria-expanded')).toBe('true');
    expect(onDraftChange).not.toHaveBeenCalled();
    fireEvent.click(ideas);
    expect(rows()).toHaveLength(0);
    fireEvent.click(ideas);
    view.rerender(typed('Preserve the original textures'));
    expect(rows()).toHaveLength(0);
  });

  it('leaves Context and Requests their room until Ideas is pressed', () => {
    for (const activeBody of ['context', 'activity'] as const) {
      render(<AskExperience {...props({ activeBody, slots: { context: <p>Room to read</p>, activity: <p>Room to read</p> } })} />);
      expect(rows()).toHaveLength(0);
      fireEvent.click(document.querySelector('[data-ask-composer-ideas]')!);
      expect(rows().length).toBeGreaterThan(0);
      cleanup();
    }
  });

  it('gives the box focus on the way back when the view switcher cannot take it', () => {
    const view = render(<AskExperience {...props({ activeBody: 'context' })} />);
    const original = HTMLElement.prototype.focus;
    // A closed More Options refuses focus, as the browser does.
    const focus = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
      if (!this.closest('details:not([open])')) original.call(this, options);
    });
    view.rerender(<AskExperience {...props({ activeBody: 'conversation' })} />);
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    focus.mockRestore();
  });

  it('stays shut for words no job matches, so Esc still clears the box at once', () => {
    const onDraftChange = vi.fn();
    render(<AskExperience {...props({ onDraftChange, draft: { text: 'Preserve the original shadows and texture.', context: null } })} />);
    expect(document.querySelector('[data-ask-job-list]')).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onDraftChange).toHaveBeenCalledWith({ text: '', context: null });
  });
});

it('shows the waiting row for a needs-area reply, with no chips under it', () => {
  const base = creativeAssignmentViewFixtureV1();
  const words = 'make the background white';
  const view: CreativeAssignmentViewV1 = { ...base, brief: { ...base.brief!, clauses: [{ ...base.brief!.clauses[0]!, wording: words, support: 'needs-target' }] },
    currentDraft: null, refusal: null, execution: 'idle', reply: { kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea } };
  render(<AskExperience {...props({ view, messages: [{ id: 'one', role: 'user', text: words }] })} />);
  expect(document.querySelector('[data-ask-waiting]')).not.toBeNull();
  expect(document.querySelector('[data-ask-next-words], [data-ask-follow-up]')).toBeNull();
});

it('shows an unkept draft with no new-edit chips in the thread', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  render(<AskExperience {...props({ view: { ...checked, reply: { kind: 'draft', text: 'Warmer', parts: [] } },
    messages: [{ ...asked[0]!, unkept: true }] })} />);
  await settle();
  expect(document.querySelector('[data-ask-follow-ups], [data-ask-follow-up]')).toBeNull();
  expect(document.querySelector('[data-ask-next-words]')).toBeNull();
});

it('follows a Keep with exactly one Next row, which carries the set action and Export', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const onApplyToOtherPhotos = vi.fn();
  render(<AskExperience {...props({ view: { ...checked, publication: 'committed' }, messages: [{ ...asked[0]!, unkept: false }], onApplyToOtherPhotos })} />);
  await settle();
  const next = document.querySelectorAll('[data-ask-next-words]');
  expect(next).toHaveLength(1);
  expect(next[0]!.getAttribute('data-ask-next-words')).toBe('kept');
  expect(next[0]!.querySelector('[data-ask-next-action="same-on-other-photos"]')).not.toBeNull();
  // The set action and Export are said once, in that row; the kept line carries neither.
  expect(document.querySelectorAll('[data-ask-apply-to-others]')).toHaveLength(1);
  expect(document.querySelectorAll('[data-ask-export], [data-ask-export-png]').length).toBeLessThanOrEqual(1);
  expect(document.querySelector('[data-ask-export]:not([data-ask-next-words] *)')).toBeNull();
});

it('draws the save line under the kept reply and above the Next row, once', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  render(<AskExperience {...props({ view: { ...checked, publication: 'committed' }, messages: [{ ...asked[0]!, unkept: false }],
    onApplyToOtherPhotos: vi.fn(), slots: { conversationNote: <p data-testid="save-line">Not saved yet.</p> } })} />);
  await settle();
  const notes = screen.getAllByTestId('save-line');
  expect(notes).toHaveLength(1);
  const next = document.querySelector('[data-ask-next-words="kept"]')!;
  expect(notes[0]!.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

describe('Stop', () => {
  const optionStops = () => [...document.querySelectorAll('[data-ask-options-popover] button')].filter(button => button.textContent === ASK_COPY.stop);
  it('is not in More Options while idle, nor for words waiting to run: the send button is that Stop', async () => {
    const mounted = render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1(), messages: asked })} />);
    expect(optionStops()).toHaveLength(0);
    expect(document.querySelector('[data-testid="drive-ask-stop"]')).toBeNull();
    const base = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    mounted.rerender(<AskExperience {...props({ onInput, messages: asked, view: { ...base, actions: { ...base.actions, stop: { ...base.actions.stop, enabled: true } },
      successor: { text: 'New request', context: base.inputContext!, status: 'queued' } } })} />);
    expect(optionStops()).toHaveLength(0);
    await passSwapHold();
    fireEvent.click(document.querySelector('[data-testid="drive-ask-stop"]')!);
    expect(onInput).toHaveBeenCalledWith({ type: 'stop' });
  });

  it('waits a moment after a send before the seat turns into Stop, so a double-click on Send never stops it', async () => {
    skippableClock();
    const onInput = vi.fn(), onStop = vi.fn();
    const base = creativeAssignmentViewFixtureV1({ brief: null });
    const turn = { engineTurn: { live: <p>Drafting</p>, onStop } } as Partial<AskExperienceProps>;
    const mounted = render(<AskExperience {...props({ view: base, onInput, draft: { text: 'make it cooler', context: base.inputContext } })} />);
    fireEvent.click(document.querySelector('form button[type="submit"]')!);
    await settle();
    expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ text: 'make it cooler' }));
    mounted.rerender(<AskExperience {...props({ view: base, onInput, messages: asked, ...turn })} />);
    expect(document.querySelector('[data-testid="drive-ask-stop"]')).toBeNull();
    await act(async () => { await passTime(ASK_STOP_SEAT_GUARD_MS + 50); });
    await passSwapHold();
    fireEvent.click(document.querySelector('[data-testid="drive-ask-stop"]')!);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('takes the send button’s seat while an engine turn runs, and nowhere else', () => {
    const onStop = vi.fn();
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1(), messages: asked,
      engineTurn: { live: <p data-test-live="true">Drafting</p>, onStop } } as Partial<AskExperienceProps>)} />);
    expect(document.querySelector('[data-ask-now-reply] [data-test-live]')).not.toBeNull();
    fireEvent.click(document.querySelector('[data-testid="drive-ask-stop"]')!);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button').filter(button => button.textContent === ASK_COPY.stop)).toHaveLength(0);
  });
});

it('draws nothing in Ask with a line-clamp class', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const states: Partial<AskExperienceProps>[] = [{}, { messages: asked, draft: { text: 'warm', context: null } },
    { view: { ...checked, reply: { kind: 'draft', text: 'Warmer', parts: [] } }, messages: [{ ...asked[0]!, unkept: true }] },
    { view: { ...checked, publication: 'committed' }, messages: [{ ...asked[0]!, unkept: false }] }];
  for (const state of states) {
    render(<AskExperience {...props(state)} />);
    await settle();
    expect([...document.querySelectorAll('[class]')].filter(element => element.getAttribute('class')!.includes('line-clamp'))).toEqual([]);
    cleanup();
  }
});

it('wires the mark’s menu: a job sends its words, More opens the job list, and leaving Ask unwires it', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const onInput = vi.fn();
  const mounted = render(<AskExperience {...props({ view: { ...checked, currentDraft: null, publication: 'committed' }, messages: asked, onInput })} />);
  const handlers = getAskAreaMenuHandlers()!;
  act(() => handlers.onJob!(ASK_AREA_REMOVE_JOB));
  expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: ASK_AREA_REMOVE_JOB.words }));
  expect(document.querySelector('[data-ask-job-list]')).toBeNull();
  act(() => handlers.onMore!());
  expect(document.querySelector('[data-ask-job-list]')).not.toBeNull();
  mounted.unmount();
  expect(getAskAreaMenuHandlers()).toBeNull();
});

it('drafts a mark’s Remove at once on a photo Ask has not opened yet, as the job list does', () => {
  const view = creativeAssignmentViewFixtureV1({ source: null, sourceStatus: 'unavailable', inputContext: null, brief: null });
  const unbound = { ...view, actions: { ...view.actions, submit: { enabled: false, reason: 'needs-source' as const }, steer: { enabled: false, reason: 'needs-source' as const } } };
  const onInput = vi.fn(), onDraftChange = vi.fn();
  render(<AskExperience {...props({ view: unbound, canAdmitCurrentPhoto: true, onInput, onDraftChange })} />);
  act(() => getAskAreaMenuHandlers()!.onJob!(ASK_AREA_REMOVE_JOB));
  expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'submit', text: ASK_AREA_REMOVE_JOB.words, context: null });
  expect(onDraftChange).not.toHaveBeenCalledWith(expect.objectContaining({ text: ASK_AREA_REMOVE_JOB.words }));
});

it('a mark’s job sent past filter words in the box clears them, so the next Enter does not steer with them', () => {
  const view = creativeAssignmentViewFixtureV1({ source: null, sourceStatus: 'unavailable', inputContext: null, brief: null });
  const unbound = { ...view, actions: { ...view.actions, submit: { enabled: false, reason: 'needs-source' as const }, steer: { enabled: false, reason: 'needs-source' as const } } };
  const onInput = vi.fn(), onDraftChange = vi.fn();
  render(<AskExperience {...props({ view: unbound, canAdmitCurrentPhoto: true, onInput, onDraftChange, draft: { text: 'bri', context: null } })} />);
  act(() => getAskAreaMenuHandlers()!.onJob!(ASK_AREA_REMOVE_JOB));
  expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'submit', text: ASK_AREA_REMOVE_JOB.words, context: null });
  expect(onDraftChange).toHaveBeenCalledWith({ text: '', context: null });
});

it('tells the mark’s menu Remove may be paid only while the paid image route is open', () => {
  const mounted = render(<AskExperience {...props()} />);
  expect(getAskAreaMenuHandlers()!.removePaid).toBe(false);
  mounted.rerender(<AskExperience {...props({ imageRouteAvailable: true })} />);
  expect(getAskAreaMenuHandlers()!.removePaid).toBe(true);
});

it('moves the mark’s More to the job list, even when the list is already open', () => {
  render(<AskExperience {...props()} />);
  expect(rows().length).toBeGreaterThan(0);
  act(() => getAskAreaMenuHandlers()!.onMore!());
  expect(document.activeElement).toBe(rows()[0]);
});

it('drafts a job tapped from the filtered list, as at rest, even while a kept draft would take typed words as a change', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const view = { ...checked, currentDraft: null, publication: 'committed' as const };
  expect(view.actions.steer.enabled).toBe(true);
  const onInput = vi.fn(), onDraftChange = vi.fn();
  render(<AskExperience {...props({ view, messages: asked, onInput, onDraftChange, draft: { text: 'whi', context: view.inputContext } })} />);
  const row = rows().find(candidate => candidate.dataset.askJobRow !== undefined && /white/i.test(candidate.textContent ?? ''))!;
  fireEvent.click(row);
  expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit' }));
});

it('keeps a quiet Bring back on the discarded turn, and calls the host’s restore', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const onBringBack = vi.fn();
  const view = { ...checked, currentDraft: null, presentation: 'live-document' as const };
  const mounted = render(<AskExperience {...props({ view, messages: [{ ...asked[0]!, discarded: true }], discardedDraft: { onBringBack } } as Partial<AskExperienceProps>)} />);
  const bringBack = screen.getByRole('button', { name: ASK_KEPT_PILL_COPY.bringBack });
  // One line: the discarded mark, "Discarded", and Bring Back at its right edge; never a second row under it.
  const fateRow = document.querySelector('[data-ask-turn-fate="discarded"]')!;
  expect(fateRow.contains(bringBack)).toBe(true);
  expect(fateRow.lastElementChild!.contains(bringBack)).toBe(true);
  expect(screen.getAllByText('Discarded')).toHaveLength(1);
  bringBack.focus();
  fireEvent.click(bringBack);
  expect(onBringBack).toHaveBeenCalledTimes(1);
  // The button goes with the discarded turn: focus moves on to the box, not to the page.
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  mounted.rerender(<AskExperience {...props({ view, messages: [{ ...asked[0]!, discarded: true }] })} />);
  expect(screen.queryByRole('button', { name: ASK_KEPT_PILL_COPY.bringBack })).toBeNull();
});
