import Ajv from 'ajv';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import {
  createMethodAuthoringRun,
  installedMethodAuthoringCatalog,
  prepareMethodAuthoringContract,
  projectMethodAuthoringImages,
  validateAuthoredMethod,
  MethodAuthoringBeforePaidDispatch,
  MethodAuthoringProposalRejected,
  type MethodAuthoringAdmission,
  type MethodAuthorLedger,
  type MethodAuthoringRecipient,
} from './methodAuthoring';
import { createOpenAIMethodAuthor } from './methodAuthoringProvider';
import { upperModelCostMicros } from './providerRouting';
import { mkdtemp, readFile, rm, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMethodAuthoringCli } from './methodAuthoringCli';
import {
  PROJECT_METHOD_AUTHORING,
  PROJECT_METHOD_AUTHORING_SUBSCRIPTION_RESERVE_MICROS,
} from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { installFakeAgyCli, installFakeCodexCli, type FakeMethodAuthorCli } from './methodAuthoringFakeCli';
import {
  createAgyCliMethodAuthor,
  createCodexCliMethodAuthor,
  readAgyMethodAuthorAnswer,
} from './methodAuthoringSubscriptionProvider';
import {
  digestGeneralImageMethodDefinition,
  digestGeneralImageMethodInvocation,
} from '@/lib/automation/generalImage/methodProtocol';
import type {
  GeneralImageMethodDefinition,
  GeneralImageMethodInvocation,
} from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { methodContext, validImageMethodExecution, validMethodExecution } from './methodExecution';
import { isRecord } from '@/lib/guards';
import { parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import { generalImageMethodSchemas } from './methodSchema';
import { bindPreparedReferenceAssets } from './preparedReferenceAssets';

const conservativeSolCost = upperModelCostMicros('gpt-6.1-sol', 1000, 100);

const digest = 'a'.repeat(64);
const samples = [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample' as const, width: 1, height: 1, dataUrl: `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: Uint8Array.from([n, 0, 0, 255]) })).toString('base64')}` }));

it('advertises source preservation as an exact required check in the catalogue authoring schema', async () => {
  const contract = prepareMethodAuthoringContract({
    ...input(), catalog: await installedMethodAuthoringCatalog(), recipient: 'codex-cli',
  }, samples, 'codex-cli');
  const schema = contract.schema as {
    properties: { artifact: { properties: { checks: { items: { anyOf: Array<{ properties: Record<string, unknown> }> } } } } };
  };
  const check = schema.properties.artifact.properties.checks.items.anyOf.find(
    variant => JSON.stringify(variant.properties.metric) === JSON.stringify({ type: 'string', enum: ['source-preservation'] }),
  );
  expect(check?.properties).toMatchObject({
    required: { type: 'boolean', enum: [true] }, maximum: { type: 'number', enum: [0] },
  });
});
const unrelated = { ...samples[0]!, id: 'unrelated', dataUrl: `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: Uint8Array.from([99, 0, 0, 255]) })).toString('base64')}` };
const catalog = { revision: 'project-method-local-v1', helpers: [{ op: 'measure-source' as const, revision: 'measure-v1', digest }], checks: [{ metric: 'output-size' as const, revision: 'size-v1', digest }], requiredChecks: ['output-size' as const], recipeSteps: [{ type: 'fit-to-window' as const }], limits: { steps: 8, pixels: 100000000, bytes: 400000000, memoryBytes: 4000000000, checks: 8, milliseconds: 120000 } };
const input = () => ({ runId: 'author-1', request: 'Preserve products and inspect output size', references: 'Preserve original tone; no reference image', samples, catalog, recipient: 'openai' as const, capMicros: 2000000, expiresAt: Date.now() + 1200000 });
const method = () => ({ schema: 'general-image-method-v6', name: 'Product size check', purpose: 'Check product output size', appliesWhen: 'Product photo', excludes: 'Unresolved product detail', guidance: 'Review the result', parameters: [], referenceSlots: [], artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null, targetProfile: { width: 1200, height: 1200, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: { ...catalog.limits }, helpers: [{ ...catalog.helpers[0], measurement: 'subject-bounds' }], recipe: { id: 'product', name: 'Product', description: 'Check product', loop: 'product-cleanup', tags: [], steps: catalog.recipeSteps }, checks: [{ ...catalog.checks[0], scope: 'output', unit: 'pixels', required: true }], onCheckFailure: 'needs-check', subjectPrompt: null } });
const signal = () => new AbortController().signal;

describe('sample-only method authoring', () => {
  it('hashes preflight and generation contracts together as independent data', async () => {
    const admission = input();
    const contracts = [
      prepareMethodAuthoringContract(admission, samples, 'preflight'),
      prepareMethodAuthoringContract(admission, samples, 'generation'),
    ];
    const budget = AUTOMATION_CORE_BUDGETS.parser;
    expect(await digestCanonicalJson(contracts, budget)).toBe(await digestCanonicalJson(JSON.parse(JSON.stringify(contracts)), budget));
  });
  it('offers a closed provider schema that matches the strict v6 reader', () => {
    const contract = prepareMethodAuthoringContract(input(), samples, 'preflight');
    const validate = new Ajv().compile(contract.schema);
    expect(validate(method()), JSON.stringify(validate.errors)).toBe(true);
    const emptyRecipe = method(); emptyRecipe.artifact.recipe.steps = [];
    expect(validate(emptyRecipe)).toBe(false);
    expect(() => validateAuthoredMethod(emptyRecipe, input())).toThrow();
    const named = method(); (named.artifact as Record<string, unknown>).subjectPrompt = 'bottle';
    expect(validate(named)).toBe(true);
    expect(validateAuthoredMethod(named, input()).artifact.subjectPrompt).toBe('bottle');
    expect(validateAuthoredMethod(method(), input()).artifact).not.toHaveProperty('subjectPrompt');
    const pet = method(); (pet.artifact as Record<string, unknown>).subjectPrompt = 'dog';
    expect(() => validateAuthoredMethod(pet, input())).toThrow();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      const v = node as Record<string, unknown>;
      if (v.type === 'object') {
        expect(v.additionalProperties).toBe(false);
        expect(new Set(v.required as string[])).toEqual(new Set(Object.keys(v.properties as object)));
      }
      Object.values(v).forEach(walk);
    };
    walk(contract.schema);
  });
  it('refuses the device-only shadow choice in the provider schema and proposal validator', () => {
    const savedLook = method();
    savedLook.artifact.targetProfile.shadow = 'add';
    const validate = new Ajv().compile(prepareMethodAuthoringContract(input(), samples, 'generation').schema);
    expect(validate(savedLook)).toBe(false);
    expect(() => validateAuthoredMethod(savedLook, input())).toThrow(/local capability catalog/);
  });
  it('refuses a reservation above the remaining cap before dispatch', async () => {
    const author = { recipient: 'openai' as const, model: 'test', reserveMicros: 700000, dispatch: vi.fn(async () => ({ method: method(), actualMicros: 1 })) };
    const admitted = input(); const run = createMethodAuthoringRun(admitted, { persist: async () => undefined });
    await run.call(author, samples, signal()); await run.call(author, samples, signal());
    await expect(run.call(author, samples, signal())).rejects.toThrow(/cost cap/);
    expect(author.dispatch).toHaveBeenCalledTimes(2);
    expect(run.ledger().calls.reduce((n, c) => n + c.reservedMicros, 0)).toBe(1400000);
  });
  it('first refuses unrelated targets before preflight, generation and CLI projection', async () => {
    const admitted = input();
    for (const stage of ['preflight', 'generation', 'codex-cli', 'claude-cli', 'gemini'] as const) {
      expect(() => prepareMethodAuthoringContract({ ...admitted, recipient: stage === 'preflight' || stage === 'generation' ? 'openai' : stage }, [...samples, unrelated], stage)).toThrow(/sample/i);
    }
    const fetcher = vi.fn();
    const author = createOpenAIMethodAuthor({ key: 'test', fetcher });
    const run = createMethodAuthoringRun(admitted, { persist: async () => undefined });
    await expect(run.call(author, [...samples, unrelated], signal())).rejects.toThrow(/sample/i);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('preflight, generation and CLI arguments contain exactly the admitted copies', async () => {
    const admitted = input(); const bodies: string[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'].map(id => ({ id })) });
      bodies.push(String(init?.body));
      return String(url).endsWith('/input_tokens') ? Response.json({ input_tokens: 1000 }) : Response.json({ model: 'gpt-6.1-sol', status: 'completed', service_tier: 'default', output_text: JSON.stringify(method()), usage: { input_tokens: 1000, output_tokens: 100 } });
    });
    const run = createMethodAuthoringRun(admitted, { persist: async () => undefined });
    expect((await run.call(createOpenAIMethodAuthor({ key: 'test', fetcher }), samples, signal())).schema).toBe('general-image-method-v6');
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      for (const sample of samples) expect(body).toContain(sample.dataUrl);
      expect(body).not.toContain(unrelated.dataUrl);
      expect(body).not.toContain('image_generation');
    }
    for (const stage of ['codex-cli', 'claude-cli', 'gemini'] as const) {
      const projected = projectMethodAuthoringImages({ ...admitted, recipient: stage }, samples, stage);
      expect(projected.images.map(i => i.bytes.toString())).toEqual(samples.map(i => Buffer.from(i.dataUrl.split(',')[1]!, 'base64').toString()));
      expect(JSON.stringify(projected)).not.toContain('unrelated');
    }
    expect(run.ledger().calls[0]).toMatchObject({ status: 'actual', chargedMicros: conservativeSolCost });
  });
  it.each([
    { responseModel: 'gpt-6.1-sol-2026-01-15', accepted: true },
    { responseModel: 'gpt-6.1-sol-other-2026-01-15', accepted: false },
    { responseModel: 'gpt-6.1-sol-2026-01-15-extra', accepted: false },
    { responseModel: 'gpt-6.1-terra-2026-01-15', accepted: false },
  ])('accepts only the requested alias or its dated snapshot ($responseModel)', async ({ responseModel, accepted }) => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/models')) return Response.json({ data: ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'].map(id => ({ id })) });
      if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 1000 });
      return Response.json({ model: responseModel, status: 'completed', service_tier: 'default', output_text: JSON.stringify(method()), usage: { input_tokens: 1000, output_tokens: 100 } });
    });
    const result = await createOpenAIMethodAuthor({ key: 'test', fetcher }).dispatch(input(), samples, signal());
    if (accepted) expect(result).toMatchObject({ model: responseModel, method: method(), actualMicros: conservativeSolCost });
    else expect(result).toMatchObject({ method: null, actualMicros: null });
  });
  it('settles at the routing ceiling even when usage reports cache hits and writes', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/models')) return Response.json({ data: ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'].map(id => ({ id })) });
      if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 1000 });
      return Response.json({ model: 'gpt-6.1-sol', status: 'completed', service_tier: 'default', output_text: JSON.stringify(method()),
        usage: { input_tokens: 1000, output_tokens: 100, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 100 } } });
    });
    const run = createMethodAuthoringRun(input(), { persist: async () => undefined });
    await run.call(createOpenAIMethodAuthor({ key: 'test', fetcher }), samples, signal());
    expect(run.ledger().calls[0]).toMatchObject({ status: 'actual', chargedMicros: conservativeSolCost,
      usage: { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 200, cacheWriteTokens: 100 } });
  });
  it.each([[[]], [['gpt-7-sol']]])('preflights the newest priced Sol alias beside unpriced %j and settles its dated snapshot at its own published price', async newer => {
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: ['gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', ...newer].map(id => ({ id })) });
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'gpt-6.2-sol' });
      if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 1000 });
      expect(JSON.parse(String(init?.body))).toMatchObject({ max_output_tokens: 8192, service_tier: 'default', store: false });
      return Response.json({ model: 'gpt-6.2-sol-2026-11-17', status: 'completed', service_tier: 'default', output_text: JSON.stringify(method()),
        usage: { input_tokens: 1000, output_tokens: 100, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 500, cache_write_tokens_details: { ttl_30m_tokens: 500, ttl_12h_tokens: 0 } } } });
    });
    const run = createMethodAuthoringRun(input(), { persist: async () => undefined });
    await run.call(createOpenAIMethodAuthor({ key: 'test', fetcher }), samples, signal());
    expect(upperModelCostMicros('gpt-6.2-sol', 1000, 100)).toBe(3500);
    expect(run.ledger().calls[0]).toMatchObject({ model: 'gpt-6.2-sol-2026-11-17', reservedMicros: 500_000, status: 'actual', chargedMicros: 3250 });
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/v1/models', '/v1/responses/input_tokens', '/v1/responses']);
  });
  it('sends nothing but the model list when the priced Sol is gone and only an unpriced newer one is listed', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request) => Response.json({ data: [{ id: 'gpt-6.1-sol' }, { id: 'gpt-7-sol' }] }));
    const run = createMethodAuthoringRun(input(), { persist: async () => undefined });
    await expect(run.call(createOpenAIMethodAuthor({ key: 'test', fetcher }), samples, signal())).rejects.toThrow();
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/v1/models']);
  });
  it('the fifth call refuses without preflight or a new request and reserves no more than $2', async () => {
    const author = { recipient: 'openai' as const, model: 'test', reserveMicros: 400000, dispatch: vi.fn(async () => ({ method: method(), actualMicros: 1000 })) };
    const admitted = input(); const run = createMethodAuthoringRun(admitted, { persist: async () => undefined });
    for (let i = 0; i < 4; i++) await run.call(author, samples, signal());
    await expect(run.call(author, samples, signal())).rejects.toThrow(/call/i);
    expect(author.dispatch).toHaveBeenCalledTimes(4);
    expect(run.ledger().calls.reduce((n, c) => n + c.reservedMicros, 0)).toBe(1600000);
    const resumed = createMethodAuthoringRun({ ...input(), expiresAt: admitted.expiresAt }, { persist: async () => undefined, ledger: run.ledger() });
    await expect(resumed.call(author, samples, signal())).rejects.toThrow(/call/i);
  });
  it('reserves durably before dispatch, forbids concurrent calls and stops on uncertainty or over-cap actual', async () => {
    const persist = vi.fn(async () => undefined);
    let release!: (v: { method: unknown; actualMicros: number }) => void;
    const author = { recipient: 'openai' as const, model: 'test', reserveMicros: 500000, dispatch: vi.fn(() => new Promise<{ method: unknown; actualMicros: number }>(resolve => { release = resolve; })) };
    const admitted = input(); const run = createMethodAuthoringRun(admitted, { persist });
    const pending = run.call(author, samples, signal());
    await vi.waitFor(() => expect(author.dispatch).toHaveBeenCalledOnce());
    expect(persist).toHaveBeenCalled();
    await expect(run.call(author, samples, signal())).rejects.toThrow();
    release({ method: method(), actualMicros: 2100000 });
    await expect(pending).rejects.toThrow(/cost/i);
    expect(run.ledger().calls[0]?.chargedMicros).toBe(2100000);
    await expect(run.call(author, samples, signal())).rejects.toThrow();
    const uncertain = createMethodAuthoringRun(admitted, { persist: async () => undefined });
    await expect(uncertain.call({ ...author, dispatch: async () => { throw new Error('network'); } }, samples, signal())).rejects.toThrow();
    expect(uncertain.ledger().calls[0]).toMatchObject({ status: 'uncertain', chargedMicros: 500000 });
    const resumed = createMethodAuthoringRun(admitted, { persist: async () => undefined, ledger: uncertain.ledger() });
    await expect(resumed.call(author, samples, signal())).rejects.toThrow();
  });
  it('rejects invented capabilities, missing checks, oversized limits and executable artifacts', () => {
    const admitted = input();
    expect(validateAuthoredMethod(method(), admitted).schema).toBe('general-image-method-v6');
    const mutate = (change: (v: ReturnType<typeof method>) => void) => { const v = method(); change(v); expect(() => validateAuthoredMethod(v, admitted)).toThrow(); };
    mutate(v => { v.artifact.helpers[0]!.digest = 'b'.repeat(64); });
    mutate(v => { v.artifact.checks[0]!.required = false; });
    mutate(v => { v.artifact.limits.pixels = 200000000; });
    mutate(v => { v.artifact.recipe.steps = []; });
    expect(() => validateAuthoredMethod({ ...method(), artifact: { kind: 'python', program: 'run()' } }, admitted)).toThrow();
  });
});

