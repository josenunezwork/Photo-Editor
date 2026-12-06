import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { PROJECT_METHOD_AUTHORING, PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import {
  createMethodAuthoringRun, installedMethodAuthoringCatalog, MethodAuthoringBeforePaidDispatch, MethodAuthoringProposalRejected,
  type MethodAuthoringAdmission, type MethodAuthorLedger, type MethodAuthoringRecipient,
} from './methodAuthoring';
import { installFakeAgyCli, installFakeCodexCli, type FakeMethodAuthorCli } from './methodAuthoringFakeCli';
import { createAgyCliMethodAuthor, createCodexCliMethodAuthor, readAgyMethodAuthorAnswer } from './methodAuthoringSubscriptionProvider';

const png = (value: number) => Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: Uint8Array.from([value, 0, 0, 255]) })).toString('base64');
const samples = [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample' as const, width: 1, height: 1, dataUrl: `data:image/png;base64,${png(n)}` }));
const sent = samples.map(sample => sample.dataUrl.split(',')[1]!);

async function admission(recipient: MethodAuthoringRecipient, milliseconds: number = PROJECT_METHOD_AUTHORING.milliseconds): Promise<MethodAuthoringAdmission> {
  const catalog = await installedMethodAuthoringCatalog();
  return { runId: 'subscription-author', request: 'Centre the products on white', references: '', samples, recipient,
    capMicros: PROJECT_METHOD_AUTHORING.capMicros, expiresAt: Date.now() + milliseconds,
    catalog: { ...catalog, proofMode: 'browser', helpers: catalog.helpers.filter(helper => helper.op !== 'cutout-subject' && helper.op !== 'reference-tone') } };
}
async function proposal(): Promise<string> {
  const { definition } = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Sample proposal', request: 'Centre products' });
  if (definition.schema !== 'general-image-method-v6') throw new Error('Fixture must be v6.');
  return JSON.stringify({ ...definition, artifact: { ...definition.artifact,
    checks: definition.artifact.checks.map(check => check.metric === 'background-residual' ? { ...check, maximum: 4 } : check) } });
}
function ledgerRun(input: MethodAuthoringAdmission) {
  const saved: MethodAuthorLedger[] = [];
  return { saved, run: createMethodAuthoringRun(input, { persist: async ledger => { saved.push(ledger); } }) };
}
const signal = () => new AbortController().signal;

let root: string;
let agy: FakeMethodAuthorCli;
let codex: FakeMethodAuthorCli;
beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'method-author-cli-'));
  agy = await installFakeAgyCli(root);
  codex = await installFakeCodexCli(root);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const agyAuthor = (options: Parameters<typeof createAgyCliMethodAuthor>[0] = {}) => createAgyCliMethodAuthor({
  executablePath: agy.path, executableProfile: { version: 'custom', ...agy.profile }, model: 'gemini-test-low', ...options });
const codexAuthor = () => createCodexCliMethodAuthor({
  executablePath: codex.path, executableProfile: { version: 'custom', ...codex.profile }, model: 'gpt-test' });

describe('Antigravity look author', () => {
  it('sends exactly the admitted copies once, settles at zero and names the recipient in the ledger', async () => {
    await agy.setAnswer(await proposal());
    const input = await admission('agy-cli');
    const { run, saved } = ledgerRun(input);
    const onDispatch = vi.fn(async () => { expect(await agy.turns()).toHaveLength(0); });
    const method = await run.call(agyAuthor(), samples, signal(), onDispatch);
    expect(method.schema).toBe('general-image-method-v6');
    expect(onDispatch).toHaveBeenCalledOnce();
    const turns = await agy.turns();
    expect(turns).toHaveLength(1);
    expect(turns[0]!.images).toEqual(sent);
    expect(turns[0]!.model).toBe('gemini-test-low');
    expect(turns[0]!.text).toContain('Centre the products on white');
    expect(saved[0]!.calls[0]).toMatchObject({ status: 'reserved', reservedMicros: PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS, recipient: 'agy-cli' });
    expect(run.ledger()).toMatchObject({ halted: false, calls: [{ ordinal: 1, status: 'actual', chargedMicros: 0, recipient: 'agy-cli', model: 'gemini-test-low',
      usage: { inputTokens: 100, outputTokens: 10 } }] });
  }, 30_000);

  it('counts every subscription turn against the four-call cap and refuses a fifth without starting the CLI', async () => {
    await agy.setAnswer('{"not":"a method"}');
    const { run } = ledgerRun(await admission('agy-cli'));
    const author = agyAuthor();
    for (let call = 1; call <= PROJECT_METHOD_AUTHORING.calls; call++) {
      await expect(run.call(author, samples, signal())).rejects.toBeInstanceOf(MethodAuthoringProposalRejected);
      expect(await agy.turns()).toHaveLength(call);
    }
    await expect(run.call(author, samples, signal())).rejects.toThrow(/call cap/);
    expect(await agy.turns()).toHaveLength(PROJECT_METHOD_AUTHORING.calls);
    expect(run.ledger().calls.map(call => [call.status, call.chargedMicros])).toEqual(Array.from({ length: PROJECT_METHOD_AUTHORING.calls }, () => ['actual', 0]));
  }, 60_000);

  it('ends a silent turn at the admission expiry, leaves the call unsettled and allows no retry', async () => {
    await agy.setAnswer('HANG');
    const { run } = ledgerRun(await admission('agy-cli', 6_000));
    const author = agyAuthor();
    const started = performance.now();
    await expect(run.call(author, samples, signal())).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(run.ledger()).toMatchObject({ halted: true, calls: [{ status: 'uncertain', chargedMicros: PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS }] });
    await expect(run.call(author, samples, signal())).rejects.toThrow(/call cap|stopped/);
    expect(await agy.turns()).toHaveLength(1);
  }, 30_000);

  it('stops after a signed-out turn instead of sending the samples again', async () => {
    await agy.setAnswer('AUTH');
    const { run } = ledgerRun(await admission('agy-cli'));
    const author = agyAuthor();
    await expect(run.call(author, samples, signal())).rejects.toThrow(/Antigravity CLI/);
    await expect(run.call(author, samples, signal())).rejects.toThrow(/call cap|stopped/);
    expect(await agy.turns()).toHaveLength(1);
    expect(run.ledger().halted).toBe(true);
  }, 30_000);

  it('admits nothing from a turn that attempted a tool', async () => {
    await agy.setAnswer('TOOL');
    const result = await agyAuthor().dispatch(await admission('agy-cli'), samples, signal());
    expect(result).toMatchObject({ method: null, actualMicros: 0 });
  }, 30_000);

  it.each(['openai', 'codex-cli', 'gemini'] as const)('refuses a grant for %s before the CLI starts or the call is counted as sent', async recipient => {
    const onDispatch = vi.fn();
    await expect(agyAuthor().dispatch(await admission(recipient), samples, signal(), onDispatch)).rejects.toBeInstanceOf(MethodAuthoringBeforePaidDispatch);
    expect(onDispatch).not.toHaveBeenCalled();
    expect(await agy.turns()).toHaveLength(0);
  });

  it('refuses copies that differ from the admitted ones before the CLI starts', async () => {
    const onDispatch = vi.fn();
    const other = [...samples.slice(0, 2), { ...samples[2]!, dataUrl: `data:image/png;base64,${png(99)}` }];
    await expect(agyAuthor().dispatch(await admission('agy-cli'), other, signal(), onDispatch)).rejects.toBeInstanceOf(MethodAuthoringBeforePaidDispatch);
    expect(onDispatch).not.toHaveBeenCalled();
    expect(await agy.turns()).toHaveLength(0);
  });

  it('refuses an executable that is not the configured build before anything is sent', async () => {
    const onDispatch = vi.fn();
    const author = agyAuthor({ executableProfile: { version: 'custom', ...agy.profile, sha256: 'f'.repeat(64) } });
    await expect(author.dispatch(await admission('agy-cli'), samples, signal(), onDispatch)).rejects.toBeInstanceOf(MethodAuthoringBeforePaidDispatch);
    expect(onDispatch).not.toHaveBeenCalled();
    expect(await agy.turns()).toHaveLength(0);
  });
});

