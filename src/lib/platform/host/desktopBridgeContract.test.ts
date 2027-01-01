import { describe, expect, it } from 'vitest';

import { parseEvent, parseRequest, parseResponse, type DesktopChannel } from './desktopBridgeContract';
import { DESKTOP_SAM31_CHECKPOINT_SHA256 } from '@/lib/platform/host/desktopBridgeContract';
import { SAM31_CHECKPOINT_SHA256 } from '@/lib/segmentation/localSamIdentity';

const CLI = { id: 'claude', installed: true, version: '2.1.0+b3', signedIn: 'yes' };
const LIST = { clis: [CLI, { id: 'agy', installed: false, signedIn: 'unknown' }] };
const SETUP = {
  runtime: 'repo', sandbox: 'image-missing', planner: { chosen: 'codex-cli', choices: ['codex-cli', 'gemini'] },
  keyUse: { openai: true, gemini: false }, nativeModels: 'not-configured',
};
const reply = (channel: DesktopChannel, value: unknown) => parseResponse(channel, { ok: true, value }).ok;
const request = (channel: DesktopChannel, value: unknown) => parseRequest(channel, value).ok;

describe('accounts channels', () => {
  it.each(['accounts.list', 'accounts.refresh'] as const)('%s takes nothing and answers the closed list', (channel) => {
    expect(request(channel, {})).toBe(true);
    expect(request(channel, { id: 'claude' })).toBe(false);
    expect(parseResponse(channel, { ok: true, value: LIST })).toEqual({ ok: true, value: LIST });
    expect(reply(channel, { clis: [] })).toBe(true);
    expect(reply(channel, { ...LIST, extra: 1 })).toBe(false);
    expect(reply(channel, { clis: [{ ...CLI, path: '/bin/claude' }] })).toBe(false);
    expect(reply(channel, { clis: [{ ...CLI, id: 'cursor' }] })).toBe(false);
    expect(reply(channel, { clis: [{ ...CLI, signedIn: 'maybe' }] })).toBe(false);
    expect(reply(channel, { clis: [CLI, CLI] })).toBe(false);
    expect(reply(channel, { clis: ['claude', 'codex', 'gemini', 'agy', 'claude'].map(id => ({ id, installed: true, signedIn: 'no' })) })).toBe(false);
    for (const version of ['1 2', '', 'x'.repeat(65), '1;rm', 7]) expect(reply(channel, { clis: [{ ...CLI, version }] }), String(version)).toBe(false);
    expect(reply(channel, { clis: [{ ...CLI, token: 'abc' }] })).toBe(false);
    expect(reply(channel, { clis: [{ ...CLI, key: 'abc' }] })).toBe(false);
    expect(reply(channel, { clis: [], value: 'abc' })).toBe(false);
  });

  it('says where a tool was refused only for one that is not installed, and only when asked', () => {
    const at = (refusedAt: unknown, installed = false) => ({ clis: [{ id: 'agy', installed, signedIn: 'unknown', refusedAt }] });
    for (const channel of ['accounts.list', 'accounts.refresh'] as const) {
      expect(request(channel, { refusals: true })).toBe(true);
      expect(request(channel, { refusals: false })).toBe(false);
      expect(parseResponse(channel, { ok: true, value: at('~/shared') })).toEqual({ ok: true, value: at('~/shared') });
      expect(reply(channel, at('/opt/homebrew/bin'))).toBe(true);
      expect(reply(channel, at('~/shared', true))).toBe(false);
      for (const bad of ['', 'shared', '~other/x', '/a\nb', `/${'x'.repeat(1024)}`, null]) expect(reply(channel, at(bad)), String(bad)).toBe(false);
    }
  });

  it('says what pays only for a claude that is signed in, and only when asked', () => {
    const of = (more: object) => ({ clis: [{ id: 'claude', installed: true, signedIn: 'yes', ...more }] });
    expect([request('accounts.list', { signIns: true }), request('accounts.list', { signIns: false }), request('accounts.list', { plans: true })]).toEqual([true, false, false]);
    expect(parseResponse('accounts.list', { ok: true, value: of({ paidBy: 'plan' }) })).toEqual({ ok: true, value: of({ paidBy: 'plan' }) });
    expect([of({ paidBy: 'billed' }), of({ paidBy: 'max' }), of({ paidBy: 'plan', signedIn: 'no' }), of({ paidBy: 'plan', id: 'codex' })].map(one => reply('accounts.list', one))).toEqual([true, false, false, false]);
  });

  it('accounts.signIn takes one closed id and answers nothing', () => {
    expect(request('accounts.signIn', { id: 'gemini' })).toBe(true);
    for (const bad of [{}, { id: 'cursor' }, { id: 'gemini', args: [] }, { id: 1 }, null]) expect(request('accounts.signIn', bad)).toBe(false);
    expect(reply('accounts.signIn', null)).toBe(true);
    expect(reply('accounts.signIn', { value: 'x' })).toBe(false);
    for (const code of ['not-found', 'unavailable'] as const) expect(parseResponse('accounts.signIn', { ok: false, code })).toEqual({ ok: false, code });
  });

  it('accounts.changed carries the list payload and drops anything else', () => {
    expect(parseEvent('accounts.changed', LIST)).toEqual(LIST);
    expect(parseEvent('accounts.changed', { ...LIST, key: 'x' })).toBeUndefined();
    expect(parseEvent('accounts.changed', { clis: [CLI, CLI] })).toBeUndefined();
  });
});

