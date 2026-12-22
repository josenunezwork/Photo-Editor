// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation } from './AskConversation';
import { ASK_ROUTE_LINE_COPY } from './askRouteLineCopy';

/** The line under a sent turn says where it ran, under its working row and on its result, for the latest turn only. */
const messages = [
  { id: 'm1', role: 'user' as const, text: 'Make it warmer', requestOrdinal: 1, reply: 'Warmer.' },
  { id: 'm2', role: 'user' as const, text: 'Brighter', requestOrdinal: 2 },
];
const route = { requestId: 'm2', line: ASK_ROUTE_LINE_COPY.turnOnDevice };
const line = () => document.querySelector('[data-ask-turn-route]');

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Ask turn route line', () => {
  it('sits directly under the working row while the turn runs', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={messages} working={{ line: 'Drafting', action: null }} turnRoute={route} />);
    expect(line()?.textContent).toBe('On this device · nothing sent');
    expect(document.querySelector('[data-ask-working]')?.nextElementSibling).toBe(line());
    expect(line()?.className).toContain('text-[11px]');
    expect(line()?.className).toContain('text-secondary');
    // It fades in where it stands, whole from the first frame for a screen reader; still under reduced motion.
    expect(line()?.className).toContain('animate-fade-in motion-reduce:animate-none');
  });
  it('stays on the finished result under the reply', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={messages} reply="Brighter now." turnRoute={route} />);
    expect(document.querySelector('[data-ask-reply]')?.closest('[data-ask-thread-row]')?.nextElementSibling).toBe(line());
  });
  it('says nothing for a request that is not the latest one', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={messages} working={{ line: 'Drafting', action: null }} turnRoute={{ ...route, requestId: 'm1' }} />);
    expect(line()).toBeNull();
  });
  it('gives way to the engine’s seat, which says its own', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={messages} nowTurn={<div />} turnRoute={route} />);
    expect(line()).toBeNull();
  });
});
