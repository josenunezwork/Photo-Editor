import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_LOOK_HOTSPOT_REGION_NAME_COPY,
  AGENT_LOOK_IDLE_TIMEOUT_MS,
  agentLookHotspotDeltaCopy,
  agentLookHotspotMarksV1,
  agentLookHotspotPinLabel,
  agentLookPercentCopy,
  agentLookProvenanceMarkerLabel,
  agentLookProvenanceTargetV1,
  defaultAgentLookSchedulerV1,
  scheduleAgentLookImportV1,
  type AgentLookModuleV1,
} from './agentLookEntry';
import type { AgentCheckpointDiffHotspotV1 } from '@/lib/automation/agent/agentCheckpointDiffHotspots';

const module = {} as AgentLookModuleV1;

function manualScheduler() {
  const state: { task: (() => void) | null; cancels: number } = { task: null, cancels: 0 };
  return {
    state,
    schedule: (task: () => void) => {
      state.task = task;
      return () => { state.cancels += 1; };
    },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('the Look bridge schedules exactly one cancelable import per gesture', () => {
  it('fetches nothing until the scheduled task runs', async () => {
    const load = vi.fn(async () => module);
    const scheduler = manualScheduler();
    const resolved: (AgentLookModuleV1 | null)[] = [];
    scheduleAgentLookImportV1((value) => resolved.push(value), { load, schedule: scheduler.schedule });
    expect(load).not.toHaveBeenCalled();
    scheduler.state.task?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    expect(resolved).toEqual([module]);
  });

  it('cancels the scheduled task and never resolves afterwards', async () => {
    const load = vi.fn(async () => module);
    const scheduler = manualScheduler();
    const resolved: unknown[] = [];
    const handle = scheduleAgentLookImportV1((value) => resolved.push(value), { load, schedule: scheduler.schedule });
    handle.cancel();
    expect(scheduler.state.cancels).toBe(1);
    scheduler.state.task?.();
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
    expect(resolved).toEqual([]);
    // Cancelling twice is a no-op, not a second cancel of a live schedule.
    handle.cancel();
    expect(scheduler.state.cancels).toBe(1);
  });

  it('cannot resolve after a cancel that races the load', async () => {
    const pending: { settle: ((value: AgentLookModuleV1) => void) | null } = { settle: null };
    const scheduler = manualScheduler();
    const resolved: unknown[] = [];
    const handle = scheduleAgentLookImportV1((value) => resolved.push(value), {
      load: () => new Promise<AgentLookModuleV1>((resolve) => { pending.settle = resolve; }),
      schedule: scheduler.schedule,
    });
    scheduler.state.task?.();
    handle.cancel();
    pending.settle?.(module);
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toEqual([]);
  });

  it('answers null for a rejected import instead of throwing', async () => {
    const scheduler = manualScheduler();
    const resolved: unknown[] = [];
    scheduleAgentLookImportV1((value) => resolved.push(value), {
      load: () => Promise.reject(new Error('offline')),
      schedule: scheduler.schedule,
    });
    scheduler.state.task?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toEqual([null]);
  });
});

describe('the default scheduler', () => {
  it('uses requestIdleCallback with the 400 ms ceiling when the browser offers it', () => {
    const requestIdleCallback = vi.fn((_task: () => void, _options?: { timeout: number }) => 7);
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal('window', { cancelIdleCallback, requestIdleCallback, setTimeout: vi.fn(), clearTimeout: vi.fn() });
    const cancel = defaultAgentLookSchedulerV1()(() => undefined);
    expect(requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(requestIdleCallback.mock.calls[0]?.[1]).toEqual({ timeout: AGENT_LOOK_IDLE_TIMEOUT_MS });
    cancel();
    expect(cancelIdleCallback).toHaveBeenCalledWith(7);
  });

  it('falls back to a cancelable macrotask where requestIdleCallback is absent', () => {
    const setTimeoutSpy = vi.fn((_task: () => void, _delay: number) => 11);
    const clearTimeoutSpy = vi.fn();
    vi.stubGlobal('window', { setTimeout: setTimeoutSpy, clearTimeout: clearTimeoutSpy });
    const cancel = defaultAgentLookSchedulerV1()(() => undefined);
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    expect(setTimeoutSpy.mock.calls[0]?.[1]).toBe(0);
    cancel();
    expect(clearTimeoutSpy).toHaveBeenCalledWith(11);
  });

  it('still answers, and still cancels, with no window at all', async () => {
    vi.stubGlobal('window', undefined);
    const ran: string[] = [];
    const cancel = defaultAgentLookSchedulerV1()(() => ran.push('ran'));
    cancel();
    await Promise.resolve();
    expect(ran).toEqual([]);
  });
});

/*
  CR6b. Cut B's copy and mappers live in this bridge rather than behind the
  `agent-look` root, because the keyless run loop renders them after a
  witnessed commit whether or not anyone has ever pressed Look. A static import
  the other way would fetch the whole Look feature on workspace open.
*/
function hotspot(overrides: Partial<AgentCheckpointDiffHotspotV1> = {}): AgentCheckpointDiffHotspotV1 {
  return {
    version: 'agent-checkpoint-diff-hotspot-v1',
    rank: 1,
    sampleBounds: { x: 0, y: 0, width: 4, height: 4 },
    documentBounds: { x: 10, y: 20, width: 40, height: 40 },
    anchor: { x: 30, y: 40 },
    areaPixels: 16,
    coverageBp: 420,
    meanMagnitudeBp: 1_200,
    peakMagnitudeBp: 2_400,
    luminanceDeltaBp: 600,
    redGreenDeltaBp: null,
    blueGreenDeltaBp: null,
    executionAuthority: 'none',
    ...overrides,
  };
}

describe('Cut B hotspot copy', () => {
  it('names the largest honestly measured movement, signed', () => {
    expect(agentLookHotspotDeltaCopy(hotspot())).toBe('Luminance +6.0%');
    expect(agentLookHotspotDeltaCopy(hotspot({ luminanceDeltaBp: -600 }))).toBe('Luminance −6.0%');
    expect(agentLookHotspotDeltaCopy(hotspot({ luminanceDeltaBp: 100, redGreenDeltaBp: -310 })))
      .toBe('Red/green −3.1%');
    expect(agentLookHotspotDeltaCopy(hotspot({ luminanceDeltaBp: 100, blueGreenDeltaBp: 900 })))
      .toBe('Blue/green +9.0%');
  });

  it('falls back to coverage rather than naming a movement it did not measure', () => {
    expect(agentLookHotspotDeltaCopy(hotspot({ luminanceDeltaBp: 0, coverageBp: 420 })))
      .toBe('Changed pixels 4.2%');
  });

  it('never calls a changed area a defect', () => {
    const sentence = agentLookHotspotPinLabel(1, 3, agentLookHotspotDeltaCopy(hotspot()));
    expect(sentence).toBe('Change hotspot 1 of 3. Luminance +6.0%. Activate to inspect what contributed.');
    for (const word of ['problem', 'wrong', 'error', 'defect', 'bad']) {
      expect(sentence.toLowerCase()).not.toContain(word);
    }
    expect(AGENT_LOOK_HOTSPOT_REGION_NAME_COPY).toBe('Change hotspots');
    expect(agentLookProvenanceMarkerLabel(2, 3)).toBe('Agent step 2 · checkpoint 3');
    expect(agentLookPercentCopy(10_500)).toBe('100.0%');
  });
});

describe('agentLookHotspotMarksV1', () => {
  it('projects hotspots onto neutral marks: a rect, an anchor, an ordinal and a name', () => {
    const marks = agentLookHotspotMarksV1([hotspot(), hotspot({ rank: 2, anchor: { x: 90, y: 90 } })]);
    expect(marks).toHaveLength(2);
    expect(marks[0]).toEqual({
      anchor: { x: 30, y: 40 },
      id: 'agent-look-hotspot-1',
      label: 'Change hotspot 1 of 2. Luminance +6.0%. Activate to inspect what contributed.',
      ordinal: 1,
      rect: { x: 10, y: 20, width: 40, height: 40 },
    });
    expect(Object.isFrozen(marks)).toBe(true);
  });

  it('maps an empty list to an empty list, so a zero diff draws nothing', () => {
    expect(agentLookHotspotMarksV1([])).toEqual([]);
  });
});

describe('agentLookProvenanceTargetV1', () => {
  const layer = (overrides: Partial<{
    id: string; effects: { id: string }[]; opacity: number; blendMode: string; hasMask: boolean; maskEnabled: boolean;
  }> = {}) => ({
    id: 'photo', effects: [], opacity: 1, blendMode: 'normal', hasMask: false, maskEnabled: true, ...overrides,
  });

  it('names the one effect node the commit actually added', () => {
    expect(agentLookProvenanceTargetV1(
      { layers: [layer()] },
      { layers: [layer({ effects: [{ id: 'node-9' }] })] },
    )).toEqual({ kind: 'effect', layerId: 'photo', nodeId: 'node-9' });
  });

  it('refuses to name an ambiguous change', () => {
    expect(agentLookProvenanceTargetV1(
      { layers: [layer()] },
      { layers: [layer({ effects: [{ id: 'a' }, { id: 'b' }] })] },
    )).toBeNull();
    expect(agentLookProvenanceTargetV1({ layers: [layer()] }, { layers: [layer()] })).toBeNull();
    // A layer the before document never had cannot be compared at all.
    expect(agentLookProvenanceTargetV1({ layers: [] }, { layers: [layer({ effects: [{ id: 'x' }] })] })).toBeNull();
  });

  it('names an opacity, blend or mask stage when no node was added', () => {
    expect(agentLookProvenanceTargetV1({ layers: [layer()] }, { layers: [layer({ opacity: 0.5 })] }))
      .toEqual({ kind: 'layer-stage', layerId: 'photo', stage: 'opacity' });
    expect(agentLookProvenanceTargetV1({ layers: [layer()] }, { layers: [layer({ blendMode: 'multiply' })] }))
      .toEqual({ kind: 'layer-stage', layerId: 'photo', stage: 'blend' });
    expect(agentLookProvenanceTargetV1({ layers: [layer()] }, { layers: [layer({ hasMask: true })] }))
      .toEqual({ kind: 'layer-stage', layerId: 'photo', stage: 'mask' });
  });
});
