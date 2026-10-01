// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomationJobCoordinatorProvider } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { recordAgentTasteVerdictSerializedV2 } from '@/lib/automation/agent/operation/agentTasteLedgerStore';
import { AutomationExecutionGate, type AutomationLockManager } from '@/lib/automation/recipe/executionGate';
import { subscribeProjectContextChangedV1 } from '@/lib/library/creativeContinuityDb';
import { withTileIntegrityLock } from '@/lib/library/tileIntegrity';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PROCESS_RESOURCE_NAMES, scopedResourceName, setResourceScope } from './resourceScope';

describe('process coordination resource scope', () => {
  let previousScope: string;
  const channels: { name: string; close: ReturnType<typeof vi.fn> }[] = [];
  const releases: (() => void)[] = [];
  const request = vi.fn(async <T,>(name: string, work: () => Promise<T>): Promise<T> => work());

  beforeEach(() => {
    previousScope = setResourceScope('');
    channels.length = 0;
    request.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { locks: { request } });
    vi.stubGlobal('BroadcastChannel', class {
      close = vi.fn();
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
      constructor(readonly name: string) { channels.push(this); }
      postMessage() {}
    });
    vi.spyOn(useAutomationJobsStore.getState(), 'hydrate').mockResolvedValue();
    vi.spyOn(useAutomationJobsStore.getState(), 'refresh').mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
    for (const release of releases.splice(0)) release();
    setResourceScope(previousScope);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function openProductResources(): Promise<string[]> {
    await withTileIntegrityLock(async () => 'locked');
    releases.push(subscribeProjectContextChangedV1(() => undefined));
    await act(async () => {
      render(<CanvasActionsProvider><AutomationJobCoordinatorProvider>{null}</AutomationJobCoordinatorProvider></CanvasActionsProvider>);
    });
    return [request.mock.calls.at(-1)![0], ...channels.slice(-2).map(channel => channel.name)];
  }

  it('emits the exact shipped names with the default empty namespace', async () => {
    // Model an unconfigured product realm, rather than an explicitly set empty scope.
    Reflect.deleteProperty(globalThis, Symbol.for('gimpshop-process-resource-scope-v1'));
    // Observe the real owners' acquisition arguments, not a copy of the registry.
    expect(await openProductResources()).toEqual([
      'gimpshop-library-tile-integrity-v1',
      'gimpshop-creative-context-v1',
      'gimpshop-automation-jobs-v1',
    ]);
  });

  it('scopes all owners after import and retains first-open/last-close lifecycles', async () => {
    setResourceScope('worker:one');
    const first = await openProductResources();
    expect(first).toEqual([
      'gimpshop-library-tile-integrity-v1:worker:one',
      'gimpshop-creative-context-v1:worker:one',
      'gimpshop-automation-jobs-v1:worker:one',
    ]);
    const releaseSecond = subscribeProjectContextChangedV1(() => undefined);
    expect(channels).toHaveLength(2);
    releases.pop()!();
    expect(channels[0].close).not.toHaveBeenCalled();
    releaseSecond();
    cleanup();
    expect(channels.every(channel => channel.close.mock.calls.length === 1)).toBe(true);

    setResourceScope('worker:two');
    const second = await openProductResources();
    expect(second).toEqual(first.map(name => name.replace('worker:one', 'worker:two')));
  });

  it('keeps explicit scope through module resets and restores the default', async () => {
    setResourceScope('worker:reset');
    vi.resetModules();
    const reloaded = await import('./resourceScope');
    expect(reloaded.scopedResourceName(PROCESS_RESOURCE_NAMES.tileIntegrity))
      .toBe('gimpshop-library-tile-integrity-v1:worker:reset');
    expect(reloaded.setResourceScope('')).toBe('worker:reset');
    expect(scopedResourceName(PROCESS_RESOURCE_NAMES.tileIntegrity)).toBe('gimpshop-library-tile-integrity-v1');
  });

  it('keeps registered names distinct for delimiter-containing scopes', () => {
    expect(Object.values(PROCESS_RESOURCE_NAMES).every(base => !base.includes(':'))).toBe(true);
    const emitted = new Set<string>();
    for (const scope of ['', 'one', 'two', ':', 'one:two']) {
      setResourceScope(scope);
      for (const base of Object.values(PROCESS_RESOURCE_NAMES)) emitted.add(scopedResourceName(base));
    }
    expect(emitted.size).toBe(Object.keys(PROCESS_RESOURCE_NAMES).length * 5);
  });

  it('scopes ambient correctness locks at request time without changing injection contracts', async () => {
    const names: string[] = [];
    const manager: AutomationLockManager = {
      request: async (name, _options, work) => {
        names.push(name);
        return work();
      },
    };
    vi.stubGlobal('navigator', { locks: manager });
    const ambient = new AutomationExecutionGate();
    await ambient.runExclusive(() => undefined);
    expect((await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept')).ok).toBe(true);
    expect(names.splice(0)).toEqual(['gimpshop-automation-execution', 'gimpshop-agent-taste-ledger']);

    setResourceScope('worker:ambient');
    await ambient.runExclusive(() => undefined);
    expect((await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'undone')).ok).toBe(true);
    expect(names.splice(0)).toEqual(['gimpshop-automation-execution:worker:ambient', 'gimpshop-agent-taste-ledger:worker:ambient']);

    await new AutomationExecutionGate({ lockManager: manager }).runExclusive(() => undefined);
    await new AutomationExecutionGate({ lockName: 'caller:exact' }).runExclusive(() => undefined);
    expect((await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', { lockManager: manager })).ok).toBe(true);
    expect(names).toEqual(['gimpshop-automation-execution', 'caller:exact', 'gimpshop-agent-taste-ledger']);
  });
});
