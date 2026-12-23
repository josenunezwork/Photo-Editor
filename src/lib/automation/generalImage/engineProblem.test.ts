import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from './client';
import { GENERAL_IMAGE_MODEL_REFUSAL_CAUSES } from './errors';
import {
  GENERAL_IMAGE_ENGINE_PROBLEM_HEADER, GENERAL_IMAGE_ENGINE_PROBLEM_KINDS, GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS, formatGeneralImageEngineProblemHeader, generalImageEngineProblemBlocksSend,
  generalImageEngineProblemForRefusal, generalImageEngineProblemForStatus, generalImageEngineProblemResetAt, generalImageNoReplyProblem,
  parseGeneralImageEngineProblemHeader,
} from './engineProblem';
import type { GeneralImageModelRequest } from './types';

afterEach(() => vi.unstubAllGlobals());

describe('engine problem header', () => {
  it('round-trips every kind, with a tool, a reset time and a fresh check', () => {
    for (const kind of GENERAL_IMAGE_ENGINE_PROBLEM_KINDS) {
      expect(parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader({ kind }))).toEqual({ kind });
      expect(parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader({ kind, tool: 'claude-cli' }))).toEqual({ kind, tool: 'claude-cli' });
    }
    expect(formatGeneralImageEngineProblemHeader({ kind: 'usage-limit', tool: 'codex-cli', until: 1_800_000_000_000 })).toBe('usage-limit;tool=codex-cli;until=1800000000000');
    expect(parseGeneralImageEngineProblemHeader('usage-limit;tool=codex-cli;until=1800000000000')).toEqual({ kind: 'usage-limit', tool: 'codex-cli', until: 1_800_000_000_000 });
    expect(formatGeneralImageEngineProblemHeader({ kind: 'cli-missing', tool: 'claude-cli', checked: true })).toBe('cli-missing;tool=claude-cli;checked');
    expect(parseGeneralImageEngineProblemHeader('sandbox-down;checked')).toEqual({ kind: 'sandbox-down', checked: true });
  });

  it('reads nothing but the closed form: log text, paths, keys, unknown names and a check no status read makes give undefined', () => {
    for (const value of [
      null, '', 'The Claude CLI is not signed in', 'cli-signed-out; tool=claude-cli', 'cli-signed-out;tool=/usr/local/bin/claude',
      'key-refused;tool=sk-abc123', 'key-refused;key=AIza0000', 'signed-out', 'cli-signed-out;tool=bash', 'timed-out;until=5',
      `usage-limit;until=${'9'.repeat(80)}`, 'usage-limit;until=0', 'CLI-SIGNED-OUT', 'key-refused;checked', 'usage-limit;checked',
      'timed-out;checked', 'sandbox-down;checked=1', 'sandbox-down;checked;checked',
    ]) expect(parseGeneralImageEngineProblemHeader(value)).toBeUndefined();
  });

  it('refuses to format anything outside the closed set', () => {
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'Not signed in' as never })).toThrow();
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'cli-signed-out', tool: '/opt/claude' as never })).toThrow();
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'timed-out', until: 5 })).toThrow();
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'key-refused', checked: true })).toThrow();
  });
});

describe('engine side: the problem a refused turn sends', () => {
  it('names a CLI sign-out apart from a refused key, and a timeout and a refused request apart from an outage; never as checked', () => {
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', 'claude-cli')).toEqual({ kind: 'cli-signed-out', tool: 'claude-cli' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', 'agy-cli')).toEqual({ kind: 'cli-signed-out', tool: 'agy-cli' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', 'gemini')).toEqual({ kind: 'key-refused', tool: 'gemini' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-quota', 'codex-cli')).toEqual({ kind: 'usage-limit', tool: 'codex-cli' });
    expect(generalImageEngineProblemForRefusal(null, 'provider-rejected', 'openai')).toEqual({ kind: 'provider-refused', tool: 'openai' });
    expect(generalImageEngineProblemForRefusal(null, 'turn-deadline', 'claude-cli')).toEqual({ kind: 'timed-out', tool: 'claude-cli' });
    expect(generalImageEngineProblemForRefusal({ kind: 'offline' }, 'provider-unavailable', 'openai')).toEqual({ kind: 'offline', tool: 'openai' });
    expect(generalImageEngineProblemForRefusal({ kind: 'cli-missing', checked: true }, null, 'codex-cli')).toEqual({ kind: 'cli-missing', tool: 'codex-cli' });
  });

  it('sends nothing for a cause a person cannot fix, or an unknown provider name', () => {
    for (const cause of GENERAL_IMAGE_MODEL_REFUSAL_CAUSES.filter(cause => !['provider-auth', 'provider-quota', 'provider-rejected', 'turn-deadline'].includes(cause))) {
      expect(generalImageEngineProblemForRefusal(null, cause, 'claude-cli')).toBeNull();
    }
    expect(generalImageEngineProblemForRefusal(null, null, 'claude-cli')).toBeNull();
    expect(generalImageEngineProblemForRefusal(null, 'provider-auth', '/usr/bin/claude')).toEqual({ kind: 'key-refused' });
  });

  it('tells a request that ran out of time apart from one that could not reach the service', () => {
    const timeout = new DOMException('The operation timed out.', 'TimeoutError');
    expect(generalImageNoReplyProblem(timeout, undefined)).toEqual({ kind: 'timed-out' });
    expect(generalImageNoReplyProblem(new TypeError('fetch failed', { cause: timeout }), undefined)).toEqual({ kind: 'timed-out' });
    expect(generalImageNoReplyProblem(new TypeError('fetch failed'), 1_000, false, 1_000)).toEqual({ kind: 'timed-out' });
    expect(generalImageNoReplyProblem(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }), 2_000, false, 1_000)).toEqual({ kind: 'offline' });
    expect(generalImageNoReplyProblem(new Error('body too large'), undefined, true)).toBeNull();
  });
});

