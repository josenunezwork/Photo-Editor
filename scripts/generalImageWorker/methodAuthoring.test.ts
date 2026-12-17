import Ajv from 'ajv';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { describe, expect, it, vi } from 'vitest';
import { createMethodAuthoringRun, installedMethodAuthoringCatalog, prepareMethodAuthoringContract, projectMethodAuthoringImages, validateAuthoredMethod } from './methodAuthoring';
import { createOpenAIMethodAuthor } from './methodAuthoringProvider';
import { upperModelCostMicros } from './providerRouting';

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
