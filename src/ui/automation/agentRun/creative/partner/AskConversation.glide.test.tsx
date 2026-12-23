// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation } from './AskConversation';
import type { AskMessage } from './askPresentationTypes';

const FIRST: AskMessage = { id: 'm1', role: 'user', text: 'Brighten it' };
let rowTop = 0;
let placesRead = 0;
let glides: string[] = [];

beforeEach(() => {
  rowTop = 100;
  placesRead = 0;
  glides = [];
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches('[data-ask-conversation-scroll]')) { placesRead += 1; return new DOMRect(0, 0, 300, 600); }
    return new DOMRect(0, this.matches('[data-ask-row-id]') ? rowTop : 0, 300, 40);
  });
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: (frames: Keyframe[]) => {
    const move = frames[0]?.transform;
    if (typeof move === 'string' && move.startsWith('translateY(')) glides.push(move);
    return { cancel: () => undefined, playState: 'finished', effect: null, addEventListener: () => undefined };
  } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
});

const thread = (messages: readonly AskMessage[]) => <div data-ask-conversation-scroll="true">
  <AskConversation view={creativeAssignmentViewFixtureV1()} messages={messages} />
</div>;

it('reads no place while the thread has no rows', () => {
  const shown = render(thread([]));
  shown.rerender(thread([]));
  expect(placesRead).toBe(0);
  shown.rerender(thread([FIRST]));
  expect(placesRead).toBeGreaterThan(0);
});

it('glides a row that moved, but not the first row after an empty thread', () => {
  const shown = render(thread([FIRST]));
  rowTop = 160;
  shown.rerender(thread([FIRST]));
  expect(glides).toEqual(['translateY(-60.0px)']);

  shown.rerender(thread([]));
  rowTop = 400;
  // The same request back (Undo of a clear): it stands where it is, not coming from its old place.
  shown.rerender(thread([FIRST]));
  expect(glides).toHaveLength(1);

  rowTop = 380;
  shown.rerender(thread([FIRST]));
  expect(glides).toEqual(['translateY(-60.0px)', 'translateY(20.0px)']);
});
