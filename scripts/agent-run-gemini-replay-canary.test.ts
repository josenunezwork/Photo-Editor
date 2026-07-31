import { describe, expect, it, vi } from 'vitest';
import {
  isDirectGeminiReplayCanaryEntry,
  main,
  runGeminiReplayCanary,
} from './agent-run-gemini-replay-canary';

function providerCall(name: string, args: Record<string, unknown>, id: string): Response {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ functionCall: { args, id, name } }] }, finishReason: 'STOP' }],
  }));
}

function providerCallWithReplayParts(name: string, args: Record<string, unknown>, id: string): Response {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [
      { text: 'private-thought-sentinel', thought: true, thoughtSignature: 'c2lnLXRleHQ=' },
      { thought: true, thoughtSignature: 'c2lnYXR1cmUtb25seQ==' },
      {
        functionCall: { args, id, name },
        partMetadata: { privateMetadata: 'metadata-sentinel' },
        thought: true,
        thoughtSignature: 'Y2FsbC1zaWduYXR1cmU=',
      },
    ] }, finishReason: 'STOP' }],
  }));
}

describe('Gemini replay canary', () => {
  it('keeps imports inert and uses an explicit direct-entry seam', () => {
    const moduleUrl = new URL('./agent-run-gemini-replay-canary.ts', import.meta.url).href;
    expect(isDirectGeminiReplayCanaryEntry('scripts/agent-run-gemini-replay-canary.ts', moduleUrl)).toBe(true);
    expect(isDirectGeminiReplayCanaryEntry('vitest', moduleUrl)).toBe(false);
    expect(isDirectGeminiReplayCanaryEntry('node_modules/vite-node/vite-node.mjs', moduleUrl)).toBe(true);
  });

  it('rejects every incomplete, duplicate, positional, and unknown grammar before key resolution', async () => {
    for (const args of [
      [],
      ['--live', '--allow-remote-content'],
      ['--live', '--allow-remote-content', '--max-provider-requests=3', 'extra'],
      ['--live', '--live', '--max-provider-requests=3'],
      ['--live', '--allow-remote-content', '--max-provider-requests=2'],
      ['--live', '--allow-remote-content', '--unknown'],
    ]) {
      const output: string[] = [];
      expect(await main(args, { GEMINI_API_KEY: 'must-not-appear' }, (line) => output.push(line))).toBe(2);
      expect(output).toEqual([JSON.stringify({ classification: 'invalid-cli-arguments', status: 'failed' })]);
      expect(output.join()).not.toContain('must-not-appear');
    }
  });

  it('keeps missing authorization provider-free', async () => {
    const output: string[] = [];
    expect(await main(['--live', '--allow-remote-content', '--max-provider-requests=3'], {}, (line) => output.push(line))).toBe(1);
    expect(output).toEqual([JSON.stringify({ classification: 'provider-unavailable', status: 'failed' })]);
  });

  it('executes exactly three forced rounds and attests both replay continuations', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(providerCall('gimpshop_get_status', {}, 'provider-status'))
      .mockResolvedValueOnce(providerCall('gimpshop_validate_replay_canary', {}, 'provider-validate'))
      .mockResolvedValueOnce(providerCall('gimpshop_finish_replay_canary', { outcome: 'complete' }, 'provider-finish'));
    const result = await runGeminiReplayCanary({ apiKey: 'test-key', fetcher });
    expect(result).toEqual(expect.objectContaining({
      classification: 'passed',
      continuationRequests: 2,
      providerCalls: 3,
      simulatedLocalResults: 2,
      status: 'passed',
      evidence: { editorMutations: 0, fileOperations: 0, imageInputs: 0 },
      replay: expect.objectContaining({
        finalVaultEntries: 0,
        requestRoles: ['user', 'user,model,user', 'user,model,user,model,user'],
        secondRequestReplayedModelAndResponse: true,
        thirdRequestReplayedModelAndResponse: true,
      }),
    }));
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(result)).not.toMatch(/test-key|provider-status|provider-validate|provider-finish|functionCall|thoughtSignature/i);
  });

  it('allows Gemini thought and metadata Parts while requiring one correlated call and response', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(providerCallWithReplayParts('gimpshop_get_status', {}, 'provider-status'))
      .mockResolvedValueOnce(providerCallWithReplayParts('gimpshop_validate_replay_canary', {}, 'provider-validate'))
      .mockResolvedValueOnce(providerCall('gimpshop_finish_replay_canary', { outcome: 'complete' }, 'provider-finish'));
    const result = await runGeminiReplayCanary({ apiKey: 'test-key', fetcher });
    expect(result).toMatchObject({
      classification: 'passed',
      status: 'passed',
      replay: {
        finalVaultEntries: 0,
        requestRoles: ['user', 'user,model,user', 'user,model,user,model,user'],
        secondRequestReplayedModelAndResponse: true,
        thirdRequestReplayedModelAndResponse: true,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/private-thought-sentinel|metadata-sentinel|c2lnLXRleHQ|Y2FsbC1zaWduYXR1cmU=/);
  });

  it('fails closed for a malformed or wrong terminal outcome', async () => {
    for (const args of [{}, { outcome: 'wrong' }]) {
      const fetcher = vi.fn()
        .mockResolvedValueOnce(providerCall('gimpshop_get_status', {}, 'provider-status'))
        .mockResolvedValueOnce(providerCall('gimpshop_validate_replay_canary', {}, 'provider-validate'))
        .mockResolvedValueOnce(providerCall('gimpshop_finish_replay_canary', args, 'provider-finish'));
      const result = await runGeminiReplayCanary({ apiKey: 'test-key', fetcher });
      expect(result).toMatchObject({ providerCalls: 3, status: 'failed', replay: { finalVaultEntries: 0 } });
      expect(result.classification).toMatch(/terminal-rejected|provider-error/);
    }
  });

  it('caps the run at three upstream requests and never writes unsafe provider details', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(providerCall('gimpshop_get_status', {}, 'provider-status'))
      .mockResolvedValueOnce(providerCall('gimpshop_validate_replay_canary', {}, 'provider-validate'))
      .mockResolvedValueOnce(providerCall('gimpshop_finish_replay_canary', { outcome: 'complete' }, 'provider-finish'));
    const result = await runGeminiReplayCanary({ apiKey: 'test-key', fetcher });
    expect(result).toMatchObject({ providerCalls: 3, status: 'passed', replay: { finalVaultEntries: 0 } });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(result)).not.toMatch(/test-key|provider-status|provider-validate|provider-finish|functionCall|arguments/i);
  });

  it('disposes replay state after an aborted provider request', async () => {
    const fetcher = vi.fn(async () => { throw new DOMException('Cancelled.', 'AbortError'); });
    const result = await runGeminiReplayCanary({ apiKey: 'test-key', fetcher });
    expect(result).toMatchObject({
      classification: 'provider-timeout',
      providerCalls: 1,
      status: 'failed',
      replay: { finalVaultEntries: 0, peakVaultEntries: 0 },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