it('offers real editing helpers with the executor identities rather than measurement-only capability', async () => {
  const { installedMethodAuthoringCatalog } = await import('./methodAuthoring');
  const { localMethodCatalog } = await import('@/lib/automation/generalImage/methodLocalCatalog');
  const installed = await installedMethodAuthoringCatalog();
  expect(installed).toEqual(await localMethodCatalog());
  const admitted = { ...input(), catalog: installed };
  const proposal = method() as unknown as Record<string, unknown>;
  const artifact = proposal.artifact as Record<string, unknown>;
  const helper = (op: string) => installed.helpers.find(h => h.op === op)!;
  const check = (metric: string) => installed.checks.find(c => c.metric === metric)!;
  artifact.helpers = [
    { ...helper('subject-evidence'), policy: 'plain-or-admitted-matte' },
    { ...helper('frame-subject'), margin: 0.1 },
    { ...helper('background-fill'), mode: 'plain-or-admitted-matte' },
    { ...helper('shadow'), preserve: true },
  ];
  artifact.checks = [{ ...check('output-size'), scope: 'output', unit: 'pixels', required: true }, { ...check('source-preservation'), scope: 'subject', unit: 'fraction', maximum: 0, required: true }];
  expect(() => validateAuthoredMethod(proposal, admitted)).toThrow(/omitted required checks.*subject-position.*background-residual/);
  (artifact.checks as unknown[]).push(
    { ...check('subject-position'), scope: 'subject', unit: 'fraction', tolerance: 0.025, required: true },
    { ...check('subject-fill'), scope: 'subject', unit: 'fraction', tolerance: 0.04, required: true },
    { ...check('background-evenness'), scope: 'background', unit: 'channel-rms', maximum: 4, required: true },
    { ...check('background-residual'), scope: 'background', unit: 'channel-rms', maximum: 4, required: true },
  );
  expect(validateAuthoredMethod(proposal, admitted).artifact.helpers.map(h => h.op)).toContain('frame-subject');
  const contract = prepareMethodAuthoringContract(admitted, samples, 'generation');
  expect(contract.metadata).toContain('frame-subject');
  expect(new Ajv().compile(contract.schema)(proposal)).toBe(true);
  (artifact.helpers as { digest: string }[])[0]!.digest = '0'.repeat(64);
  expect(() => validateAuthoredMethod(proposal, admitted)).toThrow(/catalog/);
  expect(new Ajv().compile(contract.schema)(proposal)).toBe(false);
});