describe('engine side: the problem the status reports before Send', () => {
  const NOW = 1_800_000_000_000;
  const claude = { provider: 'claude-cli', modelRouting: { plannerProvider: 'claude-cli', critic: {} } };
  it('marks as checked only what this read checked: a missing tool or key, a stopped sandbox', () => {
    expect(generalImageEngineProblemForStatus({ ...claude, engineProblem: { kind: 'cli-missing' } }, true, NOW)).toEqual({ kind: 'cli-missing', tool: 'claude-cli', checked: true });
    expect(generalImageEngineProblemForStatus({ provider: 'openai', engineProblem: { kind: 'key-missing' } }, true, NOW)).toEqual({ kind: 'key-missing', tool: 'openai', checked: true });
    expect(generalImageEngineProblemForStatus(claude, false, NOW)).toEqual({ kind: 'sandbox-down', checked: true });
    expect(generalImageEngineProblemForStatus(claude, false, NOW, true)).toEqual({ kind: 'sandbox-recovering', checked: true });
    // Waiting cures the pause but never a planner that needs the person, so the planner's problem is said first.
    expect(generalImageEngineProblemForStatus({ ...claude, engineProblem: { kind: 'cli-missing', tool: 'claude-cli', checked: true } }, false, NOW, true)).toMatchObject({ kind: 'cli-missing' });
    expect(generalImageEngineProblemForStatus(claude, true, NOW)).toBeNull();
  });
  it('carries the side whose pin refused the tool, on that problem only', () => {
    for (const pin of ['planner', 'critic'] as const) {
      const named = generalImageEngineProblemForStatus({ provider: 'agy-cli', engineProblem: { kind: 'cli-not-accepted', pin } }, true, NOW)!;
      expect(formatGeneralImageEngineProblemHeader(named)).toBe(`cli-not-accepted;tool=agy-cli;pin=${pin};checked`);
      expect(parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader(named))).toEqual(named);
    }
    expect(parseGeneralImageEngineProblemHeader('cli-updated;tool=agy-cli;pin=critic;checked')).toBeUndefined();
    expect(parseGeneralImageEngineProblemHeader('cli-not-accepted;pin=other')).toBeUndefined();
    expect(() => formatGeneralImageEngineProblemHeader({ kind: 'cli-updated', pin: 'critic' })).toThrow();
  });
  it('names a changed tool before a sandbox that is not running: waiting for the sandbox never cures a changed build', () => {
    for (const kind of ['cli-missing', 'cli-updated', 'cli-not-accepted'] as const) for (const recovering of [false, true]) {
      expect(generalImageEngineProblemForStatus({ provider: 'agy-cli', engineProblem: { kind } }, false, NOW, recovering)).toEqual({ kind, tool: 'agy-cli', checked: true });
    }
  });
  it('reports a remembered sign-out, refused key or used-up quota unchecked, for every tool', () => {
    for (const tool of ['claude-cli', 'codex-cli', 'agy-cli'] as const) {
      expect(generalImageEngineProblemForStatus({ provider: tool, providerState: { kind: 'signed-out', since: 1 } }, true, NOW)).toEqual({ kind: 'cli-signed-out', tool });
    }
    expect(generalImageEngineProblemForStatus({ provider: 'gemini', providerState: { kind: 'signed-out', since: 1 } }, true, NOW)).toEqual({ kind: 'key-refused', tool: 'gemini' });
    expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'quota', since: 1, until: NOW + 9_000 } }, true, NOW)).toEqual({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 9_000 });
  });
  it('drops a reset time that is past or absurdly far away', () => {
    for (const until of [NOW - 1, NOW, NOW + GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS + 1, 8_000_000_000_000_000]) {
      expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'quota', since: 1, until } }, true, NOW)).toEqual({ kind: 'usage-limit', tool: 'claude-cli' });
      expect(generalImageEngineProblemResetAt({ kind: 'usage-limit', until }, NOW)).toBeNull();
    }
    expect(generalImageEngineProblemResetAt({ kind: 'usage-limit', until: NOW + GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS }, NOW)).toBe(NOW + GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS);
  });
  it('keeps a halt and a short rate limit on their own words, and names no tool when planner and critic differ', () => {
    expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'halted', since: 1 } }, true, NOW)).toBeNull();
    expect(generalImageEngineProblemForStatus({ ...claude, providerState: { kind: 'rate-limited', since: 1 } }, true, NOW)).toBeNull();
    const mixed = { provider: 'claude-cli', modelRouting: { plannerProvider: 'claude-cli', critic: { provider: 'gemini' } } };
    expect(generalImageEngineProblemForStatus({ ...mixed, providerState: { kind: 'signed-out', since: 1 } }, true, NOW)).toEqual({ kind: 'cli-signed-out' });
  });
});

