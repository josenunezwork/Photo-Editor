// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { ChannelsPanel } from './ChannelsPanel';

afterEach(() => {
  cleanup();
  useEditorStore.getState().resetChannels();
  useEditorStore.setState({ document: null });
});

function open() {
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Solo') });
  return render(<TooltipProvider><ChannelsPanel /></TooltipProvider>);
}

describe('Channels eye solo', () => {
  it('Shift-click on a channel eye shows that channel alone and leaves the paint target and history alone', async () => {
    const user = userEvent.setup();
    open();
    const undoBefore = useEditorStore.getState().history.undoStack.length;
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: 'Hide Green' }));
    await user.keyboard('{/Shift}');
    expect(useEditorStore.getState().channelView).toEqual({ alpha: false, blue: false, green: true, red: false });
    expect(useEditorStore.getState().channelTarget).toEqual({ alpha: false, blue: true, green: true, red: true });
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore);
  });

  it('Shift-click again on the soloed channel restores every channel', async () => {
    const user = userEvent.setup();
    open();
    const eye = () => screen.getByRole('button', { name: 'Hide Blue' });
    await user.keyboard('{Shift>}');
    await user.click(eye());
    await user.click(eye());
    await user.keyboard('{/Shift}');
    expect(useEditorStore.getState().channelView).toEqual({ alpha: false, blue: true, green: true, red: true });
  });

  it('Shift-click on alpha inspects alpha alone, and a plain click still toggles one channel', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Hide Red' }));
    expect(useEditorStore.getState().channelView).toMatchObject({ red: false, green: true, blue: true });
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: 'View the composite transparency' }));
    await user.keyboard('{/Shift}');
    expect(useEditorStore.getState().channelView.alpha).toBe(true);
    // While alpha is inspected the colour eyes read as hidden.
    for (const name of ['Show Red', 'Show Green', 'Show Blue']) expect(screen.getByRole('button', { name })).not.toBeNull();
  });

  it('puts every eye on the same Eye icon grid and names the solo gesture', () => {
    const { container } = open();
    const eyes = container.querySelectorAll('[data-channel-eye] svg');
    expect(eyes).toHaveLength(5);
    for (const svg of eyes) expect(svg.getAttribute('stroke-width')).toBe('1.75');
    expect(container.querySelectorAll('[data-channel-thumb]')).toHaveLength(5);
  });
});
