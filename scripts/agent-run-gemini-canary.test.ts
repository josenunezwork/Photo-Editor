import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  main,
  type GeminiCanaryDependencies,
} from './agent-run-gemini-canary';

const LIVE_ARGS = ['--live', '--allow-remote-content', '--max-provider-dispatches=2'];

function acceptedTurn() {
  return {
    proposal: {
      args: { layer: 'layer-2', operation: 'flip-horizontal' },
      kind: 'tool-call',
      tool: 'gimpshop.transform_raster_layer',
    },
  };
}

function testDependencies(overrides: Partial<Record<string, unknown>> = {}) {
  const clear = vi.fn();
  const createDeadline = vi.fn(() => ({
    clear,
    race: <T>(attempt: Promise<T>) => attempt,
    signal: new AbortController().signal,
  }));
  const resolveApiKey = vi.fn(() => 'test-key');
  const createResponder = vi.fn(() => async () => ({}));
  const disposeResponder = vi.fn();
  const runTurn = vi.fn(async () => acceptedTurn());
  return {
    dependencies: {
      createDeadline,
      createResponder,
      disposeResponder,
      resolveApiKey,
      runTurn,
      ...overrides,
    } as unknown as GeminiCanaryDependencies,
    spies: { clear, createDeadline, createResponder, disposeResponder, resolveApiKey, runTurn },
  };
}

describe('legacy Agent Run Gemini canary', () => {

  it('rejects typos, duplicates, missing authorization, and positional arguments before key or responder setup', async () => {
    for (const args of [
      [],
      ['--live', '--allow-remote-content'],
      ['--live', '--allow-remote-content', '--max-provider-dispatches=3'],
      ['--live', '--allow-remote-content', '--max-provider-dispatches=2', 'extra'],
      ['--live', '--live', '--allow-remote-content', '--max-provider-dispatches=2'],
      ['--live', '--allow-remote-contnet', '--max-provider-dispatches=2'],
    ]) {
      const { dependencies, spies } = testDependencies();
      const output: string[] = [];
      expect(await main(args, { GEMINI_API_KEY: 'must-not-appear' }, (line) => output.push(line), dependencies)).toBe(2);
      expect(output).toEqual([JSON.stringify({ classification: 'invalid-cli-arguments', providerDispatches: 0, status: 'failed' })]);
      expect(output.join()).not.toContain('must-not-appear');
      expect(spies.resolveApiKey).not.toHaveBeenCalled();
      expect(spies.createResponder).not.toHaveBeenCalled();
    }
  });

  it('keeps missing keys provider-free', async () => {
    const { dependencies, spies } = testDependencies({ resolveApiKey: vi.fn(() => '') });
    const output: string[] = [];
    expect(await main(LIVE_ARGS, {}, (line) => output.push(line), dependencies)).toBe(1);
    expect(output).toEqual([JSON.stringify({ classification: 'provider-unavailable', providerDispatches: 0, status: 'failed' })]);
    expect(spies.createResponder).not.toHaveBeenCalled();
    expect(spies.runTurn).not.toHaveBeenCalled();
  });

  it('hard caps provider dispatches even when the runner attempts a correction beyond two calls', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    try {
      const createResponder = vi.fn((options: { fetcher: typeof fetch }) => async () => options.fetcher('https://provider.invalid', {}));
      const runTurn = vi.fn(async ({ responder }: { responder: () => Promise<unknown> }) => {
        await responder();
        await responder();
        await responder();
        return acceptedTurn();
      });
      const { dependencies, spies } = testDependencies({ createResponder, runTurn });
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), dependencies)).toBe(1);
      expect(output).toEqual([JSON.stringify({ classification: 'provider-call-cap-exceeded', providerDispatches: 2, status: 'failed' })]);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('skips a replay with an empty corpus instead of reaching the network', async () => {
    const fetch = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    // The corpus root is injected so this asserts the abstinence contract
    // rather than the current contents of `tests/cassettes`. Seeding one real
    // cassette there previously made the branch under test unreachable, and the
    // assertion below passed judgement on a run that never took it.
    const emptyCorpus = await mkdtemp(join(tmpdir(), 'agent-run-canary-corpus-'));
    try {
      const { dependencies, spies } = testDependencies();
      dependencies.cassetteRoot = emptyCorpus;
      const output: string[] = [];
      expect(await main([...LIVE_ARGS, '--replay'], {}, (line) => output.push(line), dependencies)).toBe(2);
      expect(output).toEqual([JSON.stringify({ classification: 'cassette-corpus-empty', providerDispatches: 0, status: 'failed' })]);
      expect(spies.resolveApiKey).not.toHaveBeenCalled();
      expect(spies.createResponder).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      await rm(emptyCorpus, { force: true, recursive: true });
    }
  });
});
