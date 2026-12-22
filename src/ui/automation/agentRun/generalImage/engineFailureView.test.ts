import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_KINDS } from '@/lib/automation/generalImage/engineProblem';
import { ENGINE_FAILURE_COPY } from './engineProblemFixCopy';
import { ENGINE_FAILURE_KINDS, engineFailureForTask, engineFailureFromProblem, engineFailureView } from './engineFailureView';

const NOW = Date.UTC(2026, 11, 17, 12, 0);

describe('engineFailureView', () => {

  it('holds Send Again before the reset and offers it after, never Try Again', () => {
    const until = NOW + 47 * 60_000;
    const before = engineFailureView({ kind: 'usage-limit', until }, { now: NOW, onDevice: true });
    expect(before.primary).toMatchObject({ kind: 'send-again', enabled: false });
    expect(before.wait).toBe('Back in 47 min');
    expect(before.sentence).toMatch(/^The image engine’s model is out of usage until /u);
    expect(before.secondary?.kind).toBe('on-device');
    expect(before.changesAt).toBe(until);
    const after = engineFailureView({ kind: 'usage-limit', until }, { now: until });
    expect(after.primary).toMatchObject({ kind: 'send-again', enabled: true });
    expect(after.sentence).toBe(ENGINE_FAILURE_COPY.back);
    expect(after.wait).toBeNull();
    const unknown = engineFailureView({ kind: 'usage-limit' }, { now: NOW });
    for (const view of [before, after, unknown]) expect(view.primary.kind).not.toBe('try-again');
  });

  it('maps every engine problem kind and keeps only a usage limit’s reset', () => {
    for (const kind of GENERAL_IMAGE_ENGINE_PROBLEM_KINDS) expect(ENGINE_FAILURE_KINDS).toContain(engineFailureFromProblem({ kind }).kind);
    expect(engineFailureFromProblem({ kind: 'usage-limit', tool: 'claude-cli', until: NOW })).toEqual({ kind: 'usage-limit', until: NOW });
  });

  it('routes a stopped request to the card only when its button would do something', () => {
    const stopped = (kind: Parameters<typeof engineFailureFromProblem>[0]['kind']) => ({ phase: 'failed', terminalReason: 'provider-unavailable', engineProblem: { kind } });
    expect(engineFailureForTask(stopped('offline'), true)).toEqual({ kind: 'offline' });
    expect(engineFailureForTask(stopped('offline'), false)).toBeNull();
    expect(engineFailureForTask(stopped('cli-signed-out'), false)).toEqual({ kind: 'signed-out' });
    expect(engineFailureForTask({ phase: 'expired', terminalReason: 'expired' }, true)).toEqual({ kind: 'timed-out' });
    expect(engineFailureForTask({ phase: 'failed', terminalReason: 'planner-unsupported' }, true)).toBeNull();
  });
});
