// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskDraftBar, askKeepHistoryName, type AskDraftBarProps } from './AskPhotoDraft';
import { AskExperience } from './AskExperience';
import { ASK_RESULT_BAR_COPY } from './askResultBarCopy';
import { ASK_COPY } from './askCopy';
import { beginAskAreaPendingRequest, cancelAskAreaPendingRequest, getAskAreaRawState, resetAskAreaState } from './area/askAreaState';
import type { AskBeforeImage, AskExperienceProps, AskMessage, AskPhotoPorts } from './askPresentationTypes';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';
import { passTime, skippableClock } from '@/test/skippableClock';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

let workspace: HTMLDivElement;
const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: '  Make it warmer  ', requestOrdinal: 1 }];

function beforeImage(current = true): AskBeforeImage {
  return { image: { close: vi.fn() } as unknown as ImageBitmap, width: 9, height: 5, placement: { left: 10, top: 20, width: 90, height: 50 }, isCurrent: () => current };
}

function ports(overrides: Partial<AskPhotoPorts> = {}): AskPhotoPorts {
  return { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => beforeImage()), ...overrides };
}

function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, photo: ports(), ...overrides };
}

const bar = () => workspace.querySelector<HTMLElement>('[data-ask-draft-bar="true"]');
const barKeep = () => within(bar()!).getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement;
/** The bar's controls are `aria-disabled` when busy or refused, never natively disabled, so focus stays on them. */
const off = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true';
const panelKeep = () => document.querySelector<HTMLButtonElement>('[data-ask-keep="panel"]')!;

