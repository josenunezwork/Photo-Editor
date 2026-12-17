import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_MODEL_REFUSAL_CAUSES } from './errors';
import {
  GENERAL_IMAGE_ENGINE_PROBLEM_KINDS, formatGeneralImageEngineProblemHeader, generalImageEngineProblemBlocksSend,
  generalImageEngineProblemForRefusal, generalImageEngineProblemForStatus, parseGeneralImageEngineProblemHeader,
} from './engineProblem';

describe('engine problem header', () => {
  it('round-trips every kind, with a tool and with a reset time', () => {
    for (const kind of GENERAL_IMAGE_ENGINE_PROBLEM_KINDS) {
      expect(parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader({ kind }))).toEqual({ kind });
      expect(parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader({ kind, tool: 'claude-cli' }))).toEqual({ kind, tool: 'claude-cli' });
    }
    expect(formatGeneralImageEngineProblemHeader({ kind: 'usage-limit', tool: 'codex-cli', until: 1_800_000_000_000 })).toBe('usage-limit;tool=codex-cli;until=1800000000000');
    expect(parseGeneralImageEngineProblemHeader('usage-limit;tool=codex-cli;until=1800000000000')).toEqual({ kind: 'usage-limit', tool: 'codex-cli', until: 1_800_000_000_000 });
  });

  it('reads nothing but the closed form: log text, paths, keys and unknown names give undefined', () => {
    for (const value of [
      null, '', 'The Claude CLI is not signed in', 'cli-signed-out; tool=claude-cli', 'cli-signed-out;tool=/usr/local/bin/claude',
      'key-refused;tool=sk-abc123', 'key-refused;key=AIza0000', 'signed-out', 'cli-signed-out;tool=bash', 'timed-out;until=5',
      `usage-limit;until=${'9'.repeat(80)}`, 'usage-limit;until=0', 'CLI-SIGNED-OUT',
    ]) expect(parseGeneralImageEngineProblemHeader(value)).toBeUndefined();
  });

  it('refuses to format anything outside the closed set', () => {
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'Not signed in' as never })).toThrow();
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'cli-signed-out', tool: '/opt/claude' as never })).toThrow();
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'timed-out', until: 5 })).toThrow();
  });
});

describe('engine side: the problem a refused turn sends', () => {
  it('names a CLI sign-out apart from a refused key, and a timeout and a refused request apart from an outage', () => {
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', 'claude-cli')).toEqual({ kind: 'cli-signed-out', tool: 'claude-cli' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', 'agy-cli')).toEqual({ kind: 'cli-signed-out', tool: 'agy-cli' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', 'gemini')).toEqual({ kind: 'key-refused', tool: 'gemini' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-quota', 'codex-cli')).toEqual({ kind: 'usage-limit', tool: 'codex-cli' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-rejected', 'openai')).toEqual({ kind: 'provider-refused', tool: 'openai' });
    expect(generalImageEngineProblemForRefusal(null, 'turn-deadline', 'claude-cli')).toEqual({ kind: 'timed-out', tool: 'claude-cli' });
    expect(generalImageEngineProblemForRefusal({ kind: 'offline' }, 'provider-unavailable', 'openai')).toEqual({ kind: 'offline', tool: 'openai' });
  });

  it('sends nothing for a cause a person cannot fix, or an unknown provider name', () => {
    for (const cause of GENERAL_IMAGE_MODEL_REFUSAL_CAUSES.filter(cause => !['provider-auth', 'provider-quota', 'provider-rejected', 'turn-deadline'].includes(cause))) {
      expect(generalImageEngineProblemForRefusal(null, cause, 'claude-cli')).toBeNull();
    }
    expect(generalImageEngineProblemForRefusal(null, null, 'claude-cli')).toBeNull();
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', '/usr/bin/claude')).toEqual({ kind: 'key-refused' });
  });
});

describe('engine side: the problem the status reports before Send', () => {
  const claude = { provider: 'claude-cli', modelRouting: { plannerProvider: 'claude-cli', critic: {} } };
  it('reports a remembered sign-out, a used-up quota with its reset time, a named missing tool or key, then a stopped sandbox', () => {
    expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'signed-out', since: 1 } }, true)).toEqual({ kind: 'cli-signed-out', tool: 'claude-cli' });
    expect(generalImageEngineProblemForStatus({ provider: 'gemini', providerState: { kind: 'signed-out', since: 1 } }, true)).toEqual({ kind: 'key-refused', tool: 'gemini' });
    expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'quota', since: 1, until: 9_000 } }, true)).toEqual({ kind: 'usage-limit', tool: 'claude-cli', until: 9_000 });
    expect(generalImageEngineProblemForStatus({ ...claude, engineProblem: { kind: 'cli-missing' } }, true)).toEqual({ kind: 'cli-missing', tool: 'claude-cli' });
    expect(generalImageEngineProblemForStatus({ provider: 'openai', engineProblem: { kind: 'key-missing' } }, true)).toEqual({ kind: 'key-missing', tool: 'openai' });
    expect(generalImageEngineProblemForStatus(claude, false)).toEqual({ kind: 'sandbox-down' });
    expect(generalImageEngineProblemForStatus(claude, true)).toBeNull();
  });
  it('keeps a halt and a short rate limit on their own words, and names no tool when planner and critic differ', () => {
    expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'halted', since: 1 } }, true)).toBeNull();
    expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'rate-limited', since: 1 } }, true)).toBeNull();
    const mixed = { provider: 'claude-cli', modelRouting: { plannerProvider: 'claude-cli', critic: { provider: 'gemini' } } };
    expect(generalImageEngineProblemForStatus({ ...mixed, providerState: { kind: 'signed-out', since: 1 } }, true)).toEqual({ kind: 'cli-signed-out' });
  });
});

describe('whether Send is offered', () => {
  const now = 1_000_000;
  it('is withheld for a problem only the person can fix, and for a usage limit until its known reset', () => {
    for (const kind of ['cli-signed-out', 'cli-missing', 'key-missing', 'key-refused', 'sandbox-down'] as const) expect(generalImageEngineProblemBlocksSend({ kind }, now)).toBe(true);
    expect(generalImageEngineProblemBlocksSend({ kind: 'usage-limit', until: now + 1 }, now)).toBe(true);
  });
  it('is offered for a one-request problem, a lapsed or unknown reset, or no problem', () => {
    for (const kind of ['offline', 'provider-refused', 'timed-out'] as const) expect(generalImageEngineProblemBlocksSend({ kind }, now)).toBe(false);
    expect(generalImageEngineProblemBlocksSend({ kind: 'usage-limit', until: now }, now)).toBe(false);
    expect(generalImageEngineProblemBlocksSend({ kind: 'usage-limit' }, now)).toBe(false);
    expect(generalImageEngineProblemBlocksSend(null, now)).toBe(false);
  });
});
