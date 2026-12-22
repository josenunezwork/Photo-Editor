// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience } from './AskExperience';
import { ASK_COPY, ASK_THREAD_COPY } from './askCopy';
import type { AskExperienceProps, AskMessage, AskPhotoPorts } from './askPresentationTypes';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

let workspace: HTMLDivElement;
let frames: FrameRequestCallback[] = [];
const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'Make it warmer', requestOrdinal: 1 }];
const ports = (): AskPhotoPorts => ({ audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => null) });

async function drafted(overrides: Partial<CreativeAssignmentViewV1> = {}): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const singleDraft = {
    ...checked.currentDraft!,
    graph: { ...checked.currentDraft!.graph, operations: checked.currentDraft!.graph.operations.slice(0, 1) },
  };
  return { ...checked, currentDraft: singleDraft, reply: { kind: 'draft', text: 'Warmer, +48 %', parts: [{ quality: 'warmth', direction: 'more' }] },
    strength: { percent: 100 }, actions: { ...checked.actions, 'set-strength': { enabled: true } }, ...overrides };
}
function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(() => ({ code: 'accepted' as const })), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(),
    messages, photo: ports(), ...overrides };
}
const bar = () => workspace.querySelector<HTMLElement>('[data-ask-draft-bar="true"]')!;
const slider = () => within(bar()).getByRole('slider');
const strengthInputs = (onInput: ReturnType<typeof vi.fn>) => onInput.mock.calls.map(([input]) => input as { type: string; percent?: number })
  .filter(input => input.type === 'set-strength').map(input => input.percent);
const flushFrames = () => act(() => { const pending = frames; frames = []; for (const frame of pending) frame(performance.now()); });

beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  frames = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState({ document: null })); });

describe('MAGIC1 A2 item 1: strength on the bar', () => {
  it('sits in the seat as the slider alone, readable as "Strength, 100 %", and Page Up sends the coordinator’s set-strength', async () => {
    const view = await drafted();
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props(view, { onInput })} />);
    await screen.findByRole('slider');
    const seat = bar().querySelector('[data-ask-strength-seat="true"]')!;
    expect(within(seat as HTMLElement).getByRole('group', { name: ASK_COPY.strength })).not.toBeNull();
    expect(slider().getAttribute('aria-label')).toBe(ASK_COPY.strength);
    expect(slider().getAttribute('aria-valuetext')).toBe('100%');
    // Before the Before control, so the bar always reads name, amount, Before, Discard, Keep.
    expect(seat.compareDocumentPosition(within(bar()).getByRole('button', { name: ASK_COPY.before })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One amount, one control: no − / + buttons and no separate per-cent readout.
    expect(within(seat as HTMLElement).queryAllByRole('button')).toEqual([]);
    expect(bar().querySelector('[data-ask-strength-value]')).toBeNull();
    // At "as asked" the thumb says nothing; off it, the thumb carries the value.
    expect(bar().querySelector('[data-ask-dose-label]')).toBeNull();
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    expect(onInput).toHaveBeenLastCalledWith({ type: 'set-strength', percent: 125, context: view.inputContext });
    expect(bar().querySelector('[data-ask-dose-label]')?.textContent).toBe('125%');
    expect(bar().querySelector('[data-ask-dose-label]')?.className).toContain('text-[11px]');
    // Keep waits for the value to land (the view still says 100 %).
    expect(within(bar()).getByRole('button', { name: ASK_COPY.keep }).getAttribute('aria-disabled')).toBe('true');
  });

  it('keys: arrows step by 5, Page by 25, Home and End go to 0 and 200, each sent at once', async () => {
    const view = await drafted();
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props(view, { onInput })} />);
    await screen.findByRole('slider');
    for (const key of ['ArrowRight', 'ArrowLeft', 'PageUp', 'PageDown', 'End', 'Home']) {
      fireEvent.keyDown(slider(), { key });
    }
    // Each key moves from the value now shown (the local value until the view reports it).
    expect(strengthInputs(onInput)).toEqual([105, 100, 125, 100, 200, 0]);
  });

  it('at 0 % the bar says there is nothing to keep, and Keep explains itself', async () => {
    const view = await drafted({ reply: { kind: 'draft', text: 'Back to your photo.', parts: [] }, strength: { percent: 0 } });
    const zero: CreativeAssignmentViewV1 = { ...view, actions: { ...view.actions, keep: { enabled: false, reason: 'invalid-input' } } };
    render(<AskExperience {...props(zero)} />);
    expect(within(bar()).getByTitle('Back to your photo')).not.toBeNull();
    // Nothing to keep: the bar shows no Keep (its seat stays, so the bar does not reflow) and says why in plain words.
    expect(within(bar()).queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
    expect(bar().querySelector('[data-ask-keep="bar"]')!.getAttribute('aria-disabled')).toBe('true');
    expect(within(bar()).getByText(ASK_COPY.samePhoto)).not.toBeNull();
    expect(ASK_COPY.samePhoto).toMatch(/back to how it was/u);
    // The panel's Keep gives the same reason, never the generic "Review your request" refusal.
    const panel = document.querySelector<HTMLButtonElement>('[data-ask-keep="panel"]')!;
    expect(document.getElementById(panel.getAttribute('aria-describedby')!)!.textContent).toBe(ASK_COPY.samePhoto);
  });

  it('is absent when there is no unkept change to scale, and disabled while a Keep runs', async () => {
    const view = await drafted({ strength: null, actions: { ...(await drafted()).actions, 'set-strength': { enabled: false, reason: 'needs-target' } } });
    const rendered = render(<AskExperience {...props(view)} />);
    expect(bar().querySelector('[data-ask-strength]')).toBeNull();
    const busy = await drafted({ actions: { ...view.actions, 'set-strength': { enabled: false, reason: 'busy' } } });
    rendered.rerender(<AskExperience {...props(busy)} />);
    await screen.findByRole('slider');
    expect((slider() as HTMLElement).getAttribute('aria-disabled') ?? (slider().closest('[data-disabled]') ? 'true' : null)).toBe('true');
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    expect(slider().getAttribute('aria-valuenow')).toBe('100');
  });
});