beforeEach(() => {
  // jsdom has no 2D canvas; AskBeforeLayer reads a null context and draws nothing, which is what these tests assume.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => { cleanup(); resetAskAreaState(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState({ document: null })); });

describe('MAGIC1 A1 item 2: the photo marks the draft', () => {
  it('names the draft over the photo with the person’s words and offers the panel’s own Keep', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const singleOp: CreativeAssignmentViewV1 = {
      ...checked,
      currentDraft: {
        ...checked.currentDraft!,
        graph: { ...checked.currentDraft!.graph, operations: checked.currentDraft!.graph.operations.slice(0, 1) },
      },
    };
    const onKeep = vi.fn();
    render(<AskExperience {...props(singleOp, { onKeep })} />);
    expect(bar()).not.toBeNull();
    expect(within(bar()!).getByTitle('Make it warmer')).not.toBeNull();
    // An amount only when the result can be scaled: this draft has none, so there is no seat and no gap for one.
    expect(bar()!.querySelector('[data-ask-strength-seat="true"]')).toBeNull();
    expect([...bar()!.querySelectorAll('[data-ask-result-part]')].map(part => part.getAttribute('data-ask-result-part'))).toEqual(['name', 'before', 'discard', 'keep']);
    expect(off(barKeep())).toBe(false);
    expect(panelKeep().disabled).toBe(false);
    fireEvent.click(barKeep());
    expect(onKeep).toHaveBeenCalledExactlyOnceWith(checked.publicationReview);
    // One gesture: the panel's Keep is the same pending action, not a second one.
    fireEvent.click(panelKeep());
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('reads the before picture once the person starts asking, so the first draft of a session has one to wipe from', async () => {
    skippableClock();
    const photo = ports();
    const live = creativeAssignmentViewFixtureV1();
    const rendered = render(<AskExperience {...props(live, { photo })} />);
    // A session that never asks never renders the photo for a picture.
    await act(async () => { await passTime(300); });
    expect(photo.captureBefore).not.toHaveBeenCalled();
    rendered.rerender(<AskExperience {...props(live, { photo, draft: { text: 'warmer', context: null } })} />);
    await waitFor(() => expect(photo.captureBefore).toHaveBeenCalled());
  });

  it('keeps Keep disabled in a quiet checking state, in the same place, until the check finishes', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const checking: CreativeAssignmentViewV1 = { ...checked, execution: 'evaluating', publicationReview: null,
      actions: { ...checked.actions, keep: { enabled: false, reason: 'proof-unavailable' } } };
    const rendered = render(<AskExperience {...props(checking)} />);
    expect(off(barKeep())).toBe(true);
    expect(panelKeep().disabled).toBe(true);
    expect(barKeep().dataset.askKeepChecking).toBe('true');
    expect(within(bar()!).getByText(ASK_COPY.checking)).not.toBeNull();
    const label = barKeep().textContent;
    rendered.rerender(<AskExperience {...props(checked)} />);
    expect(off(barKeep())).toBe(false);
    expect(barKeep().textContent).toBe(label);
  });

  it('shows Before on a click until the next click, and Keep is off while it is shown (CP1 §11)', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn();
    render(<AskExperience {...props(checked, { onKeep })} />);
    const hold = within(bar()!).getByRole('button', { name: ASK_COPY.before }) as HTMLButtonElement;
    await waitFor(() => expect(off(hold)).toBe(false));
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1 });
    // A click stays: the photo is shown without the draft, and the bar says so.
    expect(hold.getAttribute('aria-pressed')).toBe('true');
    expect(within(bar()!).getByText(ASK_RESULT_BAR_COPY.showingBefore)).not.toBeNull();
    await waitFor(() => expect(workspace.querySelector('[data-ask-before-layer="hold"]')).not.toBeNull());
    expect(workspace.querySelector('[data-ask-before-layer="hold"] [data-before-pill="before"]')!.textContent).toBe('Before');
    expect(off(barKeep())).toBe(true);
    expect(panelKeep().disabled).toBe(true);
    fireEvent.click(barKeep()); fireEvent.click(panelKeep());
    expect(onKeep).not.toHaveBeenCalled();
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1 });
    expect(hold.getAttribute('aria-pressed')).toBe('false');
    expect(workspace.querySelector('[data-ask-before-layer]')).toBeNull();
    expect(off(barKeep())).toBe(false);
    // The keyboard does the same, and leaving the control mid-press puts the draft back.
    fireEvent.keyDown(hold, { key: ' ' });
    expect(off(barKeep())).toBe(true);
    fireEvent.blur(hold);
    expect(off(barKeep())).toBe(false);
  });

  it('shows the original photo for a subject correction and restores the draft when marking is cancelled', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const photo = ports();
    const onKeep = vi.fn();
    const initial = props(checked, { photo, onKeep });
    const rendered = render(<AskExperience {...initial} />);
    await waitFor(() => expect(photo.captureBefore).toHaveBeenCalled());
    const words = 'No, keep the bag, not the woman';
    const correction: CreativeAssignmentViewV1 = {
      ...checked, refusal: 'needs-target',
      reply: { kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmNamedSubject('the bag') },
    };
    rendered.rerender(<AskExperience {...initial} view={correction} messages={[...messages, { id: 'm2', role: 'user', text: words }]} />);
    // A request that came back with a draft never arms a pick on its own (a click on the photo corrects it); the
    // person arms the mark, and while it waits the photo shows without the draft.
    expect(getAskAreaRawState().toolMode).toBe('idle');
    act(() => beginAskAreaPendingRequest({ key: 'correction', text: words, prompt: correction.reply!.text, mode: 'point' }));
    expect(getAskAreaRawState().toolMode).toBe('point');
    await waitFor(() => expect(workspace.querySelector('[data-ask-before-layer="marking"]')).not.toBeNull());
    expect(off(barKeep())).toBe(true);
    fireEvent.click(barKeep());
    expect(onKeep).not.toHaveBeenCalled();
    act(() => cancelAskAreaPendingRequest());
    expect(workspace.querySelector('[data-ask-before-layer="marking"]')).toBeNull();
    expect(off(barKeep())).toBe(false);
  });

  it('wipes the before image away when the first draft lands, on the compositor, over a layer that never takes a pointer', async () => {
    const finish: Array<() => void> = [];
    const animate = vi.fn(function animate(this: HTMLElement) {
      const animation = { onfinish: null as null | (() => void), cancel: vi.fn() };
      finish.push(() => animation.onfinish?.());
      return animation;
    });
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    try {
      const checked = await creativeAssignmentCheckedViewFixtureV1();
      const live = creativeAssignmentViewFixtureV1();
      const photo = ports();
      const rendered = render(<AskExperience {...props(live, { photo, draft: { text: 'Make it warmer', context: null } })} />);
      // The picture is in hand before any draft exists.
      await waitFor(() => expect(photo.captureBefore).toHaveBeenCalled());
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      const arrivals = animate.mock.calls.length;
      rendered.rerender(<AskExperience {...props(checked, { photo })} />);
      await waitFor(() => expect(workspace.querySelector('[data-ask-before-layer="wipe"]')).not.toBeNull());
      const layer = workspace.querySelector<HTMLElement>('[data-ask-before-layer="wipe"]')!;
      expect(layer.className).toContain('pointer-events-none');
      expect(layer.querySelector('canvas')!.className).toContain('pointer-events-none');
      // The window slides across the photo while the picture inside slides back by as much: only transforms move.
      const wipe = (animate.mock.calls.slice(arrivals) as unknown as Array<[Keyframe[], KeyframeAnimationOptions]>)
        // Only the wipe's horizontal slides: other arrivals on screen (the next-step chips) rise vertically.
        .filter(([frames]) => String(frames[0]!.transform ?? '').startsWith('translateX'));
      expect(wipe[0]).toEqual([[{ transform: 'translateX(0px)' }, { transform: 'translateX(90px)' }], expect.objectContaining({ duration: 400 })]);
      expect(wipe[1]).toEqual([[{ transform: 'translateX(0px)' }, { transform: 'translateX(-90px)' }], expect.objectContaining({ duration: 400 })]);
      expect(layer.querySelector('[data-ask-before-seam="true"]')).not.toBeNull();
      // The window's wipe ends the moment.
      act(() => finish[animate.mock.calls.findIndex(call => (call as unknown as [Keyframe[]])[0][1]?.transform === 'translateX(90px)')]!());
      expect(workspace.querySelector('[data-ask-before-layer]')).toBeNull();
      // A follow-up that changes the draft on the photo is not an arrival: the bar's value marks it instead.
      const next = { ...checked, currentDraft: { ...checked.currentDraft!, graphDigest: 'next' },
        displayedFrame: { ...checked.displayedFrame!, graphDigest: 'next' } };
      rendered.rerender(<AskExperience {...props(next, { photo })} />);
      expect(workspace.querySelector('[data-ask-before-layer="wipe"]')).toBeNull();
    } finally { delete (HTMLElement.prototype as { animate?: unknown }).animate; }
  });

  it('Discard plays the wipe backwards over the draft, then discards once the photo is covered', async () => {
    const finish: Array<() => void> = [];
    const animate = vi.fn(() => {
      const animation = { onfinish: null as null | (() => void), cancel: vi.fn() };
      finish.push(() => animation.onfinish?.());
      return animation;
    });
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    try {
      const checked = await creativeAssignmentCheckedViewFixtureV1();
      const onInput = vi.fn();
      const photo = ports();
      render(<AskExperience {...props(checked, { onInput, photo })} />);
      await waitFor(() => expect(off(within(bar()!).getByRole('button', { name: ASK_COPY.before }))).toBe(false));
      fireEvent.click(within(bar()!).getByRole('button', { name: ASK_COPY.discard }));
      expect(onInput).not.toHaveBeenCalled();
      expect(workspace.querySelector('[data-ask-before-layer="unwipe"]')).not.toBeNull();
      const back = animate.mock.calls.findIndex(call => (call as unknown as [Keyframe[]])[0][0]?.transform === 'translateX(90px)');
      expect((animate.mock.calls[back] as unknown as [Keyframe[], KeyframeAnimationOptions])[1]).toEqual(expect.objectContaining({ duration: 240 }));
      act(() => finish[back]!());
      expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'dismiss-preview' });
    } finally { delete (HTMLElement.prototype as { animate?: unknown }).animate; }
  });

  it('does not wipe under reduced motion', async () => {
    skippableClock();
    const animate = vi.fn();
    Object.defineProperty(HTMLCanvasElement.prototype, 'animate', { configurable: true, value: animate });
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    try {
      const checked = await creativeAssignmentCheckedViewFixtureV1();
      const rendered = render(<AskExperience {...props(creativeAssignmentViewFixtureV1())} />);
      await act(async () => { await passTime(300); });
      rendered.rerender(<AskExperience {...props(checked)} />);
      expect(workspace.querySelector('[data-ask-before-layer]')).toBeNull();
      expect(animate).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); delete (HTMLCanvasElement.prototype as { animate?: unknown }).animate; }
  });

  it('Discard returns the photo through the same input as Use Current Photo', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    render(<AskExperience {...props(checked, { onInput })} />);
    fireEvent.click(within(bar()!).getByRole('button', { name: ASK_COPY.discard }));
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'dismiss-preview' });
    expect(document.activeElement).toBe(document.querySelector('[data-ask-composer="true"]'));
  });

  it('leaves an unkept draft intact on Escape or an editor-panel handoff', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn(), onShowEditorPanels = vi.fn();
    render(<AskExperience {...props(checked, { onInput, onShowEditorPanels })} />);
    fireEvent.keyDown(document.querySelector('[data-ask-composer="true"]')!, { key: 'Escape' });
    expect(onInput).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.showEditorPanels }));
    expect(onShowEditorPanels).toHaveBeenCalledOnce();
    expect(onInput).not.toHaveBeenCalled();
    expect(off(barKeep())).toBe(false);
  });

  it('Escape closes an open 1:1 loupe and leaves the draft on the photo', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    const image = { beforeUrl: 'data:image/png;base64,AA==', afterUrl: 'data:image/png;base64,BB==', width: 192, height: 192 };
    const captureSpotlight = vi.fn(async () => image);
    render(<AskExperience {...props(checked, { onInput, photo: ports({ captureSpotlight }) })} />);
    const toggle = within(bar()!).getByRole('button', { name: ASK_COPY.seamLoupe });
    const open = async () => {
      fireEvent.click(toggle);
      await waitFor(() => expect(within(bar()!).getByRole('img', { name: ASK_COPY.seamLoupeAfter })).toBeTruthy());
      expect(toggle.getAttribute('aria-pressed')).toBe('true');
    };
    // Focus stays on the 1:1 button after a click, then on whatever Ask control the person reaches next.
    for (const target of [() => toggle, barKeep, () => bar()!]) {
      await open();
      fireEvent.keyDown(target(), { key: 'Escape' });
      expect(toggle.getAttribute('aria-pressed')).toBe('false');
      expect(onInput).not.toHaveBeenCalled();
    }
    // From the Ask box the first Escape closes the loupe and leaves focus in the box; the next leaves the box as before.
    const composer = document.querySelector<HTMLTextAreaElement>('[data-ask-composer="true"]')!;
    await open();
    composer.focus();
    fireEvent.keyDown(composer, { key: 'Escape' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(composer);
    fireEvent.keyDown(composer, { key: 'Escape' });
    expect(document.activeElement).toBe(bar());
    expect(onInput).not.toHaveBeenCalled();
    // A held key ends at the loupe: its repeats never reach Discard.
    await open();
    fireEvent.keyDown(toggle, { key: 'Escape' });
    fireEvent.keyDown(toggle, { key: 'Escape', repeat: true });
    expect(onInput).not.toHaveBeenCalled();
    // With the loupe closed, Escape is Discard again.
    fireEvent.keyDown(bar()!, { key: 'Escape' });
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'dismiss-preview' });
  });

  it('stands only beside the canvas, only with a draft, and never while the engine owns the panel', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const rendered = render(<AskExperience {...props(creativeAssignmentViewFixtureV1())} />);
    expect(bar()).toBeNull();
    for (const override of [{ presentation: 'sheet-review' as const }, { taskWorkspaceActive: true }, { photo: undefined }]) {
      rendered.rerender(<AskExperience {...props(checked, override)} />);
      expect(bar()).toBeNull();
    }
    rendered.rerender(<AskExperience {...props({ ...checked, publication: 'committed', presentation: 'live-document', publicationReview: null })} />);
    expect(bar()).toBeNull();
  });
});

