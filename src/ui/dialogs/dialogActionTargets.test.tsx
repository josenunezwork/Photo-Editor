// @vitest-environment jsdom
//
// The 44px dialog-action floor, proven on the dialogs that were still spelling
// their own `h-8`.
//
// `src/ui/primitives/dialogLayout.tsx` has shipped `DIALOG_CANCEL_BUTTON_CLASS`
// and `DIALOG_SUBMIT_BUTTON_CLASS` since the round that raised the floor, and
// until now NOTHING outside their own unit test imported them: the round reached
// only the four footers it edited by hand, and nineteen further actions stayed
// byte-identical to the constants except for saying `h-8`. These cases render
// the dialogs and read the class off the button, so a site that drifts back to a
// hand-rolled height is caught at the DOM rather than at the constant.
//
// Every assertion checks all three halves of the rule. `min-h-8` alone is a
// substring of `md:min-h-8`, and the viewport half alone was defeated by the
// device it exists for: a tablet in landscape is a coarse pointer at desktop
// width, so `[@media(pointer:coarse)]:min-h-11` is what keeps the target there.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useHistoryRecipeWorkflow } from '@/ui/panels/useHistoryRecipeWorkflow';
import { HISTORY_RECORDER_COPY } from '@/ui/panels/history-recorder-lazy/historyRecorderCopy';
import { HistoryRecipeRecorderDialog } from '@/ui/panels/HistoryRecipeRecorderDialog';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectArchiveResultDialog } from '@/ui/projects/ProjectArchiveResultDialog';
import { ProjectRejectRemovalResultDialog } from '@/ui/projects/ProjectRejectRemovalResultDialog';

import { CloseDocumentDialog } from './CloseDocumentDialog';
import { EditorHandoffFallbackDialog } from './EditorHandoffFallbackDialog';
import { RecentFilesDialog } from './RecentFilesDialog';
import { ShortcutsDialog } from './ShortcutsDialog';

// Radix measures its own tooltip/scroll chrome; jsdom ships no ResizeObserver.

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function HistoryRecorderHarness() {
  const workflow = useHistoryRecipeWorkflow();
  return <>
    <button onClick={(event) => workflow.begin(event.currentTarget)} type="button">Review history</button>
    {workflow.review ? <HistoryRecipeRecorderDialog workflow={workflow} /> : null}
  </>;
}

/**
 * A height utility under any variant prefix: `[@media(pointer:coarse)]:h-11`
 * is one, `md:min-h-8` is not.
 */
const HEIGHT_UTILITY = /^(?:.*:)?h-/u;

/**
 * The height utilities on the `SearchInput` frame a dialog rendered, in source
 * order. The primitive is the only author of both: a dialog that passes its own
 * through `className` appends a third, which reads in review as a per-dialog
 * floor and drifts the moment the primitive's own floor moves.
 */
function searchFrameHeights(name: string): string[] {
  const frame = screen.getByRole('searchbox', { name }).closest('label');

  expect(frame).not.toBeNull();

  return (frame?.className ?? '').split(/\s+/u).filter((token) => HEIGHT_UTILITY.test(token));
}

function expectPressableByEveryHand(names: readonly string[]): void {
  for (const name of names) {
    const action = screen.getByRole('button', { name });

    expect(action.className).toContain('min-h-11');
    expect(action.className).toContain('md:min-h-8');
    expect(action.className).toContain('[@media(pointer:coarse)]:min-h-11');
    // A fixed height would win the cascade and clip the taller row back to 32px.
    expect(action.className).not.toMatch(/(^| )h-8( |$)/u);
  }
}

