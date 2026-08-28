// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  parseAgentBriefScopeV1,
  type AgentBriefScopeV1,
} from '@/lib/agentBriefScopeDraft';

import {
  AgentBriefScopePill,
  type AgentBriefScopeBindingV1,
} from './AgentBriefScopePill';

afterEach(cleanup);

function scopeOf(
  documentRefIds: readonly string[] = ['doc-pilot', 'doc-2', 'doc-3'],
  overrides: Partial<AgentBriefScopeV1> = {},
): AgentBriefScopeV1 {
  const scope = parseAgentBriefScopeV1({
    briefId: 'brief-ax16',
    projectId: 'project-autumn',
    projectName: 'Autumn Shoot',
    pilotDocumentRefId: 'doc-pilot',
    documentRefIds,
    ...overrides,
  });
  if (!scope) throw new Error('AX16 scope fixture must parse.');
  return scope;
}

function bindingOf(
  scope = scopeOf(),
  onDismiss = vi.fn(),
): AgentBriefScopeBindingV1 {
  return Object.freeze({
    activeBriefId: scope.briefId,
    onDismiss,
    scope,
  });
}

describe('AgentBriefScopePill', () => {
  it('renders nothing without a valid, correlated optional binding', () => {
    const { container, rerender } = render(<AgentBriefScopePill />);
    expect(container.innerHTML).toBe('');

    const scope = scopeOf();
    rerender(
      <AgentBriefScopePill
        binding={{
          activeBriefId: 'brief-unrelated',
          onDismiss: vi.fn(),
          scope,
        }}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('states the pilot-first shape without claiming a scoped batch', () => {
    const scope = scopeOf(
      Array.from({ length: 13 }, (_, index) =>
        index === 0 ? 'doc-pilot' : `doc-${String(index + 1)}`,
      ),
    );
    render(<AgentBriefScopePill binding={bindingOf(scope)} />);
    expect(
      screen.getByTestId('agent-brief-scope-summary').textContent,
    ).toBe('This image (pilot) → then 12 more in “Autumn Shoot”.');
    expect(
      screen.getByText(
        'Only the pilot is in this run. Afterwards, you can save what it did as a batch recipe and choose the batch targets in Automate Project. Nothing is queued here.',
      ),
    ).toBeTruthy();
  });

  it('handles a one-document pilot without inventing followers', () => {
    render(
      <AgentBriefScopePill binding={bindingOf(scopeOf(['doc-pilot']))} />,
    );
    expect(
      screen.getByTestId('agent-brief-scope-summary').textContent,
    ).toBe('This image is the pilot in “Autumn Shoot”.');
  });

  it('dismisses the exact correlated brief through its controlled callback', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<AgentBriefScopePill binding={bindingOf(scopeOf(), onDismiss)} />);
    await user.click(
      screen.getByRole('button', { name: 'Dismiss project brief scope' }),
    );
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledWith('brief-ax16');
  });

  it('keeps a late scope unpresented while the live goal is locked', () => {
    const binding = bindingOf();
    const view = render(
      <AgentBriefScopePill binding={binding} goalLocked />,
    );
    expect(screen.queryByTestId('agent-brief-scope-pill')).toBeNull();

    view.rerender(
      <AgentBriefScopePill binding={binding} goalLocked={false} />,
    );
    expect(screen.getByTestId('agent-brief-scope-pill')).toBeTruthy();
  });

  it('stays unmounted until a later lane owns the Intake marker declaration', () => {
    const intake = readFileSync(
      resolve(import.meta.dirname, 'AgentRunIntakeRegion.tsx'),
      'utf8',
    );
    expect(intake).not.toContain('<AgentBriefScopePill');
  });
});
