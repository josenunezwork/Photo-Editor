// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentRegionFixtureV1, creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentOperationV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_DRAFT_PARTS_COPY } from './askDraftPartsCopy';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';
import { ASK_REFINE_ROW_COPY } from './askRefineRowCopy';
import type { AskBeforeImage, AskMessage, AskPhotoPorts } from './askPresentationTypes';

// The device draft's stack on the photo, assembled through AskExperience itself (not AskDraftBar with hand-fed props):
// the refine row over the bar, and the pill that takes the bar's seat after Keep or Discard.

let workspace: HTMLDivElement;
const initialEditor = useEditorStore.getState();
const asked: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'Make it warmer', requestOrdinal: 1, replyDrafted: true }];

function beforeImage(): AskBeforeImage {
  return { image: { close: vi.fn() } as unknown as ImageBitmap, width: 9, height: 5, placement: { left: 10, top: 20, width: 90, height: 50 }, isCurrent: () => true };
}
function ports(): AskPhotoPorts {
  return { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => beforeImage()) };
}
function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages: asked, photo: ports(), ...overrides };
}
const chips = () => [...workspace.querySelectorAll<HTMLButtonElement>('[data-ask-refine-kind]')];
const pill = () => workspace.querySelector<HTMLElement>('[data-ask-kept-pill]');
const button = (name: string) => [...workspace.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === name);

async function draftView(
  operations: readonly CreativeAssignmentOperationV1[],
  regions: readonly CreativeAssignmentRegionV1[] = [],
  overrides: Partial<CreativeAssignmentViewV1> = {},
): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const source = creativeAssignmentSourceFixtureV1();
  const draft = await createCreativeAssignmentDraftV1({
    assignmentId: 'assignment-1',
    branchId: 'branch-1',
    parentBranchId: null,
    intentRevision: 1,
    graph: {
      version: 'creative-assignment-graph-v1',
      sourceDigest: source.sourceDigest,
      operations,
      regions,
      protection: null,
    },
  });
  if (!draft) throw new Error('Invalid Creative Partner test draft.');
  const displayedFrame = { ...checked.displayedFrame!, branchId: draft.branchId, graphDigest: draft.graphDigest };
  return {
    ...checked,
    currentDraft: draft,
    retainedDrafts: [draft],
    displayedFrame,
    publicationReview: { ...checked.publicationReview!, branchId: draft.branchId, graphDigest: draft.graphDigest, finalFrameId: displayedFrame.frameId },
    ...overrides,
  };
}

async function flushTicks(count = 4) {
  for (let i = 0; i < count; i += 1) await act(async () => {});
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState(initialEditor)); });

