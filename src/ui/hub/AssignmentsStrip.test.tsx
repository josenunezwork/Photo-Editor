// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  appendPendingAgentAssignmentSegmentV1,
  createAgentAssignmentRecordV1,
  setAgentAssignmentLifecycleV1,
  type AgentAssignmentRecordV1,
} from '@/lib/automation/agent/delegation/agentAssignmentRecord';

import { AssignmentsStrip, assignmentsStripCards } from './AssignmentsStrip';

const NOW = 1_756_300_000_000;

async function record(title: string, now: number): Promise<AgentAssignmentRecordV1> {
  const built = await createAgentAssignmentRecordV1({
    title,
    brief: 'Neutralize the white balance on every hero image.',
    constraints: [],
    successChecks: [],
    scope: { kind: 'active-document' },
  }, { now });
  if (!built.ok) throw new Error(`fixture failed: ${built.code}`);
  return built.record;
}

afterEach(() => {
  cleanup();
});

describe('assignmentsStripCards', () => {
  it('filters closed assignments and sorts by most recent update', async () => {
    const older = await record('Older', NOW);
    const newer = await record('Newer', NOW + 10);
    const closed = await setAgentAssignmentLifecycleV1(await record('Gone', NOW + 20), {
      lifecycle: 'closed',
      now: NOW + 21,
    });
    if (!closed.ok) throw new Error('close failed');
    const cards = assignmentsStripCards([older, closed.record, newer]);
    expect(cards.map((card) => card.title)).toEqual(['Newer', 'Older']);
  });
});

describe('AssignmentsStrip', () => {
  it('renders nothing with no open assignment', async () => {
    const closed = await setAgentAssignmentLifecycleV1(await record('Gone', NOW), {
      lifecycle: 'closed',
      now: NOW + 1,
    });
    if (!closed.ok) throw new Error('close failed');
    const { container } = render(
      <AssignmentsStrip assignments={[closed.record]} onStartSegment={() => undefined} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders one card per open assignment with lifecycle and run count', async () => {
    const draft = await record('Catalog spring shoot', NOW);
    const appended = await appendPendingAgentAssignmentSegmentV1(draft, { now: NOW + 1_000 });
    if (!appended.ok) throw new Error('append failed');
    render(<AssignmentsStrip assignments={[appended.record]} onStartSegment={() => undefined} />);
    const strip = screen.getByRole('region', { name: 'Assignments' });
    expect(strip.dataset.hubAssignments).toBe('true');
    const card = screen.getByRole('button', { name: 'Continue assignment Catalog spring shoot' });
    expect(card.dataset.hubAssignmentCard).toBe(appended.record.id);
    expect(card.textContent).toContain('Active');
    expect(card.textContent).toContain('1 run');
  });

  it('clicking a card asks the caller to start a segment and nothing else', async () => {
    const draft = await record('Catalog spring shoot', NOW);
    const onStartSegment = vi.fn();
    render(<AssignmentsStrip assignments={[draft]} onStartSegment={onStartSegment} />);
    await userEvent.click(screen.getByRole('button', { name: 'Continue assignment Catalog spring shoot' }));
    expect(onStartSegment).toHaveBeenCalledExactlyOnceWith(draft.id);
  });
});
