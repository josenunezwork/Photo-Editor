import { describe, expect, it, vi } from 'vitest';
import { isDirectGeminiWorkflowCanaryEntry, main, type GeminiWorkflowCanaryDependencies } from './gemini-workflow-canary';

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
});
