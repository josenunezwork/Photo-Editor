import { describe, expect, it, vi } from 'vitest';
import { GEMINI_WORKFLOW_CANARY_SYNTHETIC_PNG, createFixedRegionSuggestionCanaryFixture, isDirectGeminiWorkflowCanaryEntry, main, type GeminiWorkflowCanaryDependencies } from './gemini-workflow-canary';
import type { OpenAiResponsesRequest } from '../src/lib/automation/provider/responsesProtocol';

const LIVE_ARGS = ['--live', '--allow-remote-content', '--max-provider-requests=4'];

function deps(overrides: Record<string, unknown> = {}) {
  const disposeResponder = vi.fn();
  const resolveApiKey = vi.fn(() => 'key-not-output');
  const createDeadline = vi.fn(() => ({ clear: vi.fn(), race: <T>(attempt: Promise<T>) => attempt, signal: new AbortController().signal }));
  const responder = vi.fn(() => async () => ({ output: [], output_text: '' }));
  const dependencies = {
    createDeadline, disposeResponder, resolveApiKey,
    createResponder: responder, createInteractionsResponder: responder,
    validateFixtures: vi.fn(async () => true),
    ...overrides,
  };
  return dependencies as unknown as GeminiWorkflowCanaryDependencies & typeof dependencies;
}
function read(lines: string[]) { return JSON.parse(lines[0]!) as { classification: string; mountedEditorMutations: number; planningMutations: number; providerDispatches: number; requestCeiling: number; scenarios: Record<string, string>; status: string; userFilesRead: number; version: number }; }