describe('methodAuthoringCli', () => {
it('requires visible sample sharing and the matching cap before any provider dispatch', async () => {
  const dispatch = vi.fn();
  await expect(runMethodAuthoringCli([], {}, { recipient: 'openai', model: 'test', reserveMicros: 500000, dispatch })).rejects.toThrow(/share-samples/);
  expect(dispatch).not.toHaveBeenCalled();
});

describe('durable authoring CLI', () => {
  it('records uncertain work before a restart and refuses duplicate output or an automatic retry', async () => {
    const root = await mkdtemp(join(tmpdir(), 'method-author-cli-'));
    try {
      const digest = 'a'.repeat(64);
      const png = Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array(4) })).toString('base64');
      const admission = { runId: 'cli-test', request: 'Inspect product size', references: '', recipient: 'openai', capMicros: 2000000, expiresAt: Date.now() + 1000000,
        samples: [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample', width: 1, height: 1, dataUrl: `data:image/png;base64,${png}` })),
        catalog: { revision: 'project-method-local-v1', helpers: [{ op: 'measure-source', revision: 'v1', digest }], checks: [{ metric: 'output-size', revision: 'v1', digest }], requiredChecks: ['output-size'], recipeSteps: [{ type: 'fit-to-window' }], limits: { steps: 8, pixels: 1000000, bytes: 4000000, memoryBytes: 8000000, checks: 8, milliseconds: 120000 } } };
      const input = join(root, 'admission.json'), out = join(root, 'result');
      await writeFile(input, JSON.stringify(admission));
      const args = ['--admission', input, '--out', out, '--share-samples', '--cap-micros', '2000000'];
      const dispatch = vi.fn(async () => {
        expect(JSON.parse(await readFile(join(out, 'author-ledger.json'), 'utf8')).calls[0].status).toBe('reserved');
        throw new Error('uncertain network');
      });
      const author = { recipient: 'openai' as const, model: 'test', reserveMicros: 500000, dispatch };
      await expect(runMethodAuthoringCli(args, {}, author)).rejects.toThrow('uncertain network');
      const ledger = JSON.parse(await readFile(join(out, 'author-ledger.json'), 'utf8'));
      expect(ledger).toMatchObject({ halted: true, calls: [{ chargedMicros: 500000, status: 'uncertain' }] });
      await expect(runMethodAuthoringCli(args, {}, author)).rejects.toThrow();
      await expect(runMethodAuthoringCli([...args, '--resume'], {}, author)).rejects.toThrow(/call cap/);
      expect(dispatch).toHaveBeenCalledOnce();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe('authoring CLI recipients', () => {
  const digest = 'a'.repeat(64);
  const png = Buffer.from(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array(4) })).toString('base64');
  const admission = (recipient: string) => ({ runId: 'cli-recipient', request: 'Inspect product size', references: '', recipient, capMicros: 2000000, expiresAt: Date.now() + 1000000,
    samples: [1, 2, 3].map(n => ({ id: `sample-${n}`, role: 'sample', width: 1, height: 1, dataUrl: `data:image/png;base64,${png}` })),
    catalog: { revision: 'project-method-local-v1', helpers: [{ op: 'measure-source', revision: 'v1', digest }], checks: [{ metric: 'output-size', revision: 'v1', digest }], requiredChecks: ['output-size'], recipeSteps: [{ type: 'fit-to-window' }], limits: { steps: 8, pixels: 1000000, bytes: 4000000, memoryBytes: 8000000, checks: 8, milliseconds: 120000 } } });
  async function run(recipient: string, author: Parameters<typeof runMethodAuthoringCli>[2], environment: { OPENAI_API_KEY?: string } = {}) {
    const root = await mkdtemp(join(tmpdir(), 'method-author-cli-'));
    try {
      const input = join(root, 'admission.json'), out = join(root, 'result');
      await writeFile(input, JSON.stringify(admission(recipient)));
      await runMethodAuthoringCli(['--admission', input, '--out', out, '--share-samples', '--cap-micros', '2000000'], environment, author);
      return JSON.parse(await readFile(join(out, 'author-ledger.json'), 'utf8')) as { calls: Array<Record<string, unknown>> };
    } finally { await rm(root, { recursive: true, force: true }); }
  }

  it('keeps OpenAI as the only default transport', async () => {
    await expect(run('agy-cli', undefined, { OPENAI_API_KEY: 'test' })).rejects.toThrow(/only the OpenAI authoring transport/);
    await expect(run('codex-cli', undefined, { OPENAI_API_KEY: 'test' })).rejects.toThrow(/only the OpenAI authoring transport/);
  });

  it('refuses an injected transport whose recipient differs from the admission before any dispatch', async () => {
    const dispatch = vi.fn();
    await expect(run('openai', { recipient: 'agy-cli', model: 'test', reserveMicros: 1000, dispatch })).rejects.toThrow(/different recipient/);
    await expect(run('agy-cli', { recipient: 'openai', model: 'test', reserveMicros: 500000, dispatch })).rejects.toThrow(/different recipient/);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('dispatches once through an injected transport for the admitted recipient', async () => {
    const dispatch = vi.fn(async () => ({ method: null, actualMicros: 0 }));
    await expect(run('agy-cli', { recipient: 'agy-cli', model: 'test', reserveMicros: 1000, dispatch })).rejects.toThrow(/Invalid authored recipe method/);
    expect(dispatch).toHaveBeenCalledOnce();
  });
});
});

describe('methodAuthoringSubscriptionProvider', () => {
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
});

describe('methodExecution', () => {
  const definition: GeneralImageMethodDefinition = {
    schema: 'general-image-method-v1', name: 'Recolor', purpose: 'Recolor selected pixels', appliesWhen: 'A matching region exists', excludes: '', guidance: '',
    parameters: [{ name: 'hue', type: 'number', min: 0, max: 360, default: 100 }], referenceSlots: [{ name: 'sample', required: true }],
    artifact: { kind: 'python', program: 'def edit(images, context): return {}' },
  };
  const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'hue', value: 120 }], referenceBindings: [{ name: 'sample', assetId: 'reference' }], targetRegionId: 'region_1' };
  const assets = [{ id: 'source', name: 'source', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, { id: 'reference', name: 'reference', role: 'reference' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' }];
  async function fixture(): Promise<GeneralImageExperimentRequest> {
    return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: (definition.artifact as { program: string }).program, targetRegionId: 'region_1', assets, method: { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) } };
  }

  describe('method execution binding', () => {
    it('admits exact artifact and invocation, and passes scalar and reference bindings as data', async () => {
      const request = await fixture();
      expect(await validMethodExecution(request, assets)).toBe(true);
      expect(methodContext(request)).toEqual({ parameters: { hue: 120 }, referenceBindings: { sample: 'reference' } });
    });
    it('binds a generative method to its exact prompt and service execution context', async () => {
      const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v2', name: 'Material', purpose: 'Change material', appliesWhen: 'Suitable surface', excludes: '', guidance: '', parameters: [{ name: 'fabric', type: 'text', maxLength: 30, default: 'linen' }], referenceSlots: [], artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Use ' }, { kind: 'parameter', name: 'fabric' }] } };
      const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'fabric', value: 'linen' }], referenceBindings: [] };
      const descriptor = { provider: 'gemini', model: 'image', executionRevision: 'gemini-image-jpeg-v1', maxCostMicrosPerCall: 1500000 };
      const method = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation), serviceContextDigest: await digestGeneralImageImageServiceContext(descriptor) };
      const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Use linen', source: assets[0]!, mask: null, maxCostMicros: 1500000, imageService: descriptor, method };
      expect(await validImageMethodExecution(request, descriptor)).toBe(true);
      expect(await validImageMethodExecution({ ...request, prompt: 'Use silk' }, descriptor)).toBe(false);
      expect(await validImageMethodExecution(request, { ...descriptor, model: 'different' })).toBe(false);
      expect(await validImageMethodExecution(request, { ...descriptor, executionRevision: 'other-revision' })).toBe(false);
      expect(await validImageMethodExecution({ ...request, method: { ...method, invocationDigest: '0'.repeat(64) } }, descriptor)).toBe(false);
    });
    it('refuses tampering, out-of-range values, changed region, and unadmitted reference', async () => {
      const request = await fixture();
      expect(await validMethodExecution({ ...request, program: 'different' })).toBe(false);
      expect(await validMethodExecution({ ...request, targetRegionId: 'region_2' })).toBe(false);
      expect(await validMethodExecution({ ...request, method: { ...request.method!, contentDigest: '0'.repeat(64) } })).toBe(false);
      expect(await validMethodExecution({ ...request, method: { ...request.method!, invocation: { ...invocation, parameters: [{ name: 'hue', value: 999 }] } } })).toBe(false);
      expect(await validMethodExecution(request, [assets[0]!])).toBe(false);
    });
    it('refuses prepared-reference definitions without their issued support before Python execution', async () => {
      const request = await fixture();
      const preparedDefinition: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v4', artifact: { kind: 'python', program: 'def edit(images, context): return {}' }, referenceSlots: [{ name: 'sample', required: true }], regionPreparation: { kind: 'sam-text' as const, model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-text-region-preparation-v1' }, queryParts: [{ kind: 'literal' as const, text: 'truck' }], matches: 'exactly-one' as const, target: 'inside' as const } };
      const changed = { ...request, method: { ...request.method!, definition: preparedDefinition } };
      expect(await validMethodExecution(changed, assets)).toBe(false);
    });

  });
});

