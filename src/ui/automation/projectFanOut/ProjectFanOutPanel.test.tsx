// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  AgentProjectFanOutItemStatusV1,
  AgentProjectFanOutItemV1,
  AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/project/agentProjectFanOutLedger';
import { ProjectFanOutPanel } from './ProjectFanOutPanel';

const NOW = 1_775_400_000_000;
const FANOUT_ID = 'fanout-00000000-0000-4000-8000-000000000417';

function item(ordinal: number, status: AgentProjectFanOutItemStatusV1): AgentProjectFanOutItemV1 {
  const base = { ordinal, documentRefId: `doc-${ordinal + 1}` };
  switch (status) {
    case 'pending':
    case 'reserved':
      return { ...base, status, openedAt: null, endedAt: null, runKey: null, terminalStatus: null, skipReason: null };
    case 'open':
    case 'running':
    case 'uncertain':
      return { ...base, status, openedAt: NOW + ordinal, endedAt: null, runKey: null, terminalStatus: null, skipReason: null };
    case 'awaiting-review':
    case 'reviewed':
      return {
        ...base,
        status,
        openedAt: NOW + ordinal,
        endedAt: NOW + 100 + ordinal,
        runKey: `run-${ordinal}`,
        terminalStatus: 'finished',
        skipReason: null,
      };
    case 'skipped':
      return {
        ...base,
        status,
        openedAt: NOW + ordinal,
        endedAt: NOW + 100 + ordinal,
        runKey: null,
        terminalStatus: null,
        skipReason: 'source-unavailable',
      };
  }
}

function record(
  items: readonly AgentProjectFanOutItemV1[],
  overrides: Partial<Pick<AgentProjectFanOutRecordV1, 'canaryDecision' | 'lifecycle'>> = {},
): AgentProjectFanOutRecordV1 {
  return {
    version: 'agent-project-fanout-v1',
    id: FANOUT_ID,
    plan: {
      version: 'agent-project-fanout-v1',
      profileId: 'project-review-l',
      assignmentId: 'assignment-00000000-0000-4000-8000-000000000417',
      assignmentRecordDigest: 'a'.repeat(64),
      projectId: 'project-panel',
      projectUpdatedAt: NOW - 100,
      documentRefIds: items.map((entry) => entry.documentRefId),
      createdAt: NOW - 10,
      authority: 'none',
      planDigest: 'b'.repeat(64),
    },
    canaryDecision: 'pending',
    lifecycle: 'active',
    items,
    updatedAt: NOW,
    authority: 'none',
    recordDigest: 'c'.repeat(64),
    ...overrides,
  };
}

function liveTitle(documentRefId: string): string | null {
  return {
    'doc-1': 'Canary portrait.png',
    'doc-2': 'Second portrait.png',
    'doc-3': 'Third portrait.png',
  }[documentRefId] ?? null;
}

afterEach(cleanup);