describe('MAGIC1 A1 items 3 and 4: a conversation, and no default Keep', () => {
  it('reads as the person’s words, then Ask’s line; the interpretation lives in Pro’s More Options, with no Put in Box rows', async () => {
    const initialMode = useEditorStore.getState().experienceMode;
    useEditorStore.setState({ experienceMode: 'pro' });
    onTestFinished(() => { useEditorStore.setState({ experienceMode: initialMode }); });
    const checked = { ...await creativeAssignmentCheckedViewFixtureV1(), reply: { kind: 'draft' as const, text: 'Warmer, +48%', parts: [] } };
    render(<AskExperience {...props(checked, { onUseRequestAsDraft: vi.fn(() => ({ code: 'staged' as const })) })} />);
    for (const gone of [ASK_COPY.fullSizeDraft, 'Request 1', 'Review This Draft']) {
      const visible = screen.queryAllByText(gone).filter(element => !element.closest('.sr-only') && !element.classList.contains('sr-only'));
      expect(visible, gone).toEqual([]);
    }
    const words = screen.getByRole('listitem', { name: 'Request 1' });
    const reply = within(document.querySelector('[data-ask-conversation-scroll]')!).getByText('Warmer, +48%.');
    expect(words.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(reply.compareDocumentPosition(screen.getByRole('textbox')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const options = screen.getByText(ASK_COPY.moreOptions).closest('details')!;
    expect(within(options).queryByRole('button', { name: 'Put in Box: Request 1' })).toBeNull();
    expect(within(options).getByText(ASK_COPY.interpretation)).not.toBeNull();
    expect(screen.getAllByText(ASK_COPY.interpretation)).toHaveLength(1);
    // The interpretation list stays folded under the real stylesheet, where `hidden` alone loses to `grid`.
    const disclosure = within(options).getByRole('button', { name: ASK_COPY.interpretation });
    const understood = document.getElementById(disclosure.getAttribute('aria-controls')!)!;
    expect(understood.className.split(/\s+/)).toContain('hidden');
    expect(understood.className.split(/\s+/)).not.toContain('grid');
    fireEvent.click(disclosure);
    expect(understood.hidden).toBe(false);
    expect(understood.className.split(/\s+/)).toContain('grid');
    expect(understood.className.split(/\s+/)).not.toContain('hidden');
    // Each clause shows only what to do next, never the support state paired with an internal assessment.
    expect(understood.textContent).not.toContain(' · ');
    expect(understood.textContent).not.toContain('Edit verified');
    // The request keeps its number as its name for assistive technology and Latest Request.
    expect(screen.getByRole('listitem', { name: 'Request 1' })).not.toBeNull();
  });

  it('Enter in the empty box right after a draft lands does nothing, and Keep is never the default', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn(), onInput = vi.fn();
    render(<AskExperience {...props(checked, { onKeep, onInput })} />);
    const box = screen.getByRole('textbox');
    box.focus();
    for (const init of [{ key: 'Enter' }, { key: 'Enter', metaKey: true }, { key: 'Enter', ctrlKey: true }]) fireEvent.keyDown(box, init);
    fireEvent.submit(box.closest('form')!);
    expect(onKeep).not.toHaveBeenCalled();
    expect(onInput).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box);
    for (const keep of [barKeep(), panelKeep()]) { expect(keep.type).toBe('button'); expect(keep.closest('form')).toBeNull(); }
  });

  it('names a draft restored after undoing Keep by the edit on the photo while the conversation states that Keep was undone', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const restoredView: CreativeAssignmentViewV1 = {
      ...checked,
      reply: { kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] },
    };
    const history: readonly AskMessage[] = [
      { id: 'm1', role: 'user', text: 'Make it warmer', reply: 'Warmer, +48%.', replyDrafted: true, requestOrdinal: 1 },
      { id: 'm2', role: 'user', text: 'undo that', requestOrdinal: 2 },
    ];
    const mounted = render(<AskExperience {...props(restoredView, { messages: history })} />);
    // Named by the edits the revived draft holds (the fixture graph's parts), not by an earlier reply.
    expect(within(bar()!).getByTitle('Brighter · Warmer +18% · Cooler −12%')).not.toBeNull();
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone);
    mounted.rerender(<AskExperience {...props({ ...restoredView, currentDraft: null, publication: 'committed', publicationReview: null, displayedFrame: null, presentation: 'live-document' }, { messages: history })} />);
    expect(document.querySelector('[data-ask-kept-summary="true"]')?.textContent).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone);
  });

  it('names a revived draft by its edits, not by the reply to an “Undo that” that drafted the photo back', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const restoredView: CreativeAssignmentViewV1 = {
      ...checked,
      reply: { kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] },
    };
    // Keep “brighter”, draft “warmer”, press “Undo that” (which drafts the photo back), then type “undo”.
    const history: readonly AskMessage[] = [
      { id: 'm1', role: 'user', text: 'Make it brighter', reply: 'Brighter, +0.35 EV.', replyDrafted: true, requestOrdinal: 1 },
      { id: 'm2', role: 'user', text: 'Make it warmer', reply: 'Warmer, +48%.', replyDrafted: true, requestOrdinal: 2 },
      // After a Keep, “Undo that” answers “Back to what you kept.” (j-askundo).
      { id: 'm3', role: 'user', text: 'Undo that', reply: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.backToKept, replyDrafted: true, requestOrdinal: 3 },
      { id: 'm4', role: 'user', text: 'undo', requestOrdinal: 4 },
    ];
    render(<AskExperience {...props(restoredView, { messages: history })} />);
    expect(within(bar()!).queryByTitle('Back to what you kept')).toBeNull();
    expect(within(bar()!).queryByTitle('Back to your photo')).toBeNull();
    expect(within(bar()!).getByTitle('Brighter · Warmer +18% · Cooler −12%')).not.toBeNull();
  });

  it('answers a bare "undo" with Ask’s own hint even when Undo is in the command catalog and an engine is available', () => {
    const onOpenEngine = vi.fn();
    const undoCommand = { id: 'editor.edit.undo', title: 'Undo', group: 'Edit', enabled: false, disabledReason: 'Nothing to undo', run: vi.fn() };
    const hintView = creativeAssignmentViewFixtureV1({
      refusal: 'needs-clarification',
      reply: { kind: 'hint', reason: 'nothing-to-undo', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo },
    });
    render(<AskExperience {...props(hintView, {
      messages: [{ id: 'u1', role: 'user', text: 'undo', requestOrdinal: 1 }],
      editorCommands: [undoCommand],
      getEditorCommands: () => [undoCommand],
      onOpenEngine,
    })} />);
    expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo);
    expect(document.querySelector('[data-ask-editor-tools]')).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    expect(onOpenEngine).not.toHaveBeenCalled();
  });
});

