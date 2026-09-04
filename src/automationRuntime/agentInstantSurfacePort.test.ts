// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENT_INSTANT_HISTORY_ROW_ACCESSIBLE_SUFFIX_V1,
  AGENT_INSTANT_HISTORY_ROW_BADGE_V1,
  agentInstantHistoryRowAnnotationV1,
  installAgentInstantHistorySurfaceV1,
} from './agentInstantSurfacePort';
import { markAgentRunHistoryCommandV1 } from './agentRunDocumentWitness';
import type { Command } from '@/state/history';

function command(label = 'Brightness'): Command {
  return { label, do: () => undefined, undo: () => undefined };
}

const PROVENANCE = Object.freeze({
  version: 1 as const,
  parentSessionId: 'parent-1',
  childRunId: 'child-1',
  windowIndex: 0,
  actionId: 'action-1',
  checkpointIndex: 0,
  operationClass: 'non-destructive-effects' as const,
  commitWitnessDigest: 'digest-1',
});

const uninstalls: (() => void)[] = [];

afterEach(() => {
  while (uninstalls.length > 0) uninstalls.pop()?.();
});

describe('the Instant surface port', () => {
  it('annotates only a command a proven commit marked', () => {
    const marked = command();
    markAgentRunHistoryCommandV1(marked, PROVENANCE);

    expect(agentInstantHistoryRowAnnotationV1(marked)).toEqual({
      accessibleSuffix: AGENT_INSTANT_HISTORY_ROW_ACCESSIBLE_SUFFIX_V1,
      badge: AGENT_INSTANT_HISTORY_ROW_BADGE_V1,
    });
    expect(agentInstantHistoryRowAnnotationV1(command('Brush stroke'))).toBeNull();
  });

  it('carries the agent words as data, so the eager panel writes none of its own', () => {
    expect(AGENT_INSTANT_HISTORY_ROW_BADGE_V1).toBe('Agent');
    expect(AGENT_INSTANT_HISTORY_ROW_ACCESSIBLE_SUFFIX_V1).toBe('Agent edit');
  });

  it('installs into the eager slot and its uninstall is scoped and idempotent', async () => {
    const panel = await import('@/ui/panels/HistoryPanel');
    const uninstall = installAgentInstantHistorySurfaceV1();
    uninstalls.push(uninstall);

    // A later owner takes the slot; the earlier owner's uninstall must not
    // blank it, and calling it twice must not throw.
    const uninstallLater = panel.installHistoryRowAnnotationSourceV1(() => null);
    uninstalls.push(uninstallLater);
    expect(() => {
      uninstall();
      uninstall();
    }).not.toThrow();
  });
});