describe('Gemini workflow canary', () => {
  it('is inert on import and rejects non-exact live flags before credentials or fixture work', async () => {
    expect(isDirectGeminiWorkflowCanaryEntry('scripts/gemini-workflow-canary.ts', new URL('./gemini-workflow-canary.ts', import.meta.url).href)).toBe(true);
    const d = deps(); const lines: string[] = [];
    await expect(main(['--live'], {}, (line) => lines.push(line), d)).resolves.toBe(2);
    expect(d.resolveApiKey).not.toHaveBeenCalled(); expect(read(lines)).toMatchObject({ classification: 'invalid-cli-arguments', providerDispatches: 0, status: 'failed' });
  });

  it('does not construct a responder when credentials are unavailable', async () => {
    const d = deps({ resolveApiKey: vi.fn(() => { throw new Error('not output'); }) }); const lines: string[] = [];
    await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(1);
    expect(d.createResponder).not.toHaveBeenCalled(); expect(read(lines)).toMatchObject({ classification: 'provider-unavailable', providerDispatches: 0 });
  });

  it('rejects invalid fixed fixtures before credential lookup or dispatch', async () => {
    const d = deps({ validateFixtures: vi.fn(async () => false) }); const lines: string[] = [];
    await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(1);
    expect(d.resolveApiKey).not.toHaveBeenCalled(); expect(d.createResponder).not.toHaveBeenCalled();
    expect(read(lines)).toMatchObject({ classification: 'invalid-fixture', providerDispatches: 0 });
  });

  it('binds the Region artifact fixture to the actual fixed 1×1 PNG before any provider setup', async () => {
    const fixture = await createFixedRegionSuggestionCanaryFixture();
    const encoded = GEMINI_WORKFLOW_CANARY_SYNTHETIC_PNG.split(',', 2)[1]!;
    expect(fixture).not.toBeNull();
    expect(fixture?.evidence.preview).toMatchObject({ byteLength: atob(encoded).length, height: 1, mimeType: 'image/png', width: 1 });
    expect(fixture?.request.binding.source.sha256).toBe(fixture?.evidence.preview.sha256);
    expect(fixture?.evidence.queryDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('redacts provider errors and disposes a fresh generate-content responder', async () => {
    const d = deps({ createResponder: vi.fn(() => async () => { throw new Error('secret provider response'); }) }); const lines: string[] = [];
    await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(1);
    expect(read(lines)).toMatchObject({ classification: 'provider-error', providerDispatches: 0, status: 'failed' });
    expect(lines.join('\n')).not.toContain('secret'); expect(d.disposeResponder).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Gemini request failed: 400', 'provider-rejected'],
    ['Gemini request failed: 429', 'rate-limited'],
    ['Gemini request failed: 503', 'provider-unavailable'],
    ['Gemini Interactions request failed: 401', 'provider-rejected'],
  ])('classifies only exact bounded Gemini numeric statuses (%s)', async (message, classification) => {
    let callCount = 0;
    const treatment = { id: 'provider-response', output: [{ arguments: JSON.stringify({ lookPresetIds: [], photoActionIds: ['denoise'], resizeSteps: [], textLayers: [] }), call_id: 'provider-call', name: 'gimpshop_apply_recipe', type: 'function_call' }], output_text: '' };
    const d = deps({ createResponder: vi.fn(() => async () => {
      callCount += 1; if (callCount === 1) return treatment; throw new Error(message);
    }) }); const lines: string[] = [];
    await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(1);
    expect(read(lines)).toMatchObject({ classification, providerDispatches: 0 });
    expect(lines.join('\n')).not.toContain(message);
  });

  it('enforces the shared provider cap without disclosing the failed request', async () => {
    const d = deps({ createResponder: vi.fn((options: { fetcher: typeof fetch }) => async () => {
      for (let index = 0; index < 5; index += 1) await options.fetcher('https://provider.invalid/' + index.toString());
      return { output: [], output_text: '' };
    }) }); const lines: string[] = [];
    const original = globalThis.fetch; vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    try { await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(1); }
    finally { vi.unstubAllGlobals(); globalThis.fetch = original; }
    expect(read(lines)).toMatchObject({ classification: 'provider-call-cap-exceeded', providerDispatches: 4 });
    expect(lines.join('\n')).not.toContain('provider.invalid');
    expect(d.createResponder).toHaveBeenCalledTimes(1); expect(d.createInteractionsResponder).not.toHaveBeenCalled();
    expect(read(lines).scenarios).toMatchObject({ 'ai-treatment': 'not-run', 'project-intent': 'not-run', 'procedure-skill': 'not-run', 'region-suggestions': 'not-run' });
  });

  it('redacts timeouts and leaves later workflow routes unstarted', async () => {
    const d = deps({ createResponder: vi.fn(() => async () => { throw new DOMException('opaque detail', 'AbortError'); }) }); const lines: string[] = [];
    await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(1);
    expect(read(lines)).toMatchObject({ classification: 'provider-timeout', providerDispatches: 0 });
    expect(lines.join('\n')).not.toContain('opaque detail'); expect(d.createInteractionsResponder).not.toHaveBeenCalled();
  });

  it('aborts the active responder signal when the total deadline wins', async () => {
    const total = new AbortController();
    let deadlines = 0;
    let observedSignal: AbortSignal | undefined;
    const d = deps({
      createDeadline: vi.fn(() => {
        deadlines += 1;
        if (deadlines === 1) return { clear: vi.fn(), signal: total.signal, race: <T>(_attempt: Promise<T>) => {
          total.abort(new DOMException('total deadline', 'AbortError'));
          return Promise.reject(new DOMException('total deadline', 'AbortError'));
        } };
        return { clear: vi.fn(), signal: new AbortController().signal, race: <T>(attempt: Promise<T>) => attempt };
      }),
      createResponder: vi.fn((options: { signal?: AbortSignal }) => async () => {
        observedSignal = options.signal;
        return await new Promise((resolve) => options.signal?.addEventListener('abort', () => resolve({ output: [], output_text: '' }), { once: true }));
      }),
    });
    const lines: string[] = [];
    await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(1);
    await Promise.resolve();
    expect(observedSignal?.aborted).toBe(true);
    expect(read(lines)).toMatchObject({ classification: 'provider-timeout', providerDispatches: 0, scenarios: { 'ai-treatment': 'not-run', 'project-intent': 'not-run', 'procedure-skill': 'not-run', 'region-suggestions': 'not-run' } });
  });

  it('uses one shared capped fetcher and fresh responders for all four missing route contracts', async () => {
    const requests: OpenAiResponsesRequest[] = [];
    const call = (name: string, argumentsValue: unknown, interaction = false) => ({
      id: 'provider-response', output: [{ arguments: JSON.stringify(argumentsValue), ...(interaction ? { id: 'provider-call' } : { call_id: 'provider-call' }), name, type: 'function_call' }], output_text: '',
    });
    const responseFor = (request: { tools?: Array<{ name?: string }> }) => {
      const names = request.tools?.map((tool) => tool.name) ?? [];
      if (names.includes('gimpshop_apply_recipe')) return call('gimpshop_apply_recipe', { lookPresetIds: [], photoActionIds: ['denoise'], resizeSteps: [], textLayers: [] });
      if (names.includes('gimpshop_submit_project_intent')) return call('gimpshop_submit_project_intent', { batchRecipe: { description: 'Synthetic denoise.', id: 'synthetic-denoise', loop: 'product-cleanup', name: 'Synthetic Denoise', steps: [{ action: 'denoise', type: 'apply-photo-action' }, { export: { fileSuffix: 'synthetic', format: 'png' }, type: 'export' }], tags: ['synthetic'] }, capabilityGaps: [], oneOffActions: [] });
      if (names.includes('gimpshop_submit_procedure_skill_assignments')) return call('gimpshop_submit_procedure_skill_assignments', { applicability: 'applicable', assignments: [{ ref: 'p1', value: 7200 }] });
      return call('submit_region_suggestions', { outcome: 'no-match' }, true);
    };
    const makeResponder = vi.fn((options: { fetcher: typeof fetch }) => async (request: OpenAiResponsesRequest) => {
      requests.push(request);
      await options.fetcher('https://provider.invalid/only-counted'); return responseFor(request);
    });
    const interactionResponder = vi.fn((options: { fetcher: typeof fetch }) => async (request: OpenAiResponsesRequest) => {
      requests.push(request);
      await options.fetcher('https://provider.invalid/only-counted'); return responseFor(request);
    });
    const d = deps({ createResponder: makeResponder, createInteractionsResponder: interactionResponder }); const lines: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    try { await expect(main(LIVE_ARGS, {}, (line) => lines.push(line), d)).resolves.toBe(0); }
    finally { vi.unstubAllGlobals(); }
    expect(read(lines)).toMatchObject({ classification: 'accepted', providerDispatches: 4, requestCeiling: 4, mountedEditorMutations: 0, planningMutations: 0, status: 'accepted', userFilesRead: 0, version: 1 });
    expect(read(lines).scenarios).toEqual({ 'ai-treatment': 'accepted', 'project-intent': 'accepted', 'procedure-skill': 'accepted', 'region-suggestions': 'accepted' });
    expect(d.createResponder).toHaveBeenCalledTimes(3); expect(d.createInteractionsResponder).toHaveBeenCalledTimes(1); expect(d.disposeResponder).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(4);
    for (const request of requests) {
      expect(request).toMatchObject({ parallel_tool_calls: false, store: false });
      expect(request.tools.length).toBeGreaterThan(0);
      expect(request.tools.every((tool) =>
        tool.type === 'function'
        && tool.strict === false
        && tool.name.length > 0
        && tool.description.length > 0,
      )).toBe(true);
    }
    // The procedure-skill builder emits `strict: true`; the checked envelope carries the
    // protocol's declared `strict: false` (responsesProtocol.ts). Pin that normalization.
    const skillRequest = requests.find((request) => request.tools.some((tool) => tool.name === 'gimpshop_submit_procedure_skill_assignments'));
    expect(skillRequest?.tools.map((tool) => tool.strict)).toEqual([false]);
  });
});