describe('the device draft stack on the photo', () => {
  it('draws the refine row over the bar, and a chip changes this draft through the box', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    render(<AskExperience {...props(checked, { onInput })} />);
    await waitFor(() => expect(chips().length).toBeGreaterThan(0));
    // No device correction can be scoped to a mark yet, and at the asked amount one more try would repeat the draft.
    expect(chips().map(chip => chip.dataset['askRefineKind'])).toEqual(['less', 'more']);
    fireEvent.click(chips()[0]!);
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: ASK_REFINE_ROW_COPY.lessText }));
  });

  it('settles into "Kept · Undo" after Keep, and Undo is the host’s', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onUndo = vi.fn();
    const mounted = render(<AskExperience {...props(checked)} />);
    await waitFor(() => expect(chips().length).toBeGreaterThan(0));
    const kept: CreativeAssignmentViewV1 = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null, publication: 'committed', decision: null };
    mounted.rerender(<AskExperience {...props(kept, { keptUndo: { available: true, onUndo } })} />);
    await waitFor(() => expect(pill()?.dataset['askKeptPill']).toBe('kept'));
    fireEvent.click(button(ASK_KEPT_PILL_COPY.undo)!);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('settles into "Discarded · Bring back" after Discard, and Bring back is the host’s', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onBringBack = vi.fn();
    const mounted = render(<AskExperience {...props(checked)} />);
    await waitFor(() => expect(chips().length).toBeGreaterThan(0));
    const gone: CreativeAssignmentViewV1 = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null, presentation: 'live-document' };
    mounted.rerender(<AskExperience {...props(gone, { messages: [{ ...asked[0]!, discarded: true }], discardedDraft: { onBringBack } })} />);
    await waitFor(() => expect(pill()?.dataset['askKeptPill']).toBe('discarded'));
    fireEvent.click(button(ASK_KEPT_PILL_COPY.bringBack)!);
    expect(onBringBack).toHaveBeenCalledTimes(1);
  });

  it('shows no pill for a Keep it did not see happen on the bar', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const kept: CreativeAssignmentViewV1 = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null, publication: 'committed', decision: null };
    render(<AskExperience {...props(kept, { keptUndo: { available: true, onUndo: vi.fn() } })} />);
    await flushTicks();
    expect(pill()).toBeNull();
  });

  it('omits the floating refine row when the bar already has the strength slider (at 100% and off 100%), and keeps multi-part withdrawal working', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onInput = vi.fn();
    const onUndo = vi.fn();
    const withStrength = (percent: number): CreativeAssignmentViewV1 => ({
      ...checked,
      strength: { percent },
      actions: { ...checked.actions, 'set-strength': { enabled: true } },
    });
    const mounted = render(<AskExperience {...props(withStrength(100), { onInput })} />);
    await waitFor(() => expect(workspace.querySelector('[data-ask-draft-bar="true"]')).not.toBeNull());
    await flushTicks();

    expect(chips()).toEqual([]);
    expect(workspace.querySelector('[data-ask-refine-row]')).toBeNull();
    expect(workspace.querySelector('[data-ask-result-stack]')).toBeNull();
    expect(workspace.querySelector('[data-ask-strength-seat="true"]')).not.toBeNull();

    const removeNewest = workspace.querySelector<HTMLButtonElement>('[data-ask-draft-bar="true"] [data-ask-result-part-remove]');
    expect(removeNewest).not.toBeNull();
    fireEvent.click(removeNewest!);
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ text: ASK_DRAFT_PARTS_COPY.withdrawNewestWords }));

    mounted.rerender(<AskExperience {...props(withStrength(150), { onInput })} />);
    await flushTicks();
    expect(chips()).toEqual([]);

    mounted.rerender(<AskExperience {...props(withStrength(0), { onInput })} />);
    await flushTicks();
    expect(chips()).toEqual([]);

    const kept: CreativeAssignmentViewV1 = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null, publication: 'committed', decision: null, strength: null };
    mounted.rerender(<AskExperience {...props(kept, { keptUndo: { available: true, onUndo } })} />);
    await waitFor(() => expect(pill()?.dataset['askKeptPill']).toBe('kept'));
  });

  it('omits the floating refine row on a pure straighten draft whose bar already has the −/+ angle control', async () => {
    const view = await draftView(
      [{ instanceId: 'op-straighten', scope: { kind: 'whole-photo' }, kind: 'straighten', angleMillidegrees: 2100 }],
      [],
      { strength: null },
    );
    render(<AskExperience {...props(view)} />);
    await waitFor(() => expect(workspace.querySelector('[data-ask-draft-bar="true"]')).not.toBeNull());
    await flushTicks();

    expect(chips()).toEqual([]);
    expect(workspace.querySelector('[data-ask-refine-row]')).toBeNull();
    expect(workspace.querySelector('[data-ask-result-stack]')).toBeNull();
    expect(workspace.querySelector('[data-ask-strength-seat="true"]')).not.toBeNull();
  });

  it('omits the floating refine row on pure non-steerable toggles (invert and layer-from-area)', async () => {
    const invertView = await draftView(
      [{ instanceId: 'op-invert', scope: { kind: 'whole-photo' }, kind: 'invert', enabled: true }],
      [],
      { strength: null },
    );
    const mounted = render(<AskExperience {...props(invertView)} />);
    await waitFor(() => expect(workspace.querySelector('[data-ask-draft-bar="true"]')).not.toBeNull());
    await flushTicks();

    expect(chips()).toEqual([]);
    expect(workspace.querySelector('[data-ask-refine-row]')).toBeNull();

    const layerView = await draftView(
      [{ instanceId: 'op-layer', scope: { kind: 'region', regionId: 'region-1' }, kind: 'layer-from-area', cut: 1 }],
      [creativeAssignmentRegionFixtureV1()],
      { strength: null },
    );
    mounted.rerender(<AskExperience {...props(layerView)} />);
    await flushTicks();

    expect(chips()).toEqual([]);
    expect(workspace.querySelector('[data-ask-refine-row]')).toBeNull();
  });

  it('keeps Less and More (without Try again) when the slider scales an earlier look and the newest change is steerable geometry', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const exposureOp: CreativeAssignmentOperationV1 = { instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 };
    const strength = { percent: 125, earlierLook: 'Brighter, +0.35 EV.' };
    const actions = { ...checked.actions, 'set-strength': { enabled: true as const } };

    const geometryView = await draftView(
      [exposureOp, { instanceId: 'op-straighten', scope: { kind: 'whole-photo' }, kind: 'straighten', angleMillidegrees: 2100 }],
      [],
      { strength, actions },
    );
    const mounted = render(<AskExperience {...props(geometryView)} />);
    await waitFor(() => expect(chips().map(chip => chip.dataset['askRefineKind'])).toEqual(['less', 'more']));
    expect(workspace.querySelector('[data-ask-refine-kind="try-again"]')).toBeNull();

    const toggleView = await draftView(
      [exposureOp, { instanceId: 'op-invert', scope: { kind: 'whole-photo' }, kind: 'invert', enabled: true }],
      [],
      { strength, actions },
    );
    mounted.rerender(<AskExperience {...props(toggleView)} />);
    await flushTicks();

    expect(chips()).toEqual([]);
  });
});