describe('whether Send is offered', () => {
  it('is withheld only for a problem checked just now', () => {
    for (const kind of ['cli-missing', 'cli-updated', 'cli-not-accepted', 'key-missing', 'sandbox-down', 'sandbox-recovering'] as const) expect(generalImageEngineProblemBlocksSend({ kind, checked: true })).toBe(true);
    expect(parseGeneralImageEngineProblemHeader('cli-signed-out;tool=claude-cli;checked')).toBeUndefined();
  });
  it('is offered on remembered news of every kind, and with no problem', () => {
    for (const kind of GENERAL_IMAGE_ENGINE_PROBLEM_KINDS) expect(generalImageEngineProblemBlocksSend({ kind })).toBe(false);
    expect(generalImageEngineProblemBlocksSend({ kind: 'usage-limit', until: Date.now() + 3_600_000 })).toBe(false);
    expect(generalImageEngineProblemBlocksSend(null)).toBe(false);
  });
});

describe('what a copied start or restart command carries', () => {
  const full = { kind: 'cli-not-accepted', tool: 'agy-cli', pin: 'planner', carry: 'planner-turn-timeout-sec:900,routine-reasoning-effort:medium,repair-reasoning-effort:medium,critic-reasoning-effort:medium,expert-critic-reasoning-effort:medium,image-provider:none', omits: 'image,other', checked: true } as const;
  it('round-trips with the side that refused', () => {
    expect(parseGeneralImageEngineProblemHeader(formatGeneralImageEngineProblemHeader(full))).toEqual(full);
    const { checked: _checked, ...unchecked } = full;
    expect(generalImageEngineProblemForStatus({ provider: 'agy-cli', engineProblem: unchecked }, true)).toEqual(full);
    expect(generalImageEngineProblemForRefusal(unchecked, null, 'agy-cli')).toEqual(unchecked);
  });
  it('is never a spending permission, a key, a path or anything a shell would act on', () => {
    for (const carry of ['image-cost-micros:1500000', 'image-provider:gemini', 'routine-reasoning-effort:low;rm', 'routine-reasoning-effort:$(id)', 'planner-executable:/tmp/x', 'planner-turn-timeout-sec:60,', 'openai-api-key:sk-0000', '']) {
      expect(parseGeneralImageEngineProblemHeader(`cli-not-accepted;pin=planner;carry=${carry}`), carry).toBeUndefined();
      expect(() => formatGeneralImageEngineProblemHeader({ kind: 'cli-not-accepted', pin: 'planner', carry }), carry).toThrow();
    }
    expect(parseGeneralImageEngineProblemHeader('cli-updated;omits=limit')).toBeUndefined();
    expect(parseGeneralImageEngineProblemHeader('cli-updated;carry=image-provider:none;omits=image')).toEqual({ kind: 'cli-updated', carry: 'image-provider:none', omits: 'image' });
  });
});

it('a planner that stopped being available during a request says why to the page', async () => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const refuse = (header: string | null) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'model-provider-unavailable' }), { status: 503, headers: header === null ? undefined : { [GENERAL_IMAGE_ENGINE_PROBLEM_HEADER]: header } })));
    return createGeneralImageWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`).propose({} as GeneralImageModelRequest, new AbortController().signal).catch((error: unknown) => error);
  };
  expect(await refuse('cli-updated;tool=agy-cli;checked')).toMatchObject({ reason: 'model-provider-unavailable', problem: { kind: 'cli-updated', tool: 'agy-cli', checked: true } });
  expect(await refuse(null)).toMatchObject({ reason: 'model-provider-unavailable', problem: null });
});
