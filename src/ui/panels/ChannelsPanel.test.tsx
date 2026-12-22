// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { TOOL_LABELS, toolsInFamily } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { ChannelsPanel } from './ChannelsPanel';
import { CHANNEL_RESTRICTION_INFO } from './channelRestrictionCopy';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';

afterEach(() => {
  cleanup();
  useEditorStore.getState().resetChannels();
  useEditorStore.setState({ document: null });
});

function renderPanel() {
  return render(<TooltipProvider><ChannelsPanel /></TooltipProvider>);
}

describe('ChannelsPanel', () => {
  it('explains itself instead of showing five inert rows when no document is open', () => {
    renderPanel();

    expect(screen.getByText(FIRST_RUN_EMPTY_COPY.channelsPhotoBody)).not.toBeNull();
    // A disabled button cannot raise its tooltip, so the disabled rows carried no explanation at
    // all — and they sat in the tab order. Both are gone.
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText(/Painting changes/)).toBeNull();
  });

  it('shows the rows and drops the precondition sentence once a document is open', () => {
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    renderPanel();

    expect(screen.queryByText(FIRST_RUN_EMPTY_COPY.channelsPhotoBody)).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'Show every channel and paint without restriction' })).not.toBeNull();
    // Unrestricted painting is the ordinary case and needs no sentence.
    expect(screen.queryByText(/Painting changes/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Which tools follow these channels' })).toBeNull();
  });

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

  it('names both sides of the paint restriction in one short paragraph behind the info button', async () => {
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    const { container } = renderPanel();

    // Layout only: the summary stays, the sentence waits behind the Info button.
    expect(container.textContent).not.toContain(CHANNEL_RESTRICTION_INFO);
    act(() => useEditorStore.getState().selectChannelRow('red'));
    expect(screen.getByText('Painting changes Red only.')).not.toBeNull();
    expect(container.textContent).not.toContain(CHANNEL_RESTRICTION_INFO);

    screen.getByRole('button', { name: 'Which tools follow these channels' }).focus();
    const hits = await screen.findAllByText((text) => text.includes(CHANNEL_RESTRICTION_INFO));
    expect(hits.length).toBeGreaterThan(0);
    // One paragraph: the whole sentence is the text of a single <p>, not split across two.
    expect(hits.some((el) => el.tagName === 'P' && el.textContent === CHANNEL_RESTRICTION_INFO)).toBe(true);

    for (const id of [...toolsInFamily('channel-restricted'), ...toolsInFamily('channel-unrestricted')]) {
      expect(CHANNEL_RESTRICTION_INFO, `${id} is missing from the restriction sentence`)
        .toContain(TOOL_LABELS[id]);
    }

    // The shipped defect this guards: Gradient rewrote every channel while the panel promised a
    // restricted stroke. It is named on the side that comes after the restricted list.
    expect(toolsInFamily('channel-restricted')).not.toContain('gradient');
    expect(CHANNEL_RESTRICTION_INFO.indexOf(TOOL_LABELS.gradient))
      .toBeGreaterThan(CHANNEL_RESTRICTION_INFO.indexOf(TOOL_LABELS.brush));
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
});
