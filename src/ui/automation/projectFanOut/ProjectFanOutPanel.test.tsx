// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  AgentProjectFanOutItemStatusV1,
  AgentProjectFanOutItemV1,
  AgentProjectFanOutRecordV1,
} from '@/lib/automation/agent/agentProjectFanOutLedger';
import { ProjectFanOutPanel } from './ProjectFanOutPanel';

const NOW = 1_775_400_000_000;

function item(ordinal: number, status: AgentProjectFanOutItemStatusV1): AgentProjectFanOutItemV1 {
  const base = { ordinal, documentRefId: `doc-${ordinal + 1}` };
  switch (status) {
    case 'pending':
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
    id: 'fanout-00000000-0000-4000-8000-000000000417',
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

  it('gates every later row behind an explicit canary accept or reject decision', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'awaiting-review'), item(1, 'pending'), item(2, 'pending')])}
        titleForDocumentRefId={liveTitle}
        onDecision={onDecision}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Reviewed — continue' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Accept this result' }));
    await user.click(screen.getByRole('button', { name: 'Reject and stop' }));
    expect(onDecision).toHaveBeenNthCalledWith(1, { kind: 'accept-canary', ordinal: 0 });
    expect(onDecision).toHaveBeenNthCalledWith(2, { kind: 'reject-canary', ordinal: 0 });
  });

  it('offers reviewed, reasoned skip, and stop gestures only on the accepted current target', async () => {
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
    await user.click(screen.getByRole('button', { name: 'Reviewed — continue' }));
    expect(onDecision).toHaveBeenLastCalledWith({ kind: 'reviewed', ordinal: 1 });

    await user.click(screen.getByRole('button', { name: 'Skip' }));
    const reason = screen.getByLabelText('Why skip this photo?') as HTMLInputElement;
    const confirm = screen.getByRole('button', { name: 'Confirm skip' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(reason, { target: { value: '  Source is out of focus  ' } });
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);
    expect(onDecision).toHaveBeenLastCalledWith({
      kind: 'skip', ordinal: 1, reason: 'Source is out of focus',
    });

    await user.click(screen.getByRole('button', { name: 'Stop the fan-out' }));
    expect(onDecision).toHaveBeenLastCalledWith({ kind: 'stop', ordinal: 1 });
    expect(screen.queryByRole('button', { name: 'Accept this result' })).toBeNull();
  });

  it('limits an uncertain target to explicit Skip or Stop recovery', () => {
    render(
      <ProjectFanOutPanel
        record={record([item(0, 'reviewed'), item(1, 'uncertain')], { canaryDecision: 'accepted' })}
        titleForDocumentRefId={liveTitle}
        onDecision={vi.fn()}
      />,
    );
    expect(screen.getByText('Open status uncertain')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Skip' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Stop the fan-out' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Reviewed — continue' })).toBeNull();
  });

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
    expect(screen.getByRole('status').textContent).toBe('Fan-out stopped after the canary was rejected.');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('Run result:', { exact: false })).not.toBeNull();
  });
});