describe('MAGIC1 A2 item 1: one dispatch per frame', () => {
  it('coalesces values inside one frame to the newest, and a final value is sent at once', async () => {
    const { useAskStrength } = await import('./AskStrength');
    const view = await drafted();
    const dispatch = vi.fn((_input: { percent: number }) => ({ code: 'accepted' as const }));
    let control: ReturnType<typeof useAskStrength> = null;
    function Probe() { control = useAskStrength(view, dispatch); return null; }
    render(<Probe />);
    act(() => { control!.set(110, false); control!.set(130, false); control!.set(150.4, false); });
    expect(dispatch).not.toHaveBeenCalled();
    expect(control!.value).toBe(150);
    expect(control!.pending).toBe(true);
    flushFrames();
    expect(dispatch.mock.calls.map(([input]) => input.percent)).toEqual([150]);
    act(() => { control!.set(170, false); control!.set(180, true); });
    flushFrames();
    expect(dispatch.mock.calls.map(([input]) => input.percent)).toEqual([150, 180]);
  });

  it('forgets a value the coordinator refused, so Keep is not held back by it', async () => {
    const { useAskStrength } = await import('./AskStrength');
    const view = await drafted();
    const dispatch = vi.fn(() => ({ code: 'refused' as const, reason: 'busy' as const }));
    let control: ReturnType<typeof useAskStrength> = null;
    function Probe() { control = useAskStrength(view, dispatch); return null; }
    render(<Probe />);
    act(() => { control!.set(125, true); });
    expect(control!.pending).toBe(false);
    expect(control!.value).toBe(100);
  });

  it('settles once the view reports the value it was sent', async () => {
    const { useAskStrength } = await import('./AskStrength');
    const view = await drafted();
    const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
    let control: ReturnType<typeof useAskStrength> = null;
    function Probe({ value }: { value: CreativeAssignmentViewV1 }) { control = useAskStrength(value, dispatch); return null; }
    const rendered = render(<Probe value={view} />);
    act(() => { control!.set(150, true); });
    expect(control!.pending).toBe(true);
    rendered.rerender(<Probe value={{ ...view, viewRevision: 2, strength: { percent: 150 } }} />);
    expect(control!.pending).toBe(false);
    expect(control!.value).toBe(150);
  });
});

