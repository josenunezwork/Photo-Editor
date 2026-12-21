// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, type CanvasActions, useCanvasActionsRegistry } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { ColorPanel, COLOR_PANEL_MASK_NOTE } from './ColorPanel';
import { COLOR_ENTRY_COPY } from './color/colorEntryCopy';

function ActionsRegistrar({ children }: { children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions({ showToast: () => undefined, captureImagePalette: async () => null } as unknown as CanvasActions);
    return () => setActions(null);
  }, [setActions]);
  return <>{children}</>;
}

function renderPanel() {
  render(<CanvasActionsProvider><ActionsRegistrar><TooltipProvider><ColorPanel /></TooltipProvider></ActionsRegistrar></CanvasActionsProvider>);
}

function enterMask() {
  const document = createBlankDocument(32, 32, 'Mask');
  document.layers[0]!.hasMask = true;
  useEditorStore.setState({ document, activeEditTarget: { kind: 'mask', layerId: document.activeLayerId! }, maskForegroundWhite: false });
}

beforeEach(() => {
  useEditorStore.setState({
    hubOpen: false, experienceMode: 'pro', zenMode: false, showPanels: true,
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: false },
    foregroundColor: '#336699', backgroundColor: '#abcdef', document: null, activeEditTarget: null,
    maskForegroundWhite: false, recentColors: [], savedColors: [], lastPickedColor: null, lastPickedColorContext: null, pinnedColorSamplers: [],
  });
});
afterEach(() => cleanup());

describe('ColorPanel while painting a mask', () => {
  it('confirms a light HEX entry as white, keeps the normal palette, and shows the mask note', async () => {
    enterMask();
    const user = userEvent.setup();
    renderPanel();
    expect(screen.getByText(COLOR_PANEL_MASK_NOTE)).toBeTruthy();
    expect(screen.getAllByLabelText(/^Select foreground color target #000000/i).length).toBeGreaterThan(0);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: /^Foreground HEX color/ });
    for (const typed of ['#eeeeee', '#dddddd']) {
      await user.clear(input);
      await user.type(input, typed);
      await user.keyboard('{Enter}');
      expect(screen.queryByText(COLOR_ENTRY_COPY.unconfirmed)).toBeNull();
      expect(useEditorStore.getState().maskForegroundWhite).toBe(true);
      expect(input.value).toBe('#ffffff');
      expect(screen.getAllByLabelText(/^Select foreground color target #ffffff/i).length).toBeGreaterThan(0);
    }
    expect(useEditorStore.getState().foregroundColor).toBe('#336699');
    expect(useEditorStore.getState().backgroundColor).toBe('#abcdef');
    expect(useEditorStore.getState().recentColors).toEqual([]);
  });

  it('confirms a numeric channel entry against the black and white pair', () => {
    enterMask();
    renderPanel();
    const value = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground value' });
    fireEvent.focus(value);
    fireEvent.change(value, { target: { value: '100' } });
    expect(screen.queryByText(COLOR_ENTRY_COPY.unconfirmed)).toBeNull();
    expect(useEditorStore.getState().maskForegroundWhite).toBe(true);
    fireEvent.change(value, { target: { value: '90' } });
    expect(screen.queryByText(COLOR_ENTRY_COPY.unconfirmed)).toBeNull();
    fireEvent.blur(value);
    expect(screen.queryByText(COLOR_ENTRY_COPY.unconfirmed)).toBeNull();
    expect(useEditorStore.getState().maskForegroundWhite).toBe(true);
    expect(screen.getAllByLabelText(/^Select foreground color target #ffffff/i).length).toBeGreaterThan(0);
    expect(useEditorStore.getState().foregroundColor).toBe('#336699');
    expect(useEditorStore.getState().recentColors).toEqual([]);
  });

  it('shows the normal pair and no note off the mask', () => {
    renderPanel();
    expect(screen.queryByText(COLOR_PANEL_MASK_NOTE)).toBeNull();
    expect(screen.getAllByLabelText(/^Select foreground color target #336699/i).length).toBeGreaterThan(0);
  });
});
