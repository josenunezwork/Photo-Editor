// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubDropOverlay } from './HubDropOverlay';

afterEach(cleanup);

function drag(type: string, files = true, target: EventTarget = window, prevent = false): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types: files ? ['Files'] : ['text/plain'] } });
  if (prevent) event.preventDefault();
  act(() => { target.dispatchEvent(event); });
  return event;
}

describe('Hub whole-window drop overlay', () => {
  it('appears while files are dragged over the window and says what a drop does', () => {
    render(<HubDropOverlay enabled />);
    expect(screen.queryByText(FIRST_RUN_COPY.dropTitle)).toBeNull();
    drag('dragenter');
    expect(screen.getByText(FIRST_RUN_COPY.dropTitle)).toBeTruthy();
    expect(screen.getByText(FIRST_RUN_COPY.dropDetail)).toBeTruthy();
    // One photo opens in the editor, so the title must not promise a project.
    expect(FIRST_RUN_COPY.dropTitle).toBe('Drop photos anywhere');
    drag('dragleave');
    expect(screen.queryByText(FIRST_RUN_COPY.dropTitle)).toBeNull();
  });

  const dragItems = (types: readonly string[]) => {
    const event = new Event('dragenter', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], items: types.map(type => ({ kind: 'file', type })) } });
    act(() => { window.dispatchEvent(event); });
  };

  it.each([
    [['image/jpeg'], 'Drop to open this photo'],
    [['image/jpeg', 'image/png', 'image/webp'], 'Drop to start a project with 3 photos'],
  ])('says the one outcome when the held photos are known: %j', (types, words) => {
    render(<HubDropOverlay enabled />);
    dragItems(types);
    expect(screen.getByRole('status').textContent).toBe(words);
  });

  it.each([[['']], [['image/jpeg', '']], [['image/vnd.adobe.photoshop', 'image/png']], [['image/svg+xml']], [[]]])(
    'names both outcomes when a folder, layered or untyped file is held: %j', (types) => {
      render(<HubDropOverlay enabled />);
      dragItems(types);
      expect(screen.getByRole('status').textContent).toBe(FIRST_RUN_COPY.dropTitle + FIRST_RUN_COPY.dropDetail);
    });

  it('ignores text drags, clears on drop, and stays off when disabled', () => {
    const { rerender } = render(<HubDropOverlay enabled />);
    drag('dragenter', false);
    expect(screen.queryByText(FIRST_RUN_COPY.dropTitle)).toBeNull();
    drag('dragenter');
    drag('drop');
    expect(screen.queryByText(FIRST_RUN_COPY.dropTitle)).toBeNull();
    rerender(<HubDropOverlay enabled={false} />);
    drag('dragenter');
    expect(screen.queryByText(FIRST_RUN_COPY.dropTitle)).toBeNull();
  });

  it('steps aside when a project card takes the drag itself', () => {
    render(<HubDropOverlay enabled />);
    drag('dragenter');
    drag('dragover', true, window, true);
    expect(screen.queryByText(FIRST_RUN_COPY.dropTitle)).toBeNull();
    drag('dragover');
    expect(screen.getByText(FIRST_RUN_COPY.dropTitle)).toBeTruthy();
  });
});
