// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { selectFromChannel } from './channelSelection';
import { ChannelsPanel } from './ChannelsPanel';
import { CHANNEL_RESTRICTION_INFO } from './channelRestrictionCopy';

afterEach(() => {
  cleanup();
  useEditorStore.getState().resetChannels();
  useEditorStore.setState({ document: null });
});

function renderPanel() {
  return render(<CanvasActionsProvider><TooltipProvider><ChannelsPanel /></TooltipProvider></CanvasActionsProvider>);
}

describe('ChannelsPanel', () => {

  it('is one Tab stop whose arrows move between channels and their eyes without changing either', async () => {
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    const user = userEvent.setup();
    renderPanel();
    const list = screen.getByRole('list', { name: 'Channels' });
    expect([...list.querySelectorAll('button')].filter((button) => button.tabIndex === 0)).toHaveLength(1);

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show every channel and paint without restriction' }));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'View Red and restrict painting to it' }));
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hide Red' }));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show transparency' }));
    expect(useEditorStore.getState().channelTarget).toEqual({ red: true, green: true, blue: true, alpha: false });
    await user.keyboard('{Home}{ArrowDown}{Enter}');
    expect(useEditorStore.getState().channelView.red).toBe(false);
    expect([...list.querySelectorAll('button')].filter((button) => button.tabIndex === 0)).toEqual([document.activeElement]);
  });

  it('keeps the paint restriction when the composite eyeball restores the full-colour view', async () => {
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'View Red and restrict painting to it' }));
    expect(screen.getByText(/Painting changes Red only\./)).not.toBeNull();

    // The eyeball column is visibility alone: after it the canvas is back in colour and the brush
    // is still restricted to Red.
    await user.click(screen.getByRole('button', { name: 'Show every channel' }));

    expect(screen.getByText(/Painting changes Red only\./)).not.toBeNull();
    expect(useEditorStore.getState().channelTarget).toEqual({ alpha: false, blue: false, green: false, red: true });
    expect(useEditorStore.getState().channelView).toEqual({ alpha: false, blue: true, green: true, red: true });
    expect(
      screen.getByRole('button', { name: 'View Red and restrict painting to it' }).getAttribute('aria-current'),
    ).toBe('true');
  });

  it('keeps the restriction copy out of the empty state, which has no strokes to restrict', () => {
    const { container } = renderPanel();

    expect(container.textContent).not.toContain(CHANNEL_RESTRICTION_INFO);
  });

  it('still releases the restriction when the composite ROW is clicked', async () => {
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'View Red and restrict painting to it' }));
    await user.click(screen.getByRole('button', { name: 'Show every channel and paint without restriction' }));

    expect(screen.queryByText(/Painting changes/)).toBeNull();
    expect(useEditorStore.getState().channelTarget).toMatchObject({ blue: true, green: true, red: true });
  });

  it('loads a channel as a selection as strong as the channel is light, in one step that Undo takes back', async () => {
    const document = createBlankDocument(2, 1, 'Channels');
    const bridge = useEditorStore.getState().resourceBridge;
    useEditorStore.setState({
      document,
      resourceBridge: {
        captureCompositeSampleAsync: () => Promise.resolve({ width: 2, height: 1, data: new Uint8Array([255, 51, 0, 255, 255, 255, 0, 102]) }),
      } as unknown as NonNullable<typeof bridge>,
    });
    const steps = useEditorStore.getState().history.undoStack.length;

    expect(await selectFromChannel('green', 'replace')).toBe('applied');
    const { data } = useEditorStore.getState().document!.selection!;
    expect(data[0]).toBeCloseTo(0.2, 5);
    expect(data[1]).toBeCloseTo(0.4, 5);
    expect(await selectFromChannel('blue', 'replace')).toBe('empty');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(steps + 1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.selection).toBeNull();
    useEditorStore.setState({ resourceBridge: bridge });
  });
});