describe('methodSchema', () => {
  const composition = { anyOf: [] }, requirementIds = { type: ['array', 'null'], items: { type: 'string' } };
  const model = { modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-v1' };
  const capability = { version: 'general-image-method-support-set-v1', executionRevision: 'sam-support-set-preparation-v1', ready: true, models: [model] };
  function field(value: unknown, key: string): unknown { if (!isRecord(value)) throw new Error('A schema object is required.'); return value[key]; }
  function array(value: unknown): readonly unknown[] { if (!Array.isArray(value)) throw new Error('A schema array is required.'); return value; }
  function definitions(schemas: readonly Record<string, unknown>[]): readonly unknown[] { return array(field(field(field(schemas[0], 'properties'), 'definition'), 'anyOf')); }
  function schemaName(definition: unknown): unknown { return array(field(field(field(definition, 'properties'), 'schema'), 'enum'))[0]; }
  function v5(image = false) { const found = definitions(generalImageMethodSchemas(composition, requirementIds, image, true, true, true)).find(definition => schemaName(definition) === 'general-image-method-v5'); if (!found) throw new Error('A V5 schema is required.'); return found; }
  const definition = { schema: 'general-image-method-v5', name: 'Recolor objects', purpose: 'Recolor complete named groups', appliesWhen: 'Named groups are visible', excludes: '', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'python', program: 'def edit(images, context): return images[0]' }, regionPreparation: { kind: 'sam-support-set', model, target: 'outside',
      groups: [{ name: 'people', queryParts: [{ kind: 'literal', text: 'people' }], matches: 'all-complete' }, { name: 'equipment', queryParts: [{ kind: 'literal', text: 'equipment' }], matches: 'all-complete' }] } };
  const proposal = { kind: 'method-create', definition, invocation: { parameters: [], referenceBindings: [], targetRegionId: null }, parentDigest: null, requirementIds: null };

  describe('capability-gated V5 planner method grammar', () => {
    it('omits V5 by default and preserves every existing definition branch when enabled', () => {
      const before = generalImageMethodSchemas(composition, requirementIds, true, true, true);
      expect(definitions(before).map(schemaName)).toEqual(['general-image-method-v1', 'general-image-method-v2', 'general-image-method-v3', 'general-image-method-v4']);
      expect(JSON.stringify(before)).toBe(JSON.stringify(generalImageMethodSchemas(composition, requirementIds, true, true, true, false)));
      const enabled = generalImageMethodSchemas(composition, requirementIds, true, true, true, true);
      expect(definitions(enabled).filter(value => schemaName(value) !== 'general-image-method-v5')).toEqual(definitions(before));
      expect(enabled.slice(1)).toEqual(before.slice(1));
    });

    it('provides a closed source-only grammar with one to three ordered named groups', () => {
      const schema = v5(), properties = field(schema, 'properties'), preparation = field(properties, 'regionPreparation'), prep = field(preparation, 'properties');
      expect(field(schema, 'additionalProperties')).toBe(false); expect(field(preparation, 'additionalProperties')).toBe(false);
      expect(field(field(properties, 'referenceSlots'), 'maxItems')).toBe(0);
      expect(field(field(prep, 'kind'), 'enum')).toEqual(['sam-support-set']); expect(field(field(prep, 'target'), 'enum')).toEqual(['inside', 'outside']);
      const groups = field(prep, 'groups'), group = field(groups, 'items'), fields = field(group, 'properties');
      expect(field(groups, 'minItems')).toBe(1); expect(field(groups, 'maxItems')).toBe(3); expect(field(group, 'additionalProperties')).toBe(false);
      expect(field(field(fields, 'name'), 'pattern')).toBe('^[A-Za-z0-9_-]{1,40}$');
      expect(field(field(fields, 'queryParts'), 'maxItems')).toBe(32); expect(field(field(fields, 'matches'), 'enum')).toEqual(['exactly-one', 'all-complete']);
      expect(array(field(field(properties, 'artifact'), 'anyOf')).map(value => array(field(field(field(value, 'properties'), 'kind'), 'enum'))[0])).toEqual(['python']);
      const image = array(field(field(field(v5(true), 'properties'), 'artifact'), 'anyOf'))[1];
      expect(field(field(field(image, 'properties'), 'target'), 'enum')).toEqual(['region-required']);
    });

    it('accepts capable creation semantically and refuses incapable peers or invalid named-group recipes', () => {
      expect(parseGeneralImageProposalForRole(proposal, 'planner')).toBeNull();
      expect(parseGeneralImageProposalForRole(proposal, 'planner', undefined, capability)?.kind).toBe('method-create');
      expect(parseGeneralImageProposalForRole(proposal, 'planner', undefined, { ...capability, ready: false })).toBeNull();
      expect(parseGeneralImageProposalForRole(proposal, 'planner', undefined, { ...capability, models: [{ ...model, checkpointSha256: 'b'.repeat(64) }] })).toBeNull();
      for (const groups of [[], [...definition.regionPreparation.groups, definition.regionPreparation.groups[0]], [{ ...definition.regionPreparation.groups[0], name: 'x'.repeat(41) }],
        [{ ...definition.regionPreparation.groups[0], queryParts: [{ kind: 'literal', text: 'x'.repeat(121) }] }]]) {
        expect(parseGeneralImageProposalForRole({ ...proposal, definition: { ...definition, regionPreparation: { ...definition.regionPreparation, groups } } }, 'planner', undefined, capability)).toBeNull();
      }
      expect(parseGeneralImageProposalForRole({ ...proposal, definition: { ...definition, referenceSlots: [{ name: 'ref', required: true }] } }, 'planner', undefined, capability)).toBeNull();
    });
  });

  describe('portable method storage schema', () => {
    it('exports the shared recipe grammar without advertising method authoring', async () => {
      const { generalImageStoredRecipeMethodArtifactSchema } = await import('./methodSchema');
      const { GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA } = await import('@/lib/automation/generalImage/methodRecipeSchema');
      expect(generalImageStoredRecipeMethodArtifactSchema).toBe(GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA);
      expect(definitions(generalImageMethodSchemas(composition, requirementIds, true, true, true, true)).map(schemaName)).not.toContain('general-image-method-v6');
      const properties = field(generalImageStoredRecipeMethodArtifactSchema, 'properties');
      expect(field(field(properties, 'execution'), 'enum')).toEqual(['device-local']);
      expect(field(generalImageStoredRecipeMethodArtifactSchema, 'additionalProperties')).toBe(false);
      expect(JSON.stringify(generalImageStoredRecipeMethodArtifactSchema)).not.toContain('minted-');
    });
  });
});