it('shows native loupe pixels on demand and drops a capture when a different draft arrives', async () => {
  const image = { beforeUrl: 'data:image/png;base64,AA==', afterUrl: 'data:image/png;base64,BB==', width: 192, height: 192 };
  let complete: (value: typeof image) => void = () => undefined;
  const capture = vi.fn((_frame: string, _signal: AbortSignal) => new Promise<typeof image>(resolve => { complete = resolve; }));
  const keep = vi.fn();
  const onDiscard = vi.fn();
  const input: AskDraftBarProps = {
    name: 'Brightened selected area', keepLabel: ASK_COPY.keep, onDiscard, discardDisabled: false,
    beforeAvailable: true, holding: false, onHoldChange: vi.fn(),
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep },
    spotlight: { frameId: 'first', capture },
  };
  const rendered = render(<AskDraftBar {...input} />);
  const toggle = () => screen.getByRole('button', { name: ASK_COPY.seamLoupe });
  // The `hidden` attribute loses to a display utility in the real stylesheet, so the closed loupe carries `hidden` too.
  const classes = () => workspace.querySelector('[data-ask-seam-loupe="true"]')!.className.split(/\s+/);
  expect(classes()).toContain('hidden');
  expect(classes()).not.toContain('grid');
  expect(capture).not.toHaveBeenCalled();
  fireEvent.click(toggle());
  expect(classes()).toContain('grid');
  expect(classes()).not.toContain('hidden');
  expect(capture).toHaveBeenCalledWith('first', expect.any(AbortSignal));
  await act(async () => complete(image));
  expect(screen.getByRole('img', { name: ASK_COPY.seamLoupeAfter }).getAttribute('src')).toBe(image.afterUrl);
  rendered.rerender(<AskDraftBar {...input} holding />);
  expect(screen.getByRole('img', { name: ASK_COPY.seamLoupeBefore }).getAttribute('src')).toBe(image.beforeUrl);
  fireEvent.click(toggle());
  expect(screen.queryByRole('img')).toBeNull();

  fireEvent.click(toggle());
  expect(capture).toHaveBeenCalledTimes(1);
  rendered.rerender(<AskDraftBar {...input} spotlight={{ frameId: 'second', capture }} />);
  fireEvent.click(toggle());
  const abandoned = capture.mock.lastCall![1];
  rendered.rerender(<AskDraftBar {...input} spotlight={{ frameId: 'third', capture }} />);
  expect(abandoned.aborted).toBe(true);
  await act(async () => complete(image));
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
  expect(screen.queryByRole('img')).toBeNull();
  expect(keep).not.toHaveBeenCalled();
  expect(onDiscard).not.toHaveBeenCalled();
});

