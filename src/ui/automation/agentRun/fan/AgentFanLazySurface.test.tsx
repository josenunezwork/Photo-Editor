// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  deriveAgentFanRefusalPresentationV1,
  type AgentFanRefusalPresentationV1,
} from '@/lib/automation/agent/local/agentFanCandidates';
import type { AgentLocalPlannerTurnV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import {
  AgentFanLazySurface,
  AgentFanMountProvider,
  type AgentFanModuleV1,
} from './AgentFanLazySurface';

const SRC_ROOT = join(import.meta.dirname, '..', '..', '..', '..');

function source(relativePath: string): string {
  return readFileSync(join(SRC_ROOT, relativePath), 'utf8');
}

function presentation(): AgentFanRefusalPresentationV1 {
  const derived = deriveAgentFanRefusalPresentationV1({
    activeLayerId: 'layer-1',
    documentId: 'doc-1',
    goal: 'Make it pop somehow.',
    revision: 4,
    runId: 'run-1',
    runSource: 'local-planner',
    turn: Object.freeze({
      kind: 'refusal', reasonCode: 'goal-unmatched', copy: 'closed refusal copy',
    }) as AgentLocalPlannerTurnV1,
  });
  if (!derived) throw new Error('expected a fan presentation');
  return derived;
}

function fakeModule(): AgentFanModuleV1 {
  return {
    AgentFanHost: () => <p data-testid="fake-fan-host">fan</p>,
  } as unknown as AgentFanModuleV1;
}

afterEach(cleanup);

describe('the fan mount seam', () => {
  it('renders nothing and fetches nothing without an eligible refusal', () => {
    const load = vi.fn(async () => fakeModule());
    render(<AgentFanLazySurface load={load} />);
    expect(screen.queryByTestId('fake-fan-host')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('fetches the fan once and mounts it when a refusal publishes one', async () => {
    const load = vi.fn(async () => fakeModule());
    const onDismiss = vi.fn();
    const { rerender } = render(
      <AgentFanMountProvider value={{ onDismiss, presentation: presentation() }}>
        <AgentFanLazySurface load={load} />
      </AgentFanMountProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('fake-fan-host')).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(1);
    rerender(
      <AgentFanMountProvider value={{ onDismiss, presentation: presentation() }}>
        <AgentFanLazySurface load={load} />
      </AgentFanMountProvider>,
    );
    // A re-render is not a second gesture, and never a second fetch.
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('contains a rejected fetch: the refusal and its redirect are the whole behaviour', async () => {
    const load = vi.fn(async () => { throw new Error('chunk unavailable'); });
    render(
      <AgentFanMountProvider value={{ onDismiss: () => undefined, presentation: presentation() }}>
        <AgentFanLazySurface load={load} />
      </AgentFanMountProvider>,
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('fake-fan-host')).toBeNull();
  });
});

describe('the lazy boundary, as source', () => {
  it('is the only value edge into the fan barrel, and it is a dynamic import', () => {
    const boundary = source('ui/automation/agentRun/fan/AgentFanLazySurface.tsx');
    expect(boundary).toContain("import('@/ui/automation/agentRun/fan')");
    // Not a static one: a static specifier would make the fan a dependency of
    // whatever renders the intake, fetched on open rather than on a refusal.
    expect(boundary).not.toMatch(/^import .*from '@\/ui\/automation\/agentRun\/fan';$/mu);
  });

  it('keeps the intake and the workspace off the barrel entirely', () => {
    for (const path of [
      'ui/automation/agentRun/run/AgentRunIntakePresentation.tsx',
      'ui/automation/agentRun/AgentRunWorkspace.tsx',
    ]) {
      const text = source(path);
      expect(text, path).not.toMatch(/from '@\/ui\/automation\/agentRun\/fan'/u);
      expect(text, path).not.toMatch(/from '@\/ui\/automation\/agentRun\/fan\/(?!AgentFanLazySurface)/u);
    }
  });
});
