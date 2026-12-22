// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ChannelsPanel } from './ChannelsPanel';
import { ColorPanel } from './ColorPanel';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

// IMP54 wrapped these two panels in React.memo so a PanelDock render stops re-rendering
// them. That is only safe while every call site passes ZERO props, and it is only correct
// while each panel still redraws from its own store subscriptions with its parent frozen.
// The renders below never re-render the parent, so a memo that swallowed a subscription
// update — the DocumentTabStrip "froze mid-transition" failure mode this repo already
// shipped once — would leave the stale text in the DOM.
const MEMO_TYPE = Symbol.for('react.memo');

afterEach(() => {
  cleanup();
  act(() => {
    useEditorStore.getState().resetChannels();
  });
  useEditorStore.setState({ document: null, foregroundColor: '#ffffff' });
});

describe('memoized dock panels', () => {
  it('keeps both panels memoized, which is what makes a dock render cheap', () => {
    expect((ChannelsPanel as unknown as { $$typeof?: symbol }).$$typeof).toBe(MEMO_TYPE);
    expect((ColorPanel as unknown as { $$typeof?: symbol }).$$typeof).toBe(MEMO_TYPE);
  });

  it('redraws the Channels panel from its own subscription while the parent never re-renders', () => {
    // The channel rows only render with a document open; without one the panel shows its
    // precondition sentence instead, which has no subscription to swallow.
    useEditorStore.setState({ document: createBlankDocument(8, 8, 'Channels') });
    render(<TooltipProvider><ChannelsPanel /></TooltipProvider>);
    const compositeRow = screen.getByRole('button', {
      name: 'Show every channel and paint without restriction',
    });
    expect(compositeRow.getAttribute('aria-current')).toBe('true');

    act(() => {
      useEditorStore.getState().selectChannelRow('red');
    });

    expect(compositeRow.getAttribute('aria-current')).toBeNull();
    expect(
      screen
        .getByRole('button', { name: 'View Red and restrict painting to it' })
        .getAttribute('aria-current'),
    ).toBe('true');
    expect(screen.getByText(/Painting changes Red only\./)).toBeTruthy();
  });

  it('redraws the Color panel from its own subscription while the parent never re-renders', () => {
    render(
      <CanvasActionsProvider>
        <TooltipProvider><ColorPanel /></TooltipProvider>
      </CanvasActionsProvider>,
    );

    const hexInput = screen.getByRole('textbox', { name: /^Foreground HEX color/ });

    act(() => {
      useEditorStore.getState().setForegroundColor('#123456');
    });

    // The draft input syncs off `activeColor`, so a swallowed subscription update would
    // leave both the field and its accessible name on the previous colour.
    expect((hexInput as HTMLInputElement).value).toBe('#123456');
    expect(hexInput.getAttribute('aria-label')).toBe('Foreground HEX color #123456');
  });
});