describe('keys.describe and keys.test', () => {
  it('describe answers four-character hints, unique per provider', () => {
    expect(request('keys.describe', {})).toBe(true);
    expect(request('keys.describe', { provider: 'openai' })).toBe(false);
    expect(reply('keys.describe', { providers: [{ provider: 'openai', hint: 'aB_-' }, { provider: 'gemini', hint: '0123' }] })).toBe(true);
    for (const hint of ['abc', 'abcde', 'ab.d', 'ab d', '', 'é123', 4]) {
      expect(reply('keys.describe', { providers: [{ provider: 'openai', hint }] }), String(hint)).toBe(false);
    }
    expect(reply('keys.describe', { providers: [{ provider: 'openai', hint: 'abcd' }, { provider: 'openai', hint: 'wxyz' }] })).toBe(false);
    expect(reply('keys.describe', { providers: [{ provider: 'other', hint: 'abcd' }] })).toBe(false);
    expect(reply('keys.describe', { providers: [{ provider: 'openai', hint: 'abcd', value: 'sk-xxxxxxxxxxxxxxxxxxxxxxxx' }] })).toBe(false);
    expect(reply('keys.describe', { providers: [{ provider: 'openai', hint: 'abcd', key: 'x' }] })).toBe(false);
    expect(reply('keys.describe', { providers: [], key: 'x' })).toBe(false);
  });

  it('test takes a provider and answers one closed result, never a value or key', () => {
    expect(request('keys.test', { provider: 'gemini' })).toBe(true);
    for (const bad of [{}, { provider: 'x' }, { provider: 'gemini', value: 'k' }]) expect(request('keys.test', bad)).toBe(false);
    for (const result of ['ok', 'rejected', 'rate-limited', 'unreachable', 'failed']) expect(reply('keys.test', { result }), result).toBe(true);
    for (const bad of [{ result: 'maybe' }, { result: 'ok', value: 'k' }, { result: 'ok', key: 'k' }, { result: 'ok', message: 'x' }, {}]) expect(reply('keys.test', bad)).toBe(false);
  });
});

describe('engine setup channels', () => {
  const setupChannels = ['engine.setup', 'engine.configure', 'engine.startSandbox'] as const;

  it.each(setupChannels)('%s answers the exact setup shape', (channel) => {
    expect(parseResponse(channel, { ok: true, value: SETUP })).toEqual({ ok: true, value: SETUP });
    expect(reply(channel, { ...SETUP, planner: { chosen: null, choices: [] } })).toBe(true);
    expect(reply(channel, { ...SETUP, extra: 1 })).toBe(false);
    expect(reply(channel, { ...SETUP, key: 'k' })).toBe(false);
    expect(reply(channel, { ...SETUP, value: 'k' })).toBe(false);
    expect(reply(channel, { ...SETUP, runtime: 'docker' })).toBe(false);
    expect(reply(channel, { ...SETUP, sandbox: 'broken' })).toBe(false);
    expect(reply(channel, { ...SETUP, nativeModels: 'yes' })).toBe(false);
    expect(reply(channel, { ...SETUP, planner: { chosen: 'cursor', choices: [] } })).toBe(false);
    expect(reply(channel, { ...SETUP, planner: { chosen: undefined, choices: [] } })).toBe(false);
    expect(reply(channel, { ...SETUP, planner: { chosen: null, choices: ['openai', 'openai'] } })).toBe(false);
    expect(reply(channel, { ...SETUP, planner: { chosen: null, choices: ['x'] } })).toBe(false);
    expect(reply(channel, { ...SETUP, planner: { chosen: null, choices: [], key: 'k' } })).toBe(false);
    expect(reply(channel, { ...SETUP, keyUse: { openai: true } })).toBe(false);
    expect(reply(channel, { ...SETUP, keyUse: { openai: 1, gemini: false } })).toBe(false);
    expect(reply(channel, { ...SETUP, keyUse: { openai: true, gemini: false, key: 'k' } })).toBe(false);
  });

  it('setup and startSandbox take nothing', () => {
    for (const channel of ['engine.setup', 'engine.startSandbox'] as const) {
      expect(request(channel, {})).toBe(true);
      expect(request(channel, { force: true })).toBe(false);
    }
  });

  it('configure needs at least one known key and closed values', () => {
    expect(request('engine.configure', {})).toBe(false);
    expect(request('engine.configure', { planner: 'claude-cli' })).toBe(true);
    expect(request('engine.configure', { keyUse: { provider: 'openai', allowed: true } })).toBe(true);
    expect(request('engine.configure', { planner: 'gemini', keyUse: { provider: 'gemini', allowed: false } })).toBe(true);
    for (const bad of [
      { planner: 'cursor' }, { planner: null }, { planner: undefined }, { keyUse: undefined }, { keyUse: { provider: 'openai' } },
      { keyUse: { provider: 'x', allowed: true } }, { keyUse: { provider: 'openai', allowed: 'yes' } },
      { keyUse: { provider: 'openai', allowed: true, value: 'k' } }, { planner: 'openai', model: 'x' }, null,
    ]) expect(request('engine.configure', bad), JSON.stringify(bad)).toBe(false);
  });
});

