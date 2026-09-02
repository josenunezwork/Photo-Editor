// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  peekAgentBriefScopeDraftV1,
  readActiveAgentBriefScopeDraftV1,
  stageAgentBriefScopeDraftV1,
  useAgentBriefScopeDraftStore,
  type AgentBriefScopeDraftRefV1,
  type AgentBriefScopeV1,
} from '@/lib/automation/agent/brief/agentBriefScopeDraft';
import { expectOwnedMounts } from '@/test/agentRunRegionMembership';

import { AgentBriefScopePill } from './AgentBriefScopePill';

afterEach(cleanup);
beforeEach(() => {
  useAgentBriefScopeDraftStore.setState({
    active: null,
    nextSeq: 0,
    pending: null,
  });
});

function scopeOf(
  documentRefIds: readonly string[] = ['doc-pilot', 'doc-2', 'doc-3'],
  overrides: Partial<AgentBriefScopeV1> = {},
): AgentBriefScopeV1 {
  return {
    briefId: 'brief-ax16',
    projectId: 'project-autumn',
    projectName: 'Autumn Shoot',
    pilotDocumentRefId: 'doc-pilot',
    documentRefIds,
    ...overrides,
  };
}

function stageScope(scope = scopeOf()): AgentBriefScopeDraftRefV1 {
  const ref = stageAgentBriefScopeDraftV1(scope);
  if (!ref) throw new Error('AX16 scope fixture must stage.');
  return ref;
}

describe('AgentBriefScopePill', () => {
  it('renders nothing without a valid, correlated optional ref', () => {
    const { container, rerender } = render(<AgentBriefScopePill />);
    expect(container.innerHTML).toBe('');

    const ref = stageScope();
    rerender(
      <AgentBriefScopePill
        scopeRef={{ briefId: 'brief-unrelated', seq: ref.seq }}
      />,
    );
    expect(container.innerHTML).toBe('');
    expect(peekAgentBriefScopeDraftV1(ref)).toEqual(scopeOf());
  });

  it('states the pilot-first shape without claiming a scoped batch', () => {
    const scope = scopeOf(
      Array.from({ length: 13 }, (_, index) =>
        index === 0 ? 'doc-pilot' : `doc-${String(index + 1)}`,
      ),
    );
    render(<AgentBriefScopePill scopeRef={stageScope(scope)} />);
    expect(
      screen.getByTestId('agent-brief-scope-summary').textContent,
    ).toBe(
      'Pilot first: this image. Later, you can review a batch recipe against 12 other images in “Autumn Shoot”. Nothing is queued.',
    );
  });

  it('handles a one-document pilot without inventing followers', () => {
    render(
      <AgentBriefScopePill
        scopeRef={stageScope(scopeOf(['doc-pilot']))}
      />,
    );
    expect(
      screen.getByTestId('agent-brief-scope-summary').textContent,
    ).toBe(
      'Pilot only: this image in “Autumn Shoot”. No other images are in scope.',
    );
  });

  it('removes the exact correlated scope and restores composer focus', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const onDismissedFocus = vi.fn();
    const ref = stageScope();
    render(
      <AgentBriefScopePill
        onDismiss={onDismiss}
        onDismissedFocus={onDismissedFocus}
        scopeRef={ref}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Remove project run scope' }),
    );
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledWith(ref);
    expect(onDismissedFocus).toHaveBeenCalledOnce();
    expect(peekAgentBriefScopeDraftV1(ref)).toBeNull();
    expect(readActiveAgentBriefScopeDraftV1(ref)).toBeNull();
    expect(screen.queryByTestId('agent-brief-scope-pill')).toBeNull();
  });

  it('keeps a late scope pending while the live goal is locked', async () => {
    const scope = scopeOf();
    const ref = stageScope(scope);
    const view = render(
      <AgentBriefScopePill goalLocked scopeRef={ref} />,
    );

    await waitFor(() => {
      expect(screen.queryByTestId('agent-brief-scope-pill')).toBeNull();
      expect(peekAgentBriefScopeDraftV1(ref)).toEqual(scope);
      expect(readActiveAgentBriefScopeDraftV1(ref)).toBeNull();
    });

    view.rerender(
      <AgentBriefScopePill goalLocked={false} scopeRef={ref} />,
    );
    expect(await screen.findByTestId('agent-brief-scope-pill')).toBeTruthy();
    await waitFor(() => {
      expect(peekAgentBriefScopeDraftV1(ref)).toBeNull();
      expect(readActiveAgentBriefScopeDraftV1(ref)).toEqual(scope);
    });
  });

  it('keeps the optional pill mount owned by the Intake region', () => {
    expectOwnedMounts('runWorkspace/run/AgentRunIntakeRegion.tsx', [
      '<AgentBriefScopePill',
    ]);
  });
});