it('mounts AskVersionsStrip in place of the old Local/Enhanced pill toggle alongside the 1:1 loupe, spend, and verified zero-outside badges', async () => {
  const image = { beforeUrl: 'data:image/png;base64,AA==', afterUrl: 'data:image/png;base64,BB==', width: 192, height: 192 };
  const capture = vi.fn(async () => image);
  const onSelect = vi.fn();
  const onHoldChange = vi.fn();
  const onKeepInteractionChange = vi.fn();
  const input: AskDraftBarProps = {
    name: 'Removed the badge',
    keepLabel: ASK_COPY.keep,
    onDiscard: vi.fn(),
    discardDisabled: false,
    beforeAvailable: true,
    holding: false,
    onHoldChange,
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() },
    spotlight: { frameId: 'f1', capture },
    draftComparison: {
      active: 'enhanced',
      localLabel: 'Local ($0)',
      enhancedLabel: 'Enhanced ($0.04)',
      enhancedPending: true,
      onSelect,
    },
    settledSpendLabel: '$0.04 of $0.50',
    outsidePreservedVerified: true,
    onKeepInteractionChange,
  };
  const rendered = render(<AskDraftBar {...input} />);
  // The old pill toggle is gone; AskVersionsStrip floats in the bar's `above` stack.
  expect(workspace.querySelector('[data-ask-draft-meta="true"]')).toBeNull();
  const strip = workspace.querySelector<HTMLElement>('[data-ask-versions-strip="true"]')!;
  expect(strip).not.toBeNull();
  const stack = workspace.querySelector<HTMLElement>('[data-ask-result-stack]')!;
  expect(stack.className).toContain('absolute');
  expect(stack.contains(strip)).toBe(true);
  // Original + Local + Enhanced tiles, with the improving clock on pending Enhanced.
  expect(strip.querySelector('[data-ask-version="ask-version:original"]')).not.toBeNull();
  expect(strip.querySelector('[data-ask-version="local"]')).not.toBeNull();
  expect(strip.querySelector('[data-ask-version="enhanced"] [data-ask-version-clock="true"]')).not.toBeNull();
  // Spend and the verified zero sit at the end of the bar's one line.
  expect(stack.querySelectorAll('[data-ask-result-check]')).toHaveLength(1);
  const lineEnd = stack.querySelector('[data-ask-result-check-end]')!;
  expect(lineEnd.querySelector('[data-ask-settled-spend="true"]')?.textContent).toBe('$0.04 of $0.50');
  expect(lineEnd.querySelector('[data-ask-zero-outside-badge="true"]')?.textContent).toBe(ASK_COPY.zeroOutsideBadge);

  // Clicking Local selects local; clicking Original switches to Before.
  fireEvent.click(strip.querySelector<HTMLButtonElement>('[data-ask-version="local"] button')!);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('local');
  fireEvent.click(strip.querySelector<HTMLButtonElement>('[data-ask-version="ask-version:original"] button')!);
  expect(onHoldChange).toHaveBeenLastCalledWith(true);

  // 1:1 loupe supports Before/After buttons, ArrowRight keyboard toggle, and Escape closing back to the 1:1 button.
  const loupeBtn = screen.getByRole('button', { name: ASK_COPY.seamLoupe });
  fireEvent.click(loupeBtn);
  await waitFor(() => expect(screen.getByRole('img', { name: ASK_COPY.seamLoupeAfter })).toBeTruthy());
  const loupe = workspace.querySelector<HTMLElement>('[data-ask-seam-loupe="true"]')!;
  // The open loupe stacks above the versions strip: both stack in the bar's own context, with no context between.
  const zIndex = (element: Element) => Number(/(?:^|\s)z-\[(\d+)\]/.exec(element.className)?.[1]);
  expect(zIndex(loupe)).toBeGreaterThan(zIndex(stack));
  const section = bar()!;
  expect(stack.parentElement).toBe(section);
  for (let element = loupe.parentElement; element && element !== section; element = element.parentElement) {
    expect(element.className).not.toMatch(/(?:^|\s)-?(?:z-|transform|translate-|isolate|opacity-|blur|filter|contain-)/);
  }
  fireEvent.click(within(loupe).getByRole('button', { name: ASK_COPY.seamLoupeBeforeTab }));
  expect(screen.getByRole('img', { name: ASK_COPY.seamLoupeBefore }).getAttribute('src')).toBe(image.beforeUrl);
  fireEvent.keyDown(loupe, { key: 'ArrowRight' });
  expect(screen.getByRole('img', { name: ASK_COPY.seamLoupeAfter }).getAttribute('src')).toBe(image.afterUrl);
  fireEvent.keyDown(loupe, { key: 'Escape' });
  expect(loupeBtn.getAttribute('aria-pressed')).toBe('false');
  expect(document.activeElement).toBe(loupeBtn);

  // Keep hover tracking reports interaction cleanly; unverified draft omits zero-outside badge.
  const keepBtn = workspace.querySelector<HTMLButtonElement>('[data-ask-keep="bar"]')!;
  fireEvent.pointerEnter(keepBtn);
  expect(onKeepInteractionChange).toHaveBeenLastCalledWith(true);
  fireEvent.pointerLeave(keepBtn);
  expect(onKeepInteractionChange).toHaveBeenLastCalledWith(false);
  rendered.rerender(<AskDraftBar {...input} outsidePreservedVerified={false} />);
  expect(workspace.querySelector('[data-ask-zero-outside-badge="true"]')).toBeNull();
});

describe('Ask Keep History name', () => {
  it('names the step as the bar names the draft, shortened by the bar\'s own shortener, with the whole name kept', () => {
    expect(askKeepHistoryName('Blurred, 7.2 px.')).toEqual({ label: 'Ask: Blurred, 7.2 px', full: 'Ask: Blurred, 7.2 px' });
    const long = 'Warmer, +26%, brighter, +12%, more contrast, +8%, sharper, 0.4 px';
    const named = askKeepHistoryName(long);
    expect(named.full).toBe(`Ask: ${long}`);
    expect(named.label.length).toBeLessThan(named.full.length);
    expect(named.label.startsWith('Ask: Warmer, +26%')).toBe(true);
  });
});

