// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import type { AskBeforeImage, AskMessage, AskPhotoPorts } from './askPresentationTypes';
import '@/ui/automation/agentRun/creative/partner/testing/askLateModules';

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

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState(initialEditor)); });

describe('the device draft stack on the photo', () => {

  it('a late press on the pill reaches neither Keep nor Discard on the draft bar that comes back in its place', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn();
    const onInput = vi.fn();
    const bar = (name: string) => document.querySelector<HTMLButtonElement>(`[data-ask-result-part="${name}"]`)!;
    const mounted = render(<AskExperience {...props(checked, { onKeep, onInput })} />);
    await waitFor(() => expect(chips().length).toBeGreaterThan(0));
    // The first draft took nothing's place: its Keep is ready at once.
    expect(bar('keep').getAttribute('aria-disabled')).not.toBe('true');
    const kept: CreativeAssignmentViewV1 = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null, publication: 'committed', decision: null };
    mounted.rerender(<AskExperience {...props(kept, { onKeep, onInput, keptUndo: { available: true, onUndo: vi.fn() } })} />);
    await waitFor(() => expect(pill()?.dataset['askKeptPill']).toBe('kept'));
    mounted.rerender(<AskExperience {...props(checked, { onKeep, onInput })} />);
    await waitFor(() => expect(bar('keep').getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(bar('keep'));
    fireEvent.click(bar('discard'));
    expect(onKeep).not.toHaveBeenCalled();
    expect(onInput).not.toHaveBeenCalled();
    await passSwapHold();
    fireEvent.click(bar('keep'));
    expect(onKeep).toHaveBeenCalledTimes(1);
  });
});