describe('dialog actions reach the 44px floor on every device', () => {
  it('gives Open Recent its three actions at a pressable size', () => {
    // Clear Recent renders only with something to clear.
    render(
      <TooltipProvider>
        <RecentFilesDialog
          entries={[{ id: 'recent-1', kind: 'image', name: 'Beach.jpg', timestamp: 1_600_000_000_000 }]}
          onClear={vi.fn()}
          onOpenChange={vi.fn()}
          onOpenFile={vi.fn()}
          onPickFile={vi.fn()}
          open
        />
      </TooltipProvider>,
    );

    expectPressableByEveryHand(['Clear Recent', 'Close', 'Open…']);
  });

  // Both rows were hand-rolled: an `h-8` frame around a 24px field, the
  // shortest in any dialog, sitting beside a 44px Clear Recent on the touch
  // tablet. They are the `SearchInput` primitive now, so the floor is ITS —
  // these two cases read it off the rendered frame and prove neither dialog
  // spells a height of its own, which is what the swap bought.
  it('gives Open Recent\'s search row the primitive\'s coarse floor and no height of its own', () => {
    render(
      <TooltipProvider>
        <RecentFilesDialog
          entries={[{ id: 'recent-1', kind: 'image', name: 'Beach.jpg', timestamp: 1_600_000_000_000 }]}
          onClear={vi.fn()}
          onOpenChange={vi.fn()}
          onOpenFile={vi.fn()}
          onPickFile={vi.fn()}
          open
        />
      </TooltipProvider>,
    );

    expect(searchFrameHeights('Search recent files')).toEqual(['h-7', '[@media(pointer:coarse)]:h-11']);
  });

  it('gives Keyboard Shortcuts\' search row the primitive\'s coarse floor and no height of its own', () => {
    render(
      <TooltipProvider>
        <ShortcutsDialog onOpenChange={vi.fn()} open />
      </TooltipProvider>,
    );

    expect(searchFrameHeights('Search keyboard shortcuts')).toEqual(['h-7', '[@media(pointer:coarse)]:h-11']);
  });

  it('gives the editor handoff pack its three actions at a pressable size', () => {
    render(
      <TooltipProvider>
        <EditorHandoffFallbackDialog
          onCopyAgain={vi.fn()}
          onDownload={vi.fn()}
          onOpenChange={vi.fn()}
          open
          text="A handoff pack."
        />
      </TooltipProvider>,
    );

    expectPressableByEveryHand(['Close', 'Save Text', 'Copy Again']);
  });

  it('gives the archive result dialog both actions at a pressable size', () => {
    render(
      <TooltipProvider>
        <ProjectArchiveResultDialog
          actionLabel="Archive Anyway"
          excluded={[{ reason: 'Its original file is no longer readable.', title: 'Beach.jpg' }]}
          includedCount={3}
          onAction={vi.fn()}
          onOpenChange={vi.fn()}
          open
          title="Archive Project"
        />
      </TooltipProvider>,
    );

    expectPressableByEveryHand(['Cancel', 'Archive Anyway']);
  });

  it('gives the reject-removal result dialog its only action at a pressable size', () => {
    render(
      <TooltipProvider>
        <ProjectRejectRemovalResultDialog
          onOpenChange={vi.fn()}
          open
          result={{ attempted: 2, failed: [], removed: 2 }}
        />
      </TooltipProvider>,
    );

    expectPressableByEveryHand(['Close']);
  });

  it('gives the history recipe recorder both actions at a pressable size', () => {
    useEditorStore.getState().setDocument(createBlankDocument(2, 2));
    useEditorStore.getState().setHubOpen(false);
    useEditorStore.getState().setLayerOpacity(useEditorStore.getState().activeLayerId!, 0.5);
    render(
      <TooltipProvider>
        <HistoryRecorderHarness />
      </TooltipProvider>,
    );

    const opener = screen.getByRole('button', { name: 'Review history' });
    const rect = new DOMRect(0, 0, 100, 30);
    vi.spyOn(opener, 'getClientRects').mockReturnValue(Object.assign([rect], { item: (index: number) => index === 0 ? rect : null }));
    fireEvent.click(opener);

    expectPressableByEveryHand([HISTORY_RECORDER_COPY.close, HISTORY_RECORDER_COPY.save]);
  });

  it('keeps Close Document on the floor the coarse pointer needs', () => {
    // The three inline copies of the height pair here predate the shared
    // constant; its own suite pins the viewport halves, so this case pins the
    // half a tablet at desktop width depends on.
    render(<CloseDocumentDialog request={{ canSave: true, resolve: vi.fn(), title: 'Untitled' }} />);

    expectPressableByEveryHand(['Cancel', 'Save and Close', 'Close without saving']);
  });
});