describe('MAGIC1 A2 items 2–7: reply line, chips, one Keep, Kept., toasts', () => {
  it('shows the reply line as a sentence in the conversation and without a trailing period on the bar', async () => {
    const rendered = render(<AskExperience {...props(await drafted())} />);
    expect(within(bar()).getByTitle('Warmer, +48%')).not.toBeNull();
    const reply = document.querySelector('[data-ask-reply="true"]')!;
    expect(reply.textContent).toBe('Warmer, +48 %.');
    expect(screen.queryByText('Here’s a draft.')).toBeNull();

    const withPeriod = await drafted({ reply: { kind: 'draft', text: 'Made the background white.', parts: [] } });
    rendered.rerender(<AskExperience {...props(withPeriod)} />);
    expect(within(bar()).getByTitle('Made the background white')).not.toBeNull();
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe('Made the background white.');
  });

  it('a hint is Ask’s line; the bar keeps naming the draft and Keep is unchanged', async () => {
    const view = await drafted();
    const rendered = render(<AskExperience {...props(view)} />);
    const hint: CreativeAssignmentViewV1 = { ...view, viewRevision: 2, refusal: 'unsupported',
      reply: { kind: 'hint', reason: 'not-understood', text: 'I can’t make that change here yet.' } };
    rendered.rerender(<AskExperience {...props(hint)} />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe('I can’t make that change here yet.');
    expect(within(bar()).getByTitle('Warmer, +48%')).not.toBeNull();
    expect((within(bar()).getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement).disabled).toBe(false);
    // The refusal keeps its own sentence (R27).
    expect(screen.getByRole('status').textContent).toBe(ASK_THREAD_COPY.cannot);
  });

  it('an unkept draft has no next-words chips, with or without its slider; no Undo That while the draft is open', async () => {
    // EXPERIENCE decision 4: under an unjudged draft there are no new-edit chips; the refine row on the photo steers it.
    const view = await drafted();
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    const rendered = render(<AskExperience {...props(view, { onInput })} />);
    expect(screen.queryByRole('group', { name: ASK_COPY.followUps })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo that' })).toBeNull();
    rendered.rerender(<AskExperience {...props({ ...view, strength: null }, { onInput })} />);
    expect(screen.queryByRole('group', { name: ASK_COPY.followUps })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo that' })).toBeNull();
    expect(onInput).not.toHaveBeenCalled();
  });

  it('a straighten after a look keeps the slider, named for that look, and no chips under the draft', async () => {
    const view = await drafted({ strength: { percent: 100, earlierLook: 'Brighter, +0.35 EV.' }, reply: { kind: 'draft', text: 'Straightened.', parts: [] } });
    render(<AskExperience {...props(view)} />);
    expect((await screen.findByRole('slider')).getAttribute('aria-label')).toBe('Strength: Brighter');
    expect(within(bar()).getByRole('group', { name: 'Strength: Brighter' })).not.toBeNull();
    expect(screen.queryByRole('group', { name: ASK_COPY.followUps })).toBeNull();
  });

  it('one primary Keep in view beside the canvas: the panel’s is a compact Keep on Ask’s reply row, the same action', async () => {
    const view = await drafted();
    const onKeep = vi.fn();
    const rendered = render(<AskExperience {...props(view, { onKeep })} />);
    const keeps = [...document.querySelectorAll<HTMLButtonElement>('button')].filter(button => button.textContent === ASK_COPY.keep);
    expect(keeps.map(button => button.dataset.askKeep).sort()).toEqual(['bar', 'panel']);
    const primary = keeps.filter(button => button.className.includes('bg-ask-action'));
    expect(primary.map(button => button.dataset.askKeep)).toEqual(['bar']);
    const panel = document.querySelector<HTMLButtonElement>('[data-ask-keep="panel"]')!;
    // On the reply row, right after Ask's line (reading and keyboard order), never inside the decision slot.
    const reply = document.querySelector('[data-ask-reply="true"]')!;
    expect(panel.parentElement).toBe(reply.parentElement);
    expect(panel.closest('[data-ask-decision]')).toBeNull();
    fireEvent.click(panel);
    expect(onKeep).toHaveBeenCalledExactlyOnceWith(view.publicationReview);
    // In a sheet the bar does not render, and the slot's primary Keep is offered as before.
    rendered.rerender(<AskExperience {...props(view, { presentation: 'sheet-review' })} />);
    expect(workspace.querySelector('[data-ask-draft-bar]')).toBeNull();
    const sheetKeep = document.querySelector<HTMLButtonElement>('[data-ask-keep="panel"]')!;
    expect(sheetKeep.closest('[data-ask-decision]')).not.toBeNull();
    expect(sheetKeep.className).toContain('bg-ask-action');
  });

  it('after Keep the thread says "Kept." with the change and Undo beside it, and no "What Changed" heading', async () => {
    const view = await drafted();
    const rendered = render(<AskExperience {...props(view)} />);
    const kept: CreativeAssignmentViewV1 = { ...view, publication: 'committed', publicationReview: null, displayedFrame: null, presentation: 'live-document',
      strength: null, announcement: { id: 'kept', code: 'committed' } };
    const onUndo = vi.fn();
    rendered.rerender(<AskExperience {...props(kept, { keptUndo: { available: true, onUndo } })} />);
    const line = document.querySelector('[data-ask-reply="true"]')!;
    expect(line.textContent).toBe(ASK_COPY.keptReceipt);
    expect(document.querySelector('[data-ask-kept-summary="true"]')!.textContent).toBe('Warmer, +48%');
    expect(screen.queryByText('What Changed')).toBeNull();
    expect(screen.queryByRole('group', { name: ASK_COPY.followUps })).toBeNull();
    // Undo is on the thread's kept row and on the photo's "✓ Kept · Undo" pill; both undo the same Keep.
    expect(screen.getAllByRole('button', { name: ASK_COPY.undoKeep })).toHaveLength(2);
    expect(document.querySelector('[data-ask-kept-pill-action="undo"]')).not.toBeNull();
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-kept-undo="true"]')!);
    expect(onUndo).toHaveBeenCalledTimes(1);
    rendered.rerender(<AskExperience {...props(kept, { keptUndo: { available: false, onUndo } })} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
    rendered.rerender(<AskExperience {...props(kept, { keptUndo: { available: false, onUndo, undone: true } })} />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe(ASK_COPY.replyUndone);
  });

  it('"Undone." carries Keep again, the Redo of that same Keep', async () => {
    const view = await drafted();
    const rendered = render(<AskExperience {...props(view)} />);
    const kept: CreativeAssignmentViewV1 = { ...view, publication: 'committed', publicationReview: null, displayedFrame: null, presentation: 'live-document',
      strength: null, announcement: { id: 'kept', code: 'committed' } };
    const onRedo = vi.fn();
    rendered.rerender(<AskExperience {...props(kept, { keptUndo: { available: false, onUndo: vi.fn(), undone: true, onRedo } })} />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe(ASK_COPY.replyUndone);
    const keepAgain = document.querySelector<HTMLButtonElement>('[data-ask-kept-redo="true"]')!;
    expect(keepAgain.textContent).toBe('Redo');
    fireEvent.click(keepAgain);
    expect(onRedo).toHaveBeenCalledTimes(1);
  });

  it('names a second Keep in the session as its draft bar did, not by the bare graph summary', async () => {
    const view = await drafted();
    const earlierKept: readonly AskMessage[] = [
      { id: 'm0', role: 'user', text: 'blur this', requestOrdinal: 1, reply: 'Blurred, 18 px.', replyDrafted: true, unkept: false },
      { id: 'm1', role: 'user', text: 'Make it warmer', requestOrdinal: 2, reply: 'Warmer, +48 %', replyDrafted: true, unkept: true },
    ];
    const rendered = render(<AskExperience {...props(view, { messages: earlierKept })} />);
    expect(bar().querySelector('[data-ask-draft-name]')!.getAttribute('title')).toBe('Warmer, +48%');
    const kept: CreativeAssignmentViewV1 = { ...view, publication: 'committed', publicationReview: null, displayedFrame: null, presentation: 'live-document',
      strength: null, announcement: { id: 'kept-second', code: 'committed' } };
    rendered.rerender(<AskExperience {...props(kept, { messages: earlierKept, keptUndo: { available: true, onUndo: vi.fn() } })} />);
    expect(document.querySelector('[data-ask-kept-summary="true"]')!.textContent).toBe('Warmer, +48%');
  });

  it('summarises the whole multi-change draft beside Kept. even when the last turn was an undo', async () => {
    const view = await drafted();
    const multiDraft: CreativeAssignmentViewV1 = {
      ...view,
      reply: { kind: 'draft', text: 'Undid the extra warming.', parts: [] },
      currentDraft: {
        ...view.currentDraft!,
        graph: {
          ...view.currentDraft!.graph,
          operations: [
            { kind: 'brightness-contrast', instanceId: 'bc-1', scope: { kind: 'whole-photo' }, brightnessPermille: 180, contrastPermille: 150 },
            { kind: 'temperature', instanceId: 'temp-1', scope: { kind: 'whole-photo' }, temperaturePermille: 220, tintPermille: 0 },
            { kind: 'clarity', instanceId: 'cl-1', scope: { kind: 'whole-photo' }, amountPermille: 140, radiusPixels: 24 },
            { kind: 'vignette', instanceId: 'vig-1', scope: { kind: 'whole-photo' }, vignettePermille: -150 },
          ],
        },
      },
    };
    const rendered = render(<AskExperience {...props(multiDraft)} />);
    const kept: CreativeAssignmentViewV1 = {
      ...multiDraft,
      publication: 'committed',
      publicationReview: null,
      displayedFrame: null,
      presentation: 'live-document',
      strength: null,
      announcement: { id: 'kept-multi', code: 'committed' },
    };
    rendered.rerender(<AskExperience {...props(kept, { keptUndo: { available: true, onUndo: vi.fn() } })} />);
    expect(document.querySelector('[data-ask-kept-summary="true"]')!.textContent)
      .toBe('Brighter, warmer, more contrast, more clarity, +1 more');
  });

  it('keeps the bar seat stable when a visible toast stack arrives and leaves', async () => {
    const stack = document.createElement('div'); stack.dataset.canvasToastStack = 'true';
    vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue({ top: 12, bottom: 112, height: 100, left: 0, right: 0, width: 400, x: 0, y: 12, toJSON: () => ({}) });
    vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 600, height: 600, left: 0, right: 800, width: 800, x: 0, y: 0, toJSON: () => ({}) });
    workspace.append(stack);
    render(<AskExperience {...props(await drafted())} />);
    expect(bar().style.bottom).toBe('var(--canvas-draft-bottom, 12px)');
    await act(async () => { stack.remove(); await Promise.resolve(); });
    expect(bar().style.bottom).toBe('var(--canvas-draft-bottom, 12px)');
    expect(bar().style.transform).toBe('');
  });
});

describe('ux-askstrengthdose: the dose track', () => {
  const dose = () => within(bar()).getByRole('slider');
  const trackSvg = () => dose().querySelector<SVGSVGElement>(':scope > div > svg')!;
  const pointer = (type: string, clientX: number) => act(() => { dose().dispatchEvent(new MouseEvent(type, { clientX, bubbles: true })); });
  const stillQuery = (reduce: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    matches: reduce && query.includes('reduce'), media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(() => false) }) as unknown as MediaQueryList);

  it('is a drawn track, not the generic slider: a notch at 100 and a spark thumb, with the slider semantics intact', async () => {
    const { askStrengthFromFraction } = await import('./AskStrength');
    render(<AskExperience {...props(await drafted())} />);
    await screen.findByRole('slider');
    expect(dose().getAttribute('data-ask-dose')).toBe('true');
    expect(dose().querySelector('[data-ask-dose-detent]')).not.toBeNull();
    expect(dose().querySelector('[data-ask-dose-thumb] path')).not.toBeNull();
    for (const [attribute, expected] of [['aria-valuemin', '0'], ['aria-valuemax', '200'], ['aria-valuenow', '100'], ['aria-valuetext', '100%']]) {
      expect(dose().getAttribute(attribute)).toBe(expected);
    }
    // At 100 there is nothing to fill: "as asked" reads as an empty track.
    expect(dose().querySelector('[data-ask-dose-fill]')).toBeNull();
    // The settle rule itself: +-4 of 100 is 100, one point further is not.
    expect([0.48, 0.5, 0.52].map(askStrengthFromFraction)).toEqual([100, 100, 100]);
    expect(askStrengthFromFraction(0.515)).toBe(100);
    expect(askStrengthFromFraction(0.53)).toBe(106);
    expect(askStrengthFromFraction(-1)).toBe(0);
    expect(askStrengthFromFraction(3)).toBe(200);
  });

  it('the fill grows outward from 100: muted to the left for less, full to the right for more, and the spark grows with distance', async () => {
    const { askStrengthThumbScale } = await import('./AskStrength');
    const view = await drafted();
    const rendered = render(<AskExperience {...props(view)} />);
    await screen.findByRole('slider');
    rendered.rerender(<AskExperience {...props({ ...view, viewRevision: 2, strength: { percent: 50 } })} />);
    const less = dose().querySelector('[data-ask-dose-fill]')!;
    expect(less.getAttribute('data-ask-dose-fill')).toBe('less');
    expect(less.getAttribute('x')).toBe('25%'); expect(less.getAttribute('width')).toBe('25%');
    expect(Number(less.getAttribute('fill-opacity'))).toBeLessThan(1);
    rendered.rerender(<AskExperience {...props({ ...view, viewRevision: 3, strength: { percent: 180 } })} />);
    const more = dose().querySelector('[data-ask-dose-fill]')!;
    expect(more.getAttribute('data-ask-dose-fill')).toBe('more');
    expect(more.getAttribute('x')).toBe('50%'); expect(more.getAttribute('width')).toBe('40%');
    expect(Number(more.getAttribute('fill-opacity'))).toBe(1);
    expect(askStrengthThumbScale(100)).toBeLessThan(askStrengthThumbScale(150));
    expect(askStrengthThumbScale(150)).toBeLessThan(askStrengthThumbScale(200));
    expect(askStrengthThumbScale(0)).toBe(askStrengthThumbScale(200));
    expect(dose().querySelector('[data-ask-dose-thumb]')!.getAttribute('data-ask-dose-scale')).toBe(askStrengthThumbScale(180).toString());
  });

  it('a drag sends once per frame, settles onto 100 inside +-4, and sends the final value on release', async () => {
    const view = await drafted();
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props(view, { onInput })} />);
    await screen.findByRole('slider');
    vi.spyOn(trackSvg(), 'getBoundingClientRect').mockReturnValue({ left: 10, right: 210, width: 200, top: 0, bottom: 20, height: 20, x: 10, y: 0, toJSON: () => ({}) });
    pointer('pointerdown', 10 + 150); pointer('pointermove', 10 + 170);
    expect(strengthInputs(onInput)).toEqual([]);
    expect(dose().getAttribute('aria-valuenow')).toBe('170');
    flushFrames();
    expect(strengthInputs(onInput)).toEqual([170]);
    pointer('pointermove', 10 + 103);
    expect(dose().getAttribute('aria-valuenow')).toBe('100');
    pointer('pointerup', 10 + 197);
    expect(strengthInputs(onInput)).toEqual([170, 197]);
    // After release a move does nothing.
    pointer('pointermove', 10 + 20); flushFrames();
    expect(strengthInputs(onInput)).toEqual([170, 197]);
  });

  it('a double-click goes back to 100, and a cancelled drag keeps the last value seen, not where the cancel says it was', async () => {
    const view = await drafted();
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    render(<AskExperience {...props(view, { onInput })} />);
    await screen.findByRole('slider');
    vi.spyOn(trackSvg(), 'getBoundingClientRect').mockReturnValue({ left: 10, right: 210, width: 200, top: 0, bottom: 20, height: 20, x: 10, y: 0, toJSON: () => ({}) });
    pointer('pointerdown', 10 + 150); pointer('pointermove', 10 + 160);
    pointer('pointercancel', 0);
    expect(strengthInputs(onInput)).toEqual([160]);
    fireEvent.doubleClick(dose());
    expect(dose().getAttribute('aria-valuenow')).toBe('100');
    expect(strengthInputs(onInput).at(-1)).toBe(100);
  });

  it('a pending value carries a slow sheen; reduced motion keeps everything still', async () => {
    const view = await drafted();
    const rendered = render(<AskExperience {...props(view)} />);
    await screen.findByRole('slider');
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    expect(dose().querySelector('[data-ask-dose-sheen]')).not.toBeNull();
    expect(dose().querySelector('animateTransform')).not.toBeNull();
    // Landed: the sheen goes.
    rendered.rerender(<AskExperience {...props({ ...view, viewRevision: 2, strength: { percent: 125 } })} />);
    expect(dose().querySelector('[data-ask-dose-sheen]')).toBeNull();
    cleanup();
    stillQuery(true);
    render(<AskExperience {...props(view)} />);
    await screen.findByRole('slider');
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    expect(dose().querySelector('[data-ask-dose-sheen]')).toBeNull();
    expect(dose().querySelector('animate, animateTransform')).toBeNull();
    const thumb = dose().querySelector<SVGGElement>('[data-ask-dose-thumb]')!;
    expect(thumb.getAttribute('data-ask-dose-scale')).toBe('1');
    expect(thumb.style.transition).toBe('none');
  });
});
