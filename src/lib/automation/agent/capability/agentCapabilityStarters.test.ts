import { describe, expect, it } from 'vitest';

import {
  AGENT_CAPABILITY_STARTERS_V1,
  searchAgentCapabilityStartersV1,
  selectAgentCapabilityStarterV1,
} from './agentCapabilityStarters';

describe('Agent capability starters', () => {
  it('keeps available, input-required, and honest not-yet groups discoverable', () => {
    expect(searchAgentCapabilityStartersV1({ group: 'available-now' }).length).toBeGreaterThan(0);
    expect(searchAgentCapabilityStartersV1({ group: 'needs-your-input' }).length).toBeGreaterThan(0);
    expect(searchAgentCapabilityStartersV1({ group: 'not-yet-automated' }).every((item) => item.notYetReason)).toBe(true);
  });

  it('searches product-facing starter copy and keeps the fixed catalog immutable', () => {
    expect(searchAgentCapabilityStartersV1({ query: 'background blur' }).map((item) => item.id)).toEqual(['blur-approved-background']);
    expect(Object.isFrozen(AGENT_CAPABILITY_STARTERS_V1)).toBe(true);
  });

  it('selects a one-click composer draft or route without executing or granting authority', () => {
    const selection = selectAgentCapabilityStarterV1('compare-active-layer-opacity');
    expect(selection).toEqual({
      starterId: 'compare-active-layer-opacity',
      route: 'candidate-comparison',
      authorityGranted: false,
      executionRequested: false,
    });
    expect(Object.keys(selection ?? {})).not.toEqual(expect.arrayContaining(['command', 'grant', 'execute', 'preview']));
    expect(selectAgentCapabilityStarterV1('unknown')).toBeNull();
  });

  it('emits only typed local handoffs and never a command or execution request', () => {
    const routes = AGENT_CAPABILITY_STARTERS_V1.flatMap((item) => item.route ? [item.route] : []);
    expect(routes).toEqual(expect.arrayContaining(['local-region-review', 'candidate-comparison', 'output-export', 'cross-document-copy', 'procedure-skill-library', 'jobs']));
    for (const starter of AGENT_CAPABILITY_STARTERS_V1) {
      const selection = selectAgentCapabilityStarterV1(starter.id)!;
      expect(selection.authorityGranted).toBe(false);
      expect(selection.executionRequested).toBe(false);
    }
  });
});