describe('review round 1 fixes', () => {
  const withPlanner = (planner: unknown, keyUse = { openai: false, gemini: false }) => ({ ...SETUP, planner, keyUse });

  it('engine setup replies never show a key-backed planner chosen while its key switch is off', () => {
    expect(reply('engine.setup', withPlanner({ chosen: 'openai', choices: ['openai'] }))).toBe(false);
    expect(reply('engine.setup', withPlanner({ chosen: 'gemini', choices: ['gemini'] }))).toBe(false);
    expect(reply('engine.setup', withPlanner({ chosen: 'openai', choices: ['openai'] }, { openai: true, gemini: false }))).toBe(true);
    expect(reply('engine.configure', withPlanner({ chosen: 'openai', choices: ['openai'] }))).toBe(false);
  });

  it('engine setup replies name a chosen planner only from its choices', () => {
    expect(reply('engine.setup', { ...SETUP, planner: { chosen: 'codex-cli', choices: ['claude-cli'] } })).toBe(false);
    expect(reply('engine.setup', { ...SETUP, planner: { chosen: null, choices: ['claude-cli'] } })).toBe(true);
  });

  it('a version cannot carry a token-shaped string', () => {
    const token = 'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKlMnO';
    expect(token).toHaveLength(64);
    expect(reply('accounts.list', { clis: [{ ...CLI, version: token }] })).toBe(false);
    expect(reply('accounts.list', { clis: [{ ...CLI, version: '2.1.0+b3' }] })).toBe(true);
  });

  it('a sparse array is refused, not passed on with holes', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(reply('accounts.list', { clis: [, CLI] })).toBe(false);
    expect(reply('accounts.list', { clis: new Array(2) })).toBe(false);
    expect(reply('keys.describe', { providers: new Array(1) })).toBe(false);
    expect(parseEvent('accounts.changed', { clis: new Array(2) })).toBeUndefined();
  });

  it('a CLI that is not installed cannot be signed in or carry a version', () => {
    expect(reply('accounts.list', { clis: [{ id: 'claude', installed: false, version: '1.0', signedIn: 'yes' }] })).toBe(false);
    expect(reply('accounts.list', { clis: [{ id: 'claude', installed: false, signedIn: 'yes' }] })).toBe(false);
    expect(reply('accounts.list', { clis: [{ id: 'claude', installed: false, version: '1.0', signedIn: 'unknown' }] })).toBe(false);
    expect(reply('accounts.list', { clis: [{ id: 'claude', installed: false, signedIn: 'unknown' }] })).toBe(true);
  });
});

describe('desktopBridgeContract.samIdentity', () => {
  // desk-samidseam: the contract imports nothing, so it carries its own copy of the SAM 3.1 checkpoint hash for the
  // desktop shell (desktop/ may import only the contract from src/, ADR 0255). This pins the copy to the one source.
  // The desktop call site is `sam31CoremlCacheRoot` in desktop/src/sections/models.ts; models.coreml.test.ts
  // ("matches sam31Runner") checks it picks the same cache as sam31Runner, which reads localSamIdentity's value.
  describe('desktop SAM 3.1 checkpoint identity', () => {
    it('the contract copy equals localSamIdentity', () => {
      expect(DESKTOP_SAM31_CHECKPOINT_SHA256).toBe(SAM31_CHECKPOINT_SHA256);
      expect(DESKTOP_SAM31_CHECKPOINT_SHA256).toMatch(/^[0-9a-f]{64}$/u);
    });
  });
});