it('turns Before off while a Keep settles and back on once it has', () => {
  const onHoldChange = vi.fn();
  const input: AskDraftBarProps = {
    name: 'Brighter', keepLabel: ASK_COPY.keep, onDiscard: vi.fn(), discardDisabled: true,
    beforeAvailable: true, holding: false, onHoldChange,
    keep: { canKeep: false, checking: false, pending: true, samePhoto: false, reason: ASK_COPY.keeping, failure: null, keep: vi.fn() },
  };
  const rendered = render(<AskDraftBar {...input} />);
  const before = () => screen.getByRole('button', { name: ASK_COPY.before }) as HTMLButtonElement;
  expect(off(before())).toBe(true);
  fireEvent.pointerDown(before(), { button: 0, pointerId: 1 });
  fireEvent.keyDown(before(), { key: ' ' });
  expect(onHoldChange).not.toHaveBeenCalled();

  rendered.rerender(<AskDraftBar {...input} keep={{ ...input.keep, canKeep: true, pending: false, reason: null }} />);
  expect(off(before())).toBe(false);
  fireEvent.keyDown(before(), { key: ' ' });
  expect(onHoldChange).toHaveBeenCalledExactlyOnceWith(true);
});

describe('the bar reads at a glance (glyphs, state marks, press, one ready beat)', () => {
  const base = (): AskDraftBarProps => ({
    name: 'Warmer', keepLabel: ASK_COPY.keep, onDiscard: vi.fn(), discardDisabled: false, beforeAvailable: true, holding: false, onHoldChange: vi.fn(),
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() },
  });
  const beat = () => workspace.querySelector<HTMLElement>('[data-ask-keep="bar"]')!.dataset.askKeepReadyBeat;
  const checking = (input: AskDraftBarProps): AskDraftBarProps => ({ ...input, keep: { ...input.keep, canKeep: false, checking: true } });

  it('plays the ready beat once when the check finishes, and not again for the same draft', () => {
    const input = base();
    const rendered = render(<AskDraftBar {...checking(input)} />);
    expect(beat()).toBeUndefined();
    rendered.rerender(<AskDraftBar {...input} />);
    expect(beat()).toBe('1');
    // The same draft checked again (a strength change) stays quiet; a hold and its release do too.
    rendered.rerender(<AskDraftBar {...checking(input)} />);
    rendered.rerender(<AskDraftBar {...input} />);
    rendered.rerender(<AskDraftBar {...input} holding keep={{ ...input.keep, canKeep: false }} />);
    rendered.rerender(<AskDraftBar {...input} />);
    expect(beat()).toBe('1');
    // The next draft gets its own.
    rendered.rerender(<AskDraftBar {...checking(input)} name="Cooler" />);
    rendered.rerender(<AskDraftBar {...input} name="Cooler" />);
    expect(beat()).toBe('2');
  });

  it('waits for the check to end with Keep available, and never plays for a draft with nothing to keep', () => {
    const input = base();
    const rendered = render(<AskDraftBar {...checking(input)} />);
    rendered.rerender(<AskDraftBar {...input} keep={{ ...input.keep, canKeep: false, samePhoto: true }} />);
    expect(beat()).toBeUndefined();
  });

  it('plays once after the bar has arrived when the draft is keepable from the start', () => {
    vi.useFakeTimers();
    try {
      const input = base();
      const rendered = render(<AskDraftBar {...input} />);
      act(() => { vi.advanceTimersByTime(359); });
      expect(beat()).toBeUndefined();
      act(() => { vi.advanceTimersByTime(1); });
      expect(beat()).toBe('1');
      rendered.rerender(<AskDraftBar {...input} discardDisabled />);
      act(() => { vi.advanceTimersByTime(2000); });
      expect(beat()).toBe('1');
    } finally { vi.useRealTimers(); }
  });

  it('plays nothing under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    try {
      const input = base();
      const rendered = render(<AskDraftBar {...checking(input)} />);
      rendered.rerender(<AskDraftBar {...input} />);
      expect(beat()).toBeUndefined();
      expect(workspace.querySelector('[data-ask-keep-sheen]')).toBeNull();
      expect(workspace.querySelector('[data-ask-draft-bar-glyph="keep"]')).not.toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('calls keep.keep synchronously on click, with the glyph and the sheen inside the button', () => {
    const input = base();
    render(<AskDraftBar {...input} />);
    const keepButton = within(bar()!).getByRole('button', { name: ASK_COPY.keep });
    expect(keepButton.textContent).toBe(ASK_COPY.keep);
    expect(keepButton.querySelector('[data-ask-draft-bar-glyph="keep"]')).not.toBeNull();
    expect(input.keep.keep).not.toHaveBeenCalled();
    fireEvent.click(keepButton);
    expect(input.keep.keep).toHaveBeenCalledTimes(1);
    // A click on the drawing or the light inside the button is still that one Keep.
    fireEvent.click(keepButton.querySelector('[data-ask-draft-bar-glyph="keep"]')!);
    expect(input.keep.keep).toHaveBeenCalledTimes(2);
    fireEvent.click(within(bar()!).getByRole('button', { name: ASK_COPY.discard }));
    expect(input.onDiscard).toHaveBeenCalledTimes(1);
    expect(input.keep.keep).toHaveBeenCalledTimes(2);
  });

  it('shows Before and Discard as glyphs alone on a narrow bar, with their names and keys kept', () => {
    let width = 640;
    const rect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.dataset.askDraftBar ? { width, top: 0 } as DOMRect : rect.call(this);
    });
    const input = base();
    const rendered = render(<AskDraftBar {...input} />);
    const before = () => within(bar()!).getByRole('button', { name: ASK_COPY.before });
    const discard = () => within(bar()!).getByRole('button', { name: ASK_COPY.discard });
    const word = (button: HTMLElement) => button.querySelector(':scope > span')!;
    expect(word(before()).className).not.toContain('sr-only');
    expect(word(discard()).className).not.toContain('sr-only');
    width = 400;
    rendered.unmount();
    render(<AskDraftBar {...input} />);
    expect(word(before()).className).toContain('sr-only');
    expect(word(discard()).className).toContain('sr-only');
    expect(word(discard()).textContent).toBe(ASK_COPY.discard);
    expect(before().getAttribute('aria-keyshortcuts')).not.toBeNull();
    expect(discard().getAttribute('aria-keyshortcuts')).not.toBeNull();
    expect(before().querySelector('[data-ask-draft-bar-glyph="before"]')).not.toBeNull();
    expect(discard().querySelector('[data-ask-draft-bar-glyph="discard"]')).not.toBeNull();
    // Keep always keeps its word.
    const keepButton = within(bar()!).getByRole('button', { name: ASK_COPY.keep });
    expect(keepButton.querySelector('.sr-only')).toBeNull();
    expect(keepButton.textContent).toBe(ASK_COPY.keep);
  });

  it('marks the state beside the name by shape, with the words unchanged', () => {
    const input = base();
    const rendered = render(<AskDraftBar {...input} />);
    const status = () => workspace.querySelector<HTMLElement>('[data-ask-draft-status]')!;
    // At rest there is no status at all: no "Draft" word and no dot.
    expect(status()).toBeNull();
    expect(workspace.querySelector('[data-ask-draft-live-dot]')).toBeNull();
    rendered.rerender(<AskDraftBar {...checking(input)} />);
    expect(status().textContent).toBe(ASK_COPY.checking);
    expect(status().querySelector('[data-energy-mark="proving"]')).not.toBeNull();
    rendered.rerender(<AskDraftBar {...input} keep={{ ...input.keep, canKeep: false, pending: true }} />);
    expect(status().querySelector('[data-energy-mark="keeping"]')).not.toBeNull();
    rendered.rerender(<AskDraftBar {...input} holding />);
    expect(status().firstElementChild).toBeNull();
    expect(within(bar()!).getByRole('button', { name: ASK_COPY.before }).querySelector('[data-ask-draft-bar-glyph-held="true"]')).not.toBeNull();
  });

  it('presses in under the pointer, and only Keep lifts', () => {
    render(<AskDraftBar {...base()} />);
    const keepButton = within(bar()!).getByRole('button', { name: ASK_COPY.keep });
    const discard = within(bar()!).getByRole('button', { name: ASK_COPY.discard });
    for (const button of [keepButton, discard, within(bar()!).getByRole('button', { name: ASK_COPY.before })]) {
      expect(button.className).toContain('mo-press');
    }
    expect(keepButton.className).toContain('motion-safe:[&:not([aria-disabled=true])]:hover:-translate-y-px');
    expect(keepButton.className).toContain('overflow-hidden');
    expect(discard.className).not.toContain('translate-y');
    expect(keepButton.className).toContain('ml-1.5');
  });
});

