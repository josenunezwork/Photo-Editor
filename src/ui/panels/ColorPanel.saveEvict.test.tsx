// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, SAVED_PALETTE_UNDO_COPY } from '@/lib/shell/savedColors';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, type CanvasActions, useCanvasActionsRegistry } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ColorPanel } from './ColorPanel';

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

function renderPanel(): { showToast: ReturnType<typeof vi.fn> } {
  const actions = { showToast: vi.fn() };
  render(
    <CanvasActionsProvider>
      <ActionsRegistrar actions={actions as unknown as CanvasActions}>
        <TooltipProvider><ColorPanel /></TooltipProvider>
      </ActionsRegistrar>
    </CanvasActionsProvider>,
  );
  return actions;
}

const FULL = Array.from({ length: 24 }, (_, index) => '#' + (index + 1).toString(16).padStart(6, '0'));
const addSavedColor = useEditorStore.getState().addSavedColor;

function seed(savedColors: string[]): void {
  useEditorStore.setState({
    addSavedColor,
    backgroundColor: '#abcdef',
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: false },
    document: null,
    experienceMode: 'pro',
    foregroundColor: '#c0ffee',
    hubOpen: false,
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: [],
    recentColors: [],
    savedColors,
    savedPaletteUndo: null,
    showPanels: true,
    zenMode: false,
  });
}

const saveButton = () => screen.getByRole('button', { name: /^Save active color #C0FFEE/i });
const recentSaveButton = () => screen.getByRole('button', { name: /^Save current foreground color #C0FFEE to saved colors$/i });
const EVICTED_TOAST = 'Saved 1 color; replaced #000018; 24 saved colors now.';

beforeEach(() => seed([]));
afterEach(() => {
  cleanup();
  seed([]);
});

describe('ColorPanel save active color names an evicted saved color', () => {
  it('(a) a full palette toasts the evicted oldest hex and Undo restores all 24', async () => {
    seed(FULL);
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(saveButton());

    expect(useEditorStore.getState().savedColors).toEqual(['#c0ffee', ...FULL.slice(0, 23)]);
    expect(actions.showToast).toHaveBeenCalledTimes(1);
    expect(actions.showToast).toHaveBeenCalledWith(EVICTED_TOAST, 'success');

    const undo = screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label });
    // The rotate-ccw glyph reads as Undo in History; the saved-palette Undo draws the undo arrow.
    expect(undo.querySelector('svg')?.getAttribute('class')).toMatch(/lucide-undo-?2/);
    expect(undo.querySelector('svg')?.getAttribute('class')).not.toMatch(/rotate-ccw/);
    await user.click(undo);
    expect(useEditorStore.getState().savedColors).toEqual(FULL);
  });

  it('(b) a palette with room saves silently', async () => {
    seed(['#110000', '#002200', '#000033']);
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(saveButton());

    expect(useEditorStore.getState().savedColors).toEqual(['#c0ffee', '#110000', '#002200', '#000033']);
    expect(actions.showToast).not.toHaveBeenCalled();
  });

  it('(c) the Recent save-active path reports the eviction the same way', async () => {
    seed(FULL);
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(recentSaveButton());

    expect(useEditorStore.getState().savedColors).toEqual(['#c0ffee', ...FULL.slice(0, 23)]);
    expect(actions.showToast).toHaveBeenCalledTimes(1);
    expect(actions.showToast).toHaveBeenCalledWith(EVICTED_TOAST, 'success');

    await user.click(screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label }));
    expect(useEditorStore.getState().savedColors).toEqual(FULL);
  });

  it('(d) a throwing save keeps the existing error toast', async () => {
    seed(FULL);
    useEditorStore.setState({ addSavedColor: () => { throw new Error('storage'); } });
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(saveButton());

    expect(actions.showToast).toHaveBeenCalledTimes(1);
    expect(actions.showToast).toHaveBeenCalledWith(SAVED_PALETTE_SAVE_UNCONFIRMED_COPY, 'error');
    expect(useEditorStore.getState().savedColors).toEqual(FULL);
  });
});
