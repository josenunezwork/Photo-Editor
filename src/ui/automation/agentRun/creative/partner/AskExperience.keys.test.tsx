// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import type { AskBeforeImage, AskMessage, AskPhotoPorts } from './askPresentationTypes';

let workspace: HTMLDivElement;
const initialEditor = useEditorStore.getState();
const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'Make it warmer', requestOrdinal: 1 }];

function beforeImage(): AskBeforeImage {
  return { image: { close: vi.fn() } as unknown as ImageBitmap, width: 9, height: 5, placement: { left: 10, top: 20, width: 90, height: 50 }, isCurrent: () => true };
}
function ports(overrides: Partial<AskPhotoPorts> = {}): AskPhotoPorts {
  return { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => beforeImage()), ...overrides };
}
function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, photo: ports(), ...overrides };
}

const bar = () => workspace.querySelector<HTMLElement>('[data-ask-draft-bar="true"]')!;
const composer = () => document.querySelector<HTMLTextAreaElement>('[data-ask-composer="true"]')!;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  // More Options' view switcher, Latest Request and Keys list are Pro's; Essentials keeps three rows (options test).
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo'), experienceMode: 'pro' }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState(initialEditor)); });

function EditorKeymap({ toggleShortcuts = vi.fn() }: { toggleShortcuts?: () => void } = {}) {
  useGlobalKeymap(null, {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts,
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    openMergeDown: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  });
  return null;
}

describe('editor commands during Ask review', () => {
  it.each(['photo draft', 'progressive preview', 'set review'] as const)('protects the underlying document from column controls during %s', async review => {
    const editor = useEditorStore.getState();
    const source = createBlankDocument(9, 5, 'Photo');
    act(() => {
      editor.setDocument(source);
      editor.setLayerName(source.activeLayerId!, 'Renamed');
      useEditorStore.setState({ hubOpen: false });
    });
    const before = useEditorStore.getState();
    expect(before.history.undoStack).toHaveLength(1);
    const idle = creativeAssignmentViewFixtureV1();
    const draft = review === 'photo draft' ? await creativeAssignmentCheckedViewFixtureV1() : idle;
    const progressive = review === 'progressive preview'
      ? { displayId: 'display-1', branchId: 'branch-1', graphDigest: 'draft' } : null;
    const ask = (reviewing: boolean) => <>
      <EditorKeymap />
      <AskExperience {...props(reviewing ? draft : idle, {
        progressive: reviewing ? progressive : null,
        setReviewOpen: reviewing && review === 'set review',
      })} />
    </>;
    const rendered = render(ask(true));
    if (review !== 'set review') expect(bar()).not.toBeNull();
    const control = screen.getByText(ASK_COPY.moreOptions).closest('summary')!;
    control.focus();
    expect(document.activeElement).toBe(control);

    const unclaimed = ['z', 'j', 'i', 't'].map(key => fireEvent.keyDown(control, { key, metaKey: true }));
    expect(unclaimed).toEqual([true, true, true, true]);
    const after = useEditorStore.getState();
    expect(after.document).toBe(before.document);
    expect(after.history).toBe(before.history);
    expect(after.activeTool).toBe(before.activeTool);

    rendered.rerender(ask(false));
    expect(document.activeElement).toBe(control);
    expect(fireEvent.keyDown(control, { key: 'z', ctrlKey: true })).toBe(false);
    expect(useEditorStore.getState().document?.layers[0]?.name).toBe(source.layers[0]?.name);
  });
});

describe('Ask review keys', () => {
  it('submitting a Keep confirmation uses the displayed review and leaves ordinary requests in the planner', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn();
    const onInput = vi.fn();
    const renderWords = (text: string) => <AskExperience {...props(checked, {
      onKeep, onInput, draft: { text, context: checked.inputContext },
    })} />;
    const rendered = render(renderWords('keep it warm'));
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true });
    expect(onInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'keep it warm' }));
    expect(onKeep).not.toHaveBeenCalled();
    rendered.rerender(renderWords('keep it'));
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true });
    expect(onKeep).toHaveBeenCalledExactlyOnceWith(checked.publicationReview);
    expect(onInput).toHaveBeenCalledTimes(1);
  });

  it('cannot Keep by typing while an audition covers the reviewed draft', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn(), onInput = vi.fn();
    render(<AskExperience {...props(checked, {
      onKeep, onInput, photo: ports({ auditioning: true }), draft: { text: 'Keep it.', context: checked.inputContext },
    })} />);
    fireEvent.keyDown(composer(), { key: 'Enter', ctrlKey: true });
    expect(onKeep).not.toHaveBeenCalled();
    expect(onInput).not.toHaveBeenCalled();
  });
});
