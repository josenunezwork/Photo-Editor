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

function renderPanel() {
  return render(<TooltipProvider><ChannelsPanel /></TooltipProvider>);
}

describe('ChannelsPanel', () => {
  it('keeps the paint restriction when the composite eyeball restores the full-colour view', async () => {
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'View Red and restrict painting to it' }));
    expect(screen.getByText(/Strokes write Red only\./)).not.toBeNull();

    // The eyeball column is visibility alone: after it the canvas is back in colour and the brush
    // is still restricted to Red.
    await user.click(screen.getByRole('button', { name: 'Show every channel' }));

    expect(screen.getByText(/Strokes write Red only\./)).not.toBeNull();
    expect(useEditorStore.getState().channelTarget).toEqual({ alpha: false, blue: false, green: false, red: true });
    expect(useEditorStore.getState().channelView).toEqual({ alpha: false, blue: true, green: true, red: true });
    expect(
      screen.getByRole('button', { name: 'View Red and restrict painting to it' }).getAttribute('aria-current'),
    ).toBe('true');
  });

  it('still releases the restriction when the composite ROW is clicked', async () => {
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'View Red and restrict painting to it' }));
    await user.click(screen.getByRole('button', { name: 'Show every channel and paint without restriction' }));

    expect(screen.getByText(/Strokes write every colour channel\./)).not.toBeNull();
  });
});
