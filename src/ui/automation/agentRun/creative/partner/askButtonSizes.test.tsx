// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { ActivityPanel } from './activity/ActivityPanel';
import { ACTIVITY_COPY } from './activity/activityCopy';
import type { ActivityCardView } from './activity/activityProjection';
import { AskRequestOptions } from './AskConversation';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import { CONTEXT_SELECT_CLASS } from './context/contextCopy';

afterEach(cleanup);

/** jsdom has no layout: these read the class tokens that set a control's height. */
const tokens = (element: Element): string[] => element.className.split(/\s+/);
function expectCompact(element: Element): void {
  const list = tokens(element);
  expect(list.some(token => token === 'min-h-7' || token === 'h-7')).toBe(true);
  expect(list).not.toContain('min-h-11');
  expect(list).not.toContain('h-11');
  expect(list).not.toContain('py-3');
  expect(list).not.toContain('py-2');
}

describe('Ask controls use one 28 px recipe', () => {
  it('the shared control classes fix the line height so a 12 px label cannot grow a button to 30 px', () => {
    for (const cls of [ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS]) expect(cls.split(/\s+/)).toContain('leading-4');
  });

  it('Activity card buttons use the Ask control class', () => {
    const card: ActivityCardView = { key: 'a', review: { kind: 'job', id: 'a' }, section: 'current', title: 'Job', project: null, direction: null, updatedAt: 1,
      origin: 'metadata', status: ACTIVITY_COPY.unknown, progress: null, detail: null, partial: false, snapshotsAvailable: false, canStop: true };
    render(<ActivityPanel cards={[card]} onOpenReview={vi.fn()} onStop={vi.fn()} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    for (const button of buttons) { expectCompact(button); expect(tokens(button)).toContain('border-border'); }
  });

  it('Context chooses a project with a 28 px select, not a 44 px field', () => {
    const list = CONTEXT_SELECT_CLASS.split(/\s+/);
    expect(list).toContain('h-7');
    expect(list).toContain('[@media(pointer:coarse)]:h-11');
    expect(list).not.toContain('min-h-11');
  });

  it('More Options request tools are all compact', () => {
    const view = creativeAssignmentViewFixtureV1();
    render(<AskRequestOptions view={{ ...view, brief: { clauses: [{ clauseId: 'c', wording: 'Brighter', support: 'supported', assessment: 'ready' }] } } as never}
      messages={[{ id: 'm', role: 'user', text: 'make it brighter' }] as never} onUseRequestAsDraft={vi.fn()} />);
    expectCompact(screen.getByRole('button', { name: ASK_COPY.interpretation }));
    expectCompact(screen.getByRole('button', { name: /Use as Draft/i }));
  });

  it('the More Options popover may grow to the viewport so it needs no scroll at 1280 by 720', () => {
    const source = readFileSync('src/ui/automation/agentRun/creative/partner/AskExperience.tsx', 'utf8');
    const popover = source.split('\n').find(line => line.includes('data-ask-options-popover="true"')) ?? '';
    expect(popover).toContain('max-h-[calc(100vh-96px)]');
    expect(popover).not.toContain('60vh');
  });
});