describe('wire-draft: multi-part drafts, refine row, and settled pill on the bar', () => {
  const whole = { kind: 'whole-photo' } as const;
  const makeGraph = (operations: readonly Record<string, unknown>[]): CreativeAssignmentGraphV1 => ({
    version: 'creative-assignment-graph-v1',
    sourceDigest: 'a'.repeat(64),
    operationOrder: 'request',
    operations,
    regions: [],
    protection: null,
  } as unknown as CreativeAssignmentGraphV1);

  const base = (overrides: Partial<AskDraftBarProps> = {}): AskDraftBarProps => ({
    name: 'Warmer',
    onDiscard: vi.fn(),
    discardDisabled: false,
    beforeAvailable: true,
    holding: false,
    onHoldChange: vi.fn(),
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() },
    ...overrides,
  });

  it('shows two unkept parts joined by · and still labels Keep as just "Keep"', () => {
    const graph = makeGraph([
      { kind: 'temperature', instanceId: 'op-warm', scope: whole, temperaturePermille: 230, tintPermille: 0 },
      { kind: 'brightness-contrast', instanceId: 'op-bc', scope: whole, brightnessPermille: -80, contrastPermille: 150 },
    ]);
    render(<AskDraftBar {...base({ name: 'More contrast', graph })} />);
    expect(bar()!.querySelector('[data-ask-draft-name]')!.getAttribute('title')).toBe('Warmer +23% · Contrast +15%');
    expect([...bar()!.querySelectorAll('[data-ask-result-draft-part]')].map(node => node.textContent)).toEqual(['Warmer +23%', 'Contrast +15%']);
    expect(bar()!.querySelector('[data-ask-keep="bar"]')!.textContent).toBe('Keep');
    expect(bar()!.querySelector('[data-ask-result-keep-count]')).toBeNull();
  });

  it('names and counts only the changes a standing Keep does not already hold', () => {
    const graph = makeGraph([
      { kind: 'temperature', instanceId: 'op-warm', scope: whole, temperaturePermille: 230, tintPermille: 0 },
      { kind: 'vibrance', instanceId: 'op-vivid', scope: whole, vibrancePermille: 200, saturationPermille: 0 },
    ]);
    render(<AskDraftBar {...base({ name: 'More vivid', graph, keptOperations: new Set(['op-warm']) })} />);
    expect(bar()!.querySelector('[data-ask-result-draft-part]')).toBeNull();
    expect(bar()!.querySelector('[data-ask-draft-name]')!.textContent).not.toContain('Warmer');
    expect(bar()!.querySelector('[data-ask-keep="bar"]')!.textContent).toBe('Keep');
  });

  it('collapses five unkept parts to "+2" in the middle and opens a small list of the hidden parts', () => {
    const graph = makeGraph([
      { kind: 'temperature', instanceId: 'op-1', scope: whole, temperaturePermille: 230, tintPermille: 0 },
      { kind: 'brightness-contrast', instanceId: 'op-2', scope: whole, brightnessPermille: 0, contrastPermille: 150 },
      { kind: 'vibrance', instanceId: 'op-3', scope: whole, vibrancePermille: 200, saturationPermille: 0 },
      { kind: 'clarity', instanceId: 'op-4', scope: whole, amountPermille: 100, radiusPixels: 16 },
      { kind: 'vignette', instanceId: 'op-5', scope: whole, vignettePermille: -240 },
    ]);
    render(<AskDraftBar {...base({ graph })} />);
    expect(bar()!.querySelector('[data-ask-keep="bar"]')!.textContent).toBe('Keep');
    const more = bar()!.querySelector<HTMLButtonElement>('[data-ask-result-parts-more="true"]')!;
    expect(more).not.toBeNull();
    expect(more.textContent).toBe('+2');
    expect(bar()!.querySelector('[data-ask-result-parts-list]')).toBeNull();
    fireEvent.click(more);
    const list = bar()!.querySelector<HTMLElement>('[data-ask-result-parts-list="true"]')!;
    expect(list).not.toBeNull();
    expect([...list.querySelectorAll('[data-ask-result-hidden-part]')].map(node => node.textContent)).toEqual(['Contrast +15%', 'More vivid +20%']);
    // Escape closes the small list without discarding the draft.
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(bar()!.querySelector('[data-ask-result-parts-list]')).toBeNull();
  });

  describe('× on the last part', () => {
    const light = (shadowsPermille: number) => ({ kind: 'shadows-highlights' as const, instanceId: 'op-sh', scope: whole, shadowsPermille, highlightsPermille: 0 });
    const warm = { kind: 'temperature' as const, instanceId: 'op-warm', scope: whole, temperaturePermille: 230, tintPermille: 0 };
    const bright = { kind: 'exposure' as const, instanceId: 'op-ev', scope: whole, exposureMilliEv: 350 };
    const empty = { ...makeGraph([warm]), operations: [] };
    const removes = () => [...bar()!.querySelectorAll<HTMLButtonElement>('[data-ask-result-part-remove]')];
    const refine = (previewWords?: (text: string) => ReturnType<typeof makeGraph> | null, busy = false) => ({
      busy, onSend: vi.fn(), onScope: vi.fn(), onTryAgain: vi.fn(), ...(previewWords ? { previewWords } : {}) });

    it('sends "Undo that" when the newest request holds that part alone', () => {
      const port = refine(text => text === 'Undo that' ? makeGraph([bright]) : null);
      render(<AskDraftBar {...base({ graph: makeGraph([bright, light(200)]), refine: port })} />);
      expect(removes().map(node => node.getAttribute('aria-label'))).toEqual(['Remove Shadows +20%']);
      fireEvent.click(removes()[0]!);
      expect(port.onSend).toHaveBeenCalledExactlyOnceWith('Undo that');
    });

    it('names the part when "Undo that" would take the whole request back', () => {
      const port = refine(text => text === 'Undo the shadows' ? makeGraph([warm, bright]) : empty);
      render(<AskDraftBar {...base({ graph: makeGraph([warm, bright, light(200)]), refine: port })} />);
      fireEvent.click(removes()[0]!);
      expect(port.onSend).toHaveBeenCalledExactlyOnceWith('Undo the shadows');
    });

    it('offers no × when no words take out that part alone, while Ask is busy, or with nothing to read the words', () => {
      const graph = makeGraph([bright, light(200)]);
      // Everything goes; a part stays but moves; the part itself stays.
      for (const left of [empty, makeGraph([{ ...bright, exposureMilliEv: 200 }]), graph]) {
        const view = render(<AskDraftBar {...base({ graph, refine: refine(() => left) })} />);
        expect(removes()).toEqual([]);
        view.unmount();
      }
      for (const port of [refine(() => makeGraph([bright]), true), refine()]) {
        const view = render(<AskDraftBar {...base({ graph, refine: port })} />);
        expect(removes()).toEqual([]);
        view.unmount();
      }
    });
  });

  it('mounts the refine row above the bar and below versions when both exist', () => {
    const onSend = vi.fn();
    const onNudge = vi.fn();
    const onScope = vi.fn();
    const onTryAgain = vi.fn();
    render(<AskDraftBar {...base({
      draftComparison: { active: 'local', localLabel: 'On device', enhancedLabel: 'Enhanced', onSelect: vi.fn() },
      refine: { hasMark: false, scalable: true, onSend, onNudge, onScope, onTryAgain },
    })} />);
    const above = workspace.querySelector<HTMLElement>('[data-ask-result-above="true"]')!;
    const strip = within(above).getByRole('group', { name: 'Versions' });
    const refineRow = above.querySelector<HTMLElement>('[data-ask-refine-row="true"]')!;
    expect(refineRow).not.toBeNull();
    expect(strip.compareDocumentPosition(refineRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The bar holds no amount here, so Less and More sit behind More….
    fireEvent.keyDown(within(refineRow).getByRole('button', { name: 'More ways to refine this draft' }), { key: 'Enter' });
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Less' }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith('A bit less');
    expect(onNudge).toHaveBeenCalledExactlyOnceWith(-0.25);
  });

  it('leaves Less and More out of the refine row when the bar holds its own amount', () => {
    render(<AskDraftBar {...base({
      strength: <input type="range" aria-label="Amount" />,
      refine: { hasMark: false, scalable: true, scopable: true, retryable: true, onSend: vi.fn(), onNudge: vi.fn(), onScope: vi.fn(), onTryAgain: vi.fn() },
    })} />);
    const refineRow = workspace.querySelector<HTMLElement>('[data-ask-refine-row="true"]')!;
    expect([...refineRow.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Only Here', 'Try Again']);
  });

  it('gives the bar seat to AskKeptPill for Kept and Discarded without replaying the old ghost exit', async () => {
    const onUndo = vi.fn();
    const onBringBack = vi.fn();
    const rendered = render(<AskDraftBar {...base({ settled: { kind: 'kept', key: 'k1', onUndo } })} />);
    const seat = workspace.querySelector<HTMLElement>('[data-ask-result-bar="settled"]')!;
    expect(seat).not.toBeNull();
    expect(seat.getAttribute('data-ask-draft-bar')).toBe('true');
    const keptPill = seat.querySelector<HTMLElement>('[data-ask-kept-pill="kept"]')!;
    expect(keptPill).not.toBeNull();
    await passSwapHold();
    fireEvent.click(within(keptPill).getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    rendered.rerender(<AskDraftBar {...base({ settled: { kind: 'discarded', key: 'd1', onBringBack } })} />);
    const discardedPill = workspace.querySelector<HTMLElement>('[data-ask-kept-pill="discarded"]')!;
    expect(discardedPill).not.toBeNull();
    await passSwapHold();
    fireEvent.click(within(discardedPill).getByRole('button', { name: 'Bring Back' }));
    expect(onBringBack).toHaveBeenCalledTimes(1);
    expect(workspace.querySelector('[data-ask-draft-bar-ghost]')).toBeNull();
  });
});

it('draws the 1:1 loupe button at Ask’s 1.5 px stroke, not the default 2 px', () => {
  render(<AskDraftBar {...{
    name: 'Brightened selected area', keepLabel: ASK_COPY.keep, onDiscard: vi.fn(), discardDisabled: false,
    beforeAvailable: true, holding: false, onHoldChange: vi.fn(),
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() },
    spotlight: { frameId: 'first', capture: vi.fn() },
  } as AskDraftBarProps} />);
  const svg = screen.getByRole('button', { name: ASK_COPY.seamLoupe }).querySelector('svg')!;
  // absoluteStrokeWidth scales the attribute so the drawn line is 1.5 px at 14 px: 1.5 * 24 / 14.
  expect(Number(svg.getAttribute('stroke-width'))).toBeCloseTo(1.5 * 24 / 14, 5);
});
