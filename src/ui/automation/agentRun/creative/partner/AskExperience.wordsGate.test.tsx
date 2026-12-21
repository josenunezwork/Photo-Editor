// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import { ASK_LIVE_LINE_COPY } from './askLiveLineCopy';
import { ASK_CROP_DRAFT_COPY } from './askCropDraftCopy';
import { resetAskAreaState } from './area/askAreaState';
import type { AskBeforeImage, AskMessage, AskPhotoPorts } from './askPresentationTypes';

/*
 * Words sent from a chip (a follow-up, the square choice, an answer, Try Again) go through the same safety gate as the
 * box: while the photo changed under Ask, is unavailable, or a Keep's outcome is uncertain, nothing is sent and the chip
 * says why through the line that already explains it. Escape stops a running request before it leaves the box.
 */

let workspace: HTMLDivElement;
const initialEditor = useEditorStore.getState();
const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'warmer', requestOrdinal: 1 }];

function beforeImage(): AskBeforeImage {
  return { image: { close: vi.fn() } as unknown as ImageBitmap, width: 9, height: 5, placement: { left: 10, top: 20, width: 90, height: 50 }, isCurrent: () => true };
}
function ports(overrides: Partial<AskPhotoPorts> = {}): AskPhotoPorts {
  return { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => beforeImage()), ...overrides };
}
function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, ...overrides };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; workspace.tabIndex = -1; document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => { cleanup(); workspace.remove(); resetAskAreaState(); vi.restoreAllMocks(); act(() => useEditorStore.setState(initialEditor)); });

const sends = (onInput: ReturnType<typeof vi.fn>) => onInput.mock.calls.filter(([input]) => input.type === 'submit' || input.type === 'steer');
const composer = () => document.querySelector<HTMLTextAreaElement>('[data-ask-composer="true"]')!;
const unsafeStates: readonly [string, Partial<CreativeAssignmentViewV1>][] = [
  ['the photo changed', { sourceStatus: 'changed' }],
  ['the photo is unavailable', { sourceStatus: 'unavailable' }],
  ['a Keep is uncertain', { publication: 'uncertain' }],
];
/** A dimmed chip must point at an element that exists and says something. */
function expectDescribed(chip: HTMLElement) {
  const describedBy = chip.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  const reason = document.getElementById(describedBy!);
  expect(reason?.textContent?.trim()).toBeTruthy();
}

describe('chips that send words share the box safety gate', () => {
  it.each(unsafeStates)('follow-up chips and the square choice send nothing while %s', async (_label, patch) => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    render(<AskExperience {...props({ ...checked, ...patch }, { onInput, photo: ports({ peekSquareCropChoice: () => 'fit-whole-product' }) })} />);
    for (const chip of document.querySelectorAll<HTMLButtonElement>('[data-ask-follow-up]')) {
      fireEvent.click(chip);
      expect(chip.disabled).toBe(true);
      expectDescribed(chip);
    }
    const square = screen.queryByRole('button', { name: ASK_CROP_DRAFT_COPY['fit-whole-product'] });
    if (square) fireEvent.click(square);
    expect(sends(onInput)).toHaveLength(0);
  });

  it('the square choice still sends while the photo is current (the follow-up chips moved to the refine row)', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    render(<AskExperience {...props(checked, { onInput, photo: ports({ peekSquareCropChoice: () => 'fit-whole-product' }) })} />);
    expect(document.querySelector('[data-ask-follow-up]')).toBeNull();
    // The square choice is a lazy surface: wait for it, as the person does, rather than for an earlier test to load it.
    fireEvent.click(await screen.findByRole('button', { name: ASK_CROP_DRAFT_COPY['fit-whole-product'] }));
    expect(sends(onInput)).toHaveLength(1);
  });

  const question = (patch: Partial<CreativeAssignmentViewV1> = {}) => ({ ...creativeAssignmentViewFixtureV1(patch), refusal: 'needs-clarification' as const,
    reply: { kind: 'hint' as const, reason: 'unclear' as const, text: 'Unclear' } });
  // An uncertain Keep takes the question's place (recovery), so there may be no answers to dim at all.
  const answerChips = () => { const actions = document.querySelector<HTMLElement>('[data-ask-clarification-actions="true"]'); return !actions ? [] : within(actions).getAllByRole('button')
    .filter(button => button.textContent !== ASK_COPY.writeReply && button.textContent !== ASK_COPY.setRequestAside && button.textContent !== ASK_COPY.discardQuestionedDraft) as HTMLButtonElement[]; };
  const questionMessages: readonly AskMessage[] = [{ id: 'q', role: 'user', text: 'Make it warmer and cooler', requestOrdinal: 1 }];

  it.each(unsafeStates)('answer chips send nothing while %s, and say why', (_label, patch) => {
    const onInput = vi.fn();
    render(<AskExperience {...props(question(patch), { onInput, messages: questionMessages })} />);
    const chips = answerChips();
    if (patch.sourceStatus) expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      expect(chip.disabled).toBe(true);
      expectDescribed(chip);
      fireEvent.click(chip);
    }
    expect(sends(onInput)).toHaveLength(0);
  });

  it('answer chips still send while the photo is current', () => {
    const onInput = vi.fn();
    render(<AskExperience {...props(question(), { onInput, messages: questionMessages })} />);
    const chip = answerChips()[0]!;
    expect(chip.disabled).toBe(false);
    expect(chip.hasAttribute('aria-describedby')).toBe(false);
    fireEvent.click(chip);
    expect(sends(onInput)).toHaveLength(1);
  });

  const failed = (patch: Partial<CreativeAssignmentViewV1>) => creativeAssignmentViewFixtureV1({ execution: 'idle', refusal: 'provider-unavailable', announcement: null, ...patch });
  const tryAgain = () => within(document.querySelector('[data-ask-outcome="true"]') as HTMLElement).getByRole('button', { name: ASK_COPY.tryAgain });

  it.each(unsafeStates)('Try Again sends nothing while %s, and says why', (_label, patch) => {
    const onInput = vi.fn();
    render(<AskExperience {...props(failed(patch), { onInput })} />);
    const chip = tryAgain();
    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expectDescribed(chip);
    fireEvent.click(chip);
    expect(sends(onInput)).toHaveLength(0);
  });

  it('Try Again still sends while the photo is current', () => {
    const onInput = vi.fn();
    render(<AskExperience {...props(failed({}), { onInput })} />);
    const chip = tryAgain();
    expect(chip.hasAttribute('aria-disabled')).toBe(false);
    expect(chip.hasAttribute('aria-describedby')).toBe(false);
    fireEvent.click(chip);
    expect(sends(onInput)).toHaveLength(1);
  });
});

