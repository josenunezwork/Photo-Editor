import { describe, expect, it, vi } from 'vitest';
import {
  main,
  runGeminiReplayCanary,
} from './agent-run-gemini-replay-canary';

function providerCall(name: string, args: Record<string, unknown>, id: string): Response {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ functionCall: { args, id, name } }] }, finishReason: 'STOP' }],
  }));
}

describe('Gemini replay canary', () => {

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
});