describe('preparedReferenceAssets', () => {
  const source={id:'source',name:'Source',role:'source' as const,width:1,height:1,rgbaBase64:'AQID/w=='};
  const reference={id:'reference',name:'Selected reference',role:'reference' as const,width:1,height:1,rgbaBase64:'UFpkgA=='};
  const mask={id:'mask',name:'Protection',role:'mask' as const,width:1,height:1,rgbaBase64:'AAAA/w=='};
  const invocation={parameters:[],referenceBindings:[{name:'logo',assetId:reference.id}]};
  const info=(asset:typeof source|typeof reference|typeof mask)=>({id:asset.id,name:asset.name,role:asset.role,width:asset.width,height:asset.height});
  describe('V4 task-admitted reference asset binding',()=>{
   it('returns exactly the admitted full asset order while retaining straight-alpha reference bytes',()=>{const declared=[info(source),info(reference),info(mask)],assets=bindPreparedReferenceAssets(declared,source,mask,reference,invocation)!;expect(assets.map(asset=>asset.id)).toEqual(['source','reference','mask']);expect(assets[1]?.rgbaBase64).toBe(reference.rgbaBase64);expect(Object.isFrozen(assets)).toBe(true);});
   it('refuses reference identity changes and additional admitted references',()=>{const declared=[info(source),info(reference)];for(const changed of [{...reference,id:'foreign'},{...reference,name:'Another reference'},{...reference,width:2},{...reference,role:'source' as const}])expect(bindPreparedReferenceAssets(declared,source,null,changed,invocation)).toBeNull();expect(bindPreparedReferenceAssets([...declared,{...info(reference),id:'second'}],source,null,reference,invocation)).toBeNull();});
   it('refuses absent protection pixels, duplicate IDs, wrong invocation bindings and invalid encoded pixels',()=>{expect(bindPreparedReferenceAssets([info(source),info(reference),info(mask)],source,null,reference,invocation)).toBeNull();expect(bindPreparedReferenceAssets([info(source),info(reference)],source,null,{...reference,id:source.id},invocation)).toBeNull();expect(bindPreparedReferenceAssets([info(source),info(reference)],source,null,reference,{...invocation,referenceBindings:[{name:'logo',assetId:'foreign'}]})).toBeNull();expect(bindPreparedReferenceAssets([info(source),info(reference)],source,null,{...reference,rgbaBase64:'invalid'},invocation)).toBeNull();});
  });
});