describe('ACP transcript reader', () => {
  const frame = (value: object) => JSON.stringify({ jsonrpc: '2.0', ...value });
  const chunk = (text: string) => frame({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
  const opening = [frame({ id: 1, result: {} }), frame({ id: 2, result: { sessionId: 's' } }), frame({ id: 3, result: {} })];
  const closing = frame({ id: 6, result: { stopReason: 'end_turn', usage: { inputTokens: 5, outputTokens: 2 } } });
  const read = (lines: readonly string[]) => readAgyMethodAuthorAnswer(Buffer.from(lines.join('\n') + '\n'));

  it('joins the message of a complete tool-free turn', () => {
    expect(read([...opening, chunk('{"a":'), chunk('1}'), closing])).toEqual({ text: '{"a":1}', usage: { inputTokens: 5, outputTokens: 2, cachedInputTokens: 0, cacheWriteTokens: 0 } });
  });
  it.each([
    ['a tool call', [...opening, frame({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call' } } }), chunk('{}'), closing]],
    ['a permission request', [...opening, frame({ id: 9, method: 'session/request_permission', params: {} }), chunk('{}'), closing]],
    ['a protocol error', [...opening, chunk('{}'), frame({ id: 6, error: { code: 1 } })]],
    ['an unfinished turn', [...opening, chunk('{}'), frame({ id: 6, result: { stopReason: 'max_tokens' } })]],
    ['a missing model step', [opening[0]!, opening[1]!, chunk('{}'), closing]],
    ['output after the turn ended', [...opening, closing, chunk('{}')]],
    ['another session', [...opening, frame({ method: 'session/update', params: { sessionId: 'other', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '{}' } } } }), closing]],
  ])('admits no answer from %s', (_name, lines) => {
    expect(read(lines).text).toBeNull();
  });
});

describe('Codex look author', () => {
  it('sends exactly the admitted copies once through the subscription sign-in and settles at zero', async () => {
    await codex.setAnswer(await proposal());
    const { run } = ledgerRun(await admission('codex-cli'));
    const method = await run.call(codexAuthor(), samples, signal());
    expect(method.schema).toBe('general-image-method-v6');
    const turns = await codex.turns();
    expect(turns).toHaveLength(1);
    expect(turns[0]!.images).toEqual(sent);
    expect(turns[0]!.argv).toContain('forced_login_method="chatgpt"');
    expect(turns[0]!.text).toContain('Centre the products on white');
    expect(run.ledger()).toMatchObject({ halted: false, calls: [{ status: 'actual', chargedMicros: 0, recipient: 'codex-cli', model: 'gpt-test' }] });
  }, 30_000);

  it.each(['openai', 'agy-cli'] as const)('refuses a grant for %s before the CLI starts', async recipient => {
    const onDispatch = vi.fn();
    await expect(codexAuthor().dispatch(await admission(recipient), samples, signal(), onDispatch)).rejects.toBeInstanceOf(MethodAuthoringBeforePaidDispatch);
    expect(onDispatch).not.toHaveBeenCalled();
    expect(await codex.turns()).toHaveLength(0);
  });
});
