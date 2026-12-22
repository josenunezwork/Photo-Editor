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


  it('steps aside when a project card takes the drag itself', () => {
    render(<HubDropOverlay enabled />);
    drag('dragenter');
    drag('dragover', true, window, true);
    expect(screen.queryByText(FIRST_RUN_COPY.dropTitle)).toBeNull();
    drag('dragover');
    expect(screen.getByText(FIRST_RUN_COPY.dropTitle)).toBeTruthy();
  });
});