describe('ProjectFanOutPanel', () => {
  it('returns nothing for an unavailable or absent record', () => {
    const { container } = render(
      <ProjectFanOutPanel record={null} titleForDocumentRefId={liveTitle} onDecision={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('leads with exact document/run/review counts and never invents cost or duration figures', () => {
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'pending'), item(1, 'pending'), item(2, 'pending')])}
        titleForDocumentRefId={liveTitle}
        onDecision={vi.fn()}
      />,
    );
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading.textContent).toBe(
      '3 photos, one at a time. Each photo is a separate agent run: 3 runs, 3 reviews, and this tab must stay open.',
    );
    expect(heading.textContent).not.toMatch(/\$|tokens?|minutes?|hours?|\bcost\b/i);
  });

  it('reads titles live and renders one semantic row for every target without becoming modal', () => {
    const resolver = vi.fn(liveTitle);
    const { container } = render(
      <ProjectFanOutPanel
        record={record([item(0, 'open'), item(1, 'pending'), item(2, 'pending')])}
        titleForDocumentRefId={resolver}
        onDecision={vi.fn()}
      />,
    );
    expect(within(screen.getByRole('list', { name: 'Project fan-out photos' })).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Canary portrait.png')).not.toBeNull();
    expect(screen.getByText('Second portrait.png')).not.toBeNull();
    expect(resolver).toHaveBeenCalledWith('doc-1');
    expect(container.querySelector('[role="dialog"], [aria-modal="true"]')).toBeNull();
  });

  it('gates every later row and locks mutually exclusive canary decisions while one saves', async () => {
    const user = userEvent.setup();
    let releaseDecision!: () => void;
    const onDecision = vi.fn(() => new Promise<void>((resolve) => { releaseDecision = resolve; }));
    const { container } = render(
      <ProjectFanOutPanel
        record={record([item(0, 'awaiting-review'), item(1, 'pending'), item(2, 'pending')])}
        titleForDocumentRefId={liveTitle}
        onDecision={onDecision}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Reviewed — continue' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.getByText(/This is the first test photo/i)).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Accept this result' }));
    expect(onDecision).toHaveBeenCalledOnce();
    expect(onDecision).toHaveBeenCalledWith({
      kind: 'canary-accept', fanOutId: FANOUT_ID, ordinal: 0, documentRefId: 'doc-1',
    });
    expect(container.querySelector('section')?.getAttribute('aria-busy')).toBe('true');
    const reject = screen.getByRole('button', { name: 'Reject and stop' }) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    fireEvent.click(reject);
    expect(onDecision).toHaveBeenCalledOnce();
    releaseDecision();
    expect(await screen.findByText('Decision saved. Waiting for fan-out state to refresh.')).not.toBeNull();
  });

  it('emits the exact canary rejection identity from a fresh decision state', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'awaiting-review'), item(1, 'pending')])}
        titleForDocumentRefId={liveTitle}
        onDecision={onDecision}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Reject and stop' }));
    expect(onDecision).toHaveBeenCalledWith({
      kind: 'canary-reject', fanOutId: FANOUT_ID, ordinal: 0, documentRefId: 'doc-1',
    });
  });

  it('offers all three gestures only on the accepted current target and emits Reviewed exactly', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(
      <ProjectFanOutPanel
        record={record([
          item(0, 'reviewed'), item(1, 'awaiting-review'), item(2, 'pending'),
        ], { canaryDecision: 'accepted' })}
        titleForDocumentRefId={liveTitle}
        onDecision={onDecision}
      />,
    );
    expect(screen.getByRole('button', { name: 'Skip' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Stop the fan-out' })).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reviewed — continue' }));
    expect(onDecision).toHaveBeenLastCalledWith({
      kind: 'reviewed-continue', fanOutId: FANOUT_ID, ordinal: 1, documentRefId: 'doc-2',
    });
    expect(screen.queryByRole('button', { name: 'Accept this result' })).toBeNull();
  });

  it('requires a trimmed skip reason, restores focus on cancel, and focuses the row after save', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(
      <ProjectFanOutPanel
        record={record([
          item(0, 'reviewed'), item(1, 'awaiting-review'), item(2, 'pending'),
        ], { canaryDecision: 'accepted' })}
        titleForDocumentRefId={liveTitle}
        onDecision={onDecision}
      />,
    );
    const skip = screen.getByRole('button', { name: 'Skip' });
    await user.click(skip);
    expect(screen.getByLabelText('Why skip this photo?')).toBe(document.activeElement);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(skip).toBe(document.activeElement);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    const reason = screen.getByLabelText('Why skip this photo?') as HTMLInputElement;
    const confirm = screen.getByRole('button', { name: 'Confirm skip' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(reason, { target: { value: '  Source is out of focus  ' } });
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);
    expect(onDecision).toHaveBeenLastCalledWith({
      kind: 'skip', fanOutId: FANOUT_ID, ordinal: 1, documentRefId: 'doc-2', reason: 'Source is out of focus',
    });
    expect(screen.getByRole('listitem', { current: 'step' })).toBe(document.activeElement);
  });

  it('keeps a failed skip editable and announces a generic retry', async () => {
    const user = userEvent.setup();
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'reviewed'), item(1, 'awaiting-review')], { canaryDecision: 'accepted' })}
        titleForDocumentRefId={liveTitle}
        onDecision={async () => { throw new Error('raw storage details'); }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await user.type(screen.getByLabelText('Why skip this photo?'), 'Needs a sharper source');
    await user.click(screen.getByRole('button', { name: 'Confirm skip' }));
    expect(await screen.findByRole('alert')).not.toBeNull();
    expect((screen.getByLabelText('Why skip this photo?') as HTMLInputElement).value).toBe('Needs a sharper source');
    expect(screen.getByRole('alert').textContent).not.toContain('raw storage details');
  });

  it('limits an uncertain target to exact Skip or Stop recovery', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'reviewed'), item(1, 'uncertain')], { canaryDecision: 'accepted' })}
        titleForDocumentRefId={liveTitle}
        onDecision={onDecision}
      />,
    );
    expect(screen.getByText('Open status uncertain')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Skip' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Stop the fan-out' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Reviewed — continue' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Stop the fan-out' }));
    expect(onDecision).toHaveBeenCalledWith({
      kind: 'stop', fanOutId: FANOUT_ID, ordinal: 1, documentRefId: 'doc-2',
    });
  });

  it.each(['reserved', 'open', 'running'] as const)(
    'keeps a %s target non-actionable until cold-start recovery or a run outcome',
    (status) => {
      render(
        <ProjectFanOutPanel
          record={record([item(0, status), item(1, 'pending')])}
          titleForDocumentRefId={liveTitle}
          onDecision={vi.fn()}
        />,
      );
      expect(screen.queryAllByRole('button')).toHaveLength(0);
      expect(screen.queryByText('Reviewed — continue')).toBeNull();
      if (status === 'reserved') expect(screen.getByText('Open not confirmed')).not.toBeNull();
    },
  );

  it('keeps a closed record visible as a read-only stop receipt', () => {
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'awaiting-review'), item(1, 'pending')], {
          canaryDecision: 'rejected',
          lifecycle: 'closed',
        })}
        titleForDocumentRefId={liveTitle}
        onDecision={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      'Fan-out stopped after the first test photo was rejected. 1 photo was never opened.',
    );
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('Run result:', { exact: false })).not.toBeNull();
  });

  it('counts a refused unopened canary separately from a durable reservation', () => {
    const refused = {
      ...item(0, 'skipped'),
      openedAt: null,
      skipReason: 'snapshot-open-refused',
    } satisfies AgentProjectFanOutItemV1;
    render(
      <ProjectFanOutPanel
        record={record([refused, item(1, 'pending')], {
          canaryDecision: 'rejected',
          lifecycle: 'closed',
        })}
        titleForDocumentRefId={liveTitle}
        onDecision={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      'Fan-out stopped before the first test photo opened. 2 photos were never opened.',
    );
  });

  it('keeps a skipped target terminal result visible when the run was witnessed', () => {
    const witnessedSkip = {
      ...item(1, 'skipped'),
      runKey: 'run-1',
      terminalStatus: 'finished',
      skipReason: 'Result does not meet the project brief',
    } satisfies AgentProjectFanOutItemV1;
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'reviewed'), witnessedSkip], {
          canaryDecision: 'accepted',
          lifecycle: 'closed',
        })}
        titleForDocumentRefId={liveTitle}
        onDecision={vi.fn()}
      />,
    );
    const target = screen.getByText('Second portrait.png').closest('li');
    expect(target).not.toBeNull();
    expect(within(target!).getByText('Run result:', { exact: false }).textContent).toContain('finished');
    expect(within(target!).getByText('Skip reason:', { exact: false }).textContent)
      .toContain('Result does not meet the project brief');
  });

  it.each([
    [
      'pending',
      [item(0, 'reviewed'), item(1, 'pending'), item(2, 'pending')],
      'Fan-out stopped. 2 photos were never opened.',
    ],
    [
      'awaiting review',
      [item(0, 'reviewed'), item(1, 'awaiting-review'), item(2, 'pending')],
      'Fan-out stopped with an unreviewed result on photo 2. 1 photo was never opened.',
    ],
    [
      'uncertain',
      [item(0, 'reviewed'), item(1, 'uncertain'), item(2, 'pending')],
      'Fan-out stopped with photo 2 in an uncertain open state. 1 photo was never opened.',
    ],
    [
      'reserved',
      [item(0, 'reviewed'), item(1, 'reserved'), item(2, 'pending')],
      'Fan-out stopped with photo 2 reserved but not confirmed open. 1 photo was never opened.',
    ],
  ] as const)('renders an honest read-only receipt when stopped from %s', (_label, items, expected) => {
    render(
      <ProjectFanOutPanel
        record={record(items, { canaryDecision: 'accepted', lifecycle: 'closed' })}
        titleForDocumentRefId={liveTitle}
        onDecision={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(expected);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