describe('Escape stops a running request first', () => {
  const working = () => creativeAssignmentViewFixtureV1({ execution: 'rendering' });
  const stops = (onInput: ReturnType<typeof vi.fn>) => onInput.mock.calls.filter(([input]) => input.type === 'stop');

  it('Escape in the empty box stops the run once and keeps focus in the box', () => {
    const onInput = vi.fn();
    render(<AskExperience {...props(working(), { onInput })} />);
    composer().focus();
    expect(fireEvent.keyDown(composer(), { key: 'Escape' })).toBe(false);
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'stop' });
    expect(document.activeElement).toBe(composer());
  });

  it('a held Escape does not stop twice', () => {
    const onInput = vi.fn();
    render(<AskExperience {...props(working(), { onInput })} />);
    composer().focus();
    fireEvent.keyDown(composer(), { key: 'Escape' });
    fireEvent.keyDown(composer(), { key: 'Escape', repeat: true });
    fireEvent.keyDown(composer(), { key: 'Escape', repeat: true });
    expect(stops(onInput)).toHaveLength(1);
    expect(document.activeElement).toBe(composer());
  });

  it('Escape with words in the box clears them, stays in the field and does not stop', () => {
    const onInput = vi.fn();
    const onDraftChange = vi.fn();
    render(<AskExperience {...props(working(), { onInput, onDraftChange, draft: { text: 'cooler', context: null } })} />);
    composer().focus();
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(stops(onInput)).toHaveLength(0);
    expect(onDraftChange).toHaveBeenCalledExactlyOnceWith({ text: '', context: null });
    expect(document.activeElement).toBe(composer());
  });

  it('Escape on a control while running stops; with nothing running it leaves as before', () => {
    const onInput = vi.fn();
    const mounted = render(<AskExperience {...props(working(), { onInput })} />);
    const stop = screen.getAllByRole('button', { name: ASK_LIVE_LINE_COPY.stopThisRequest });
    for (const button of stop) expect(button.getAttribute('aria-keyshortcuts')).toBe('Escape');
    stop[0]!.focus();
    fireEvent.keyDown(stop[0]!, { key: 'Escape' });
    expect(stops(onInput)).toHaveLength(1);
    // The Stop is the send button's seat; with nothing running, the same Esc from the empty box leaves it.
    mounted.unmount();
    render(<AskExperience {...props(creativeAssignmentViewFixtureV1(), { onInput })} />);
    composer().focus();
    expect(document.querySelector('[data-ask-job-list]')).toBeNull();
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(stops(onInput)).toHaveLength(1);
    expect(document.activeElement).toBe(workspace);
  });

  it('Escape with a draft on the photo still discards it, not stops', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    render(<AskExperience {...props({ ...checked, execution: 'evaluating' }, { onInput, photo: ports() })} />);
    const bar = workspace.querySelector<HTMLElement>('[data-ask-draft-bar="true"]')!;
    expect(bar).not.toBeNull();
    bar.focus();
    fireEvent.keyDown(bar, { key: 'Escape' });
    expect(stops(onInput)).toHaveLength(0);
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'dismiss-preview' });
  });
});
