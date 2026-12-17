import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_KINDS, GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS } from '@/lib/automation/generalImage/engineProblem';
import { engineProblemSentence } from './engineProblemCopy';

const NOW = Date.UTC(2026, 11, 16, 12, 0);

describe('engine problem words: one sentence with the next step, per closed reason', () => {
  it('says each reason the engine names, in these exact words', () => {
    expect(engineProblemSentence({ kind: 'cli-signed-out', tool: 'claude-cli' }, NOW)).toBe('The Claude command-line tool isn’t signed in. Run claude in Terminal and sign in, then restart the engine.');
    expect(engineProblemSentence({ kind: 'cli-signed-out', tool: 'agy-cli' }, NOW)).toBe('The Antigravity command-line tool isn’t signed in. Run agy in Terminal and sign in, then restart the engine.');
    expect(engineProblemSentence({ kind: 'cli-signed-out' }, NOW)).toBe('The engine’s command-line tool isn’t signed in. Sign in to it in Terminal, then restart the engine.');
    expect(engineProblemSentence({ kind: 'cli-missing', tool: 'codex-cli' }, NOW)).toBe('The Codex command-line tool isn’t installed on this computer. Install it and sign in, then restart the engine.');
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'codex-cli' }, NOW)).toBe('Codex has reached its usage limit. Try again when it resets, or restart the engine with a different model.');
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 90 * 60_000 }, NOW, 'en-US'))
      .toBe(`Claude has reached its usage limit until ${new Date(NOW + 90 * 60_000).toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' })}. Try again then, or restart the engine with a different model.`);
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 44 * 3_600_000 }, NOW, 'en-US'))
      .toContain(new Date(NOW + 44 * 3_600_000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }));
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'claude-cli', until: NOW - 1 }, NOW)).toBe('Claude has reached its usage limit. Try again when it resets, or restart the engine with a different model.');
    expect(engineProblemSentence({ kind: 'key-missing', tool: 'gemini' }, NOW)).toBe('The engine has no Gemini key. Add the key, then restart the engine.');
    expect(engineProblemSentence({ kind: 'key-refused', tool: 'openai' }, NOW)).toBe('OpenAI didn’t accept the engine’s key or sign-in. Check it, then restart the engine.');
    expect(engineProblemSentence({ kind: 'sandbox-down' }, NOW)).toBe('The engine’s sandbox isn’t running. Start Docker, then restart the engine.');
    expect(engineProblemSentence({ kind: 'offline', tool: 'gemini' }, NOW)).toBe('The engine couldn’t reach Gemini. Check this computer’s internet connection, then try again.');
    expect(engineProblemSentence({ kind: 'provider-refused', tool: 'openai' }, NOW)).toBe('OpenAI refused this request. Change the request, then send it again.');
    expect(engineProblemSentence({ kind: 'timed-out', tool: 'claude-cli' }, NOW)).toBe('Claude took too long to answer. Try again in a moment.');
  });

  it('never says an internal role name, a path, a key-like token or raw engine text, for any reason and tool', () => {
    for (const kind of GENERAL_IMAGE_ENGINE_PROBLEM_KINDS) for (const tool of [undefined, ...GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS]) {
      const sentence = engineProblemSentence({ kind, ...(tool ? { tool } : {}) }, NOW);
      expect(sentence).not.toMatch(/provider|planner|critic|worker|CLI is not signed in|HTTP|\/|\\|sk-|AIza|token|undefined|null|-cli\b/i);
      expect(sentence).toMatch(/^[A-Z].*\.$/u);
      expect(sentence.split('. ').length).toBeGreaterThanOrEqual(2);
    }
  });
});
