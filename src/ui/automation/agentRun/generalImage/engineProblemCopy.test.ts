import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_KINDS, GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS, GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS } from '@/lib/automation/generalImage/engineProblem';
import { engineProblemSentence } from './engineProblemCopy';
import { ENGINE_DOOR_COPY } from './engineDoorCopy';
import { ENGINE_FAILURE_COPY } from './engineProblemFixCopy';
import { SANDBOX_COPY } from '@/ui/dialogs/accounts/sandboxCopy';

const NOW = Date.UTC(2026, 11, 16, 12, 0);
const web = { now: NOW, desktop: false } as const;
const desktop = { now: NOW, desktop: true } as const;

describe('engine problem words: one sentence with the next step, per closed reason', () => {
  it('in a browser, says each reason in these exact words, and restarts the engine only for a key or another model', () => {
    expect(engineProblemSentence({ kind: 'cli-signed-out', tool: 'claude-cli' }, web)).toBe('The Claude Code command-line tool isn’t signed in. Run claude in Terminal and sign in, then send again.');
    expect(engineProblemSentence({ kind: 'cli-signed-out', tool: 'codex-cli' }, web)).toBe('The Codex command-line tool isn’t signed in. Run codex in Terminal and sign in, then send again.');
    expect(engineProblemSentence({ kind: 'cli-signed-out', tool: 'agy-cli' }, web)).toBe('The Antigravity command-line tool isn’t signed in. Run agy in Terminal and sign in, then send again.');
    expect(engineProblemSentence({ kind: 'cli-signed-out' }, web)).toBe('The engine’s command-line tool isn’t signed in. Sign in to it in Terminal, then send again.');
    expect(engineProblemSentence({ kind: 'cli-missing', tool: 'codex-cli' }, web)).toBe('The Codex command-line tool isn’t installed on this computer. Install it and sign in, then send again.');
    expect(engineProblemSentence({ kind: 'cli-updated', tool: 'agy-cli' }, web)).toBe('Antigravity was updated. Restart the engine, then send again.');
    for (const options of [web, desktop]) expect(engineProblemSentence({ kind: 'cli-not-accepted', tool: 'agy-cli' }, options)).toBe('This engine accepts only one version of Antigravity, and a different one is installed. Restarting as before won’t help: start the engine set to accept the installed version, then send again.');
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'codex-cli' }, web)).toBe('Codex has reached its usage limit. Try again when it resets, or restart the engine with a different model.');
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 90 * 60_000 }, { ...web, locale: 'en-US' }))
      .toBe(`Claude Code has reached its usage limit until ${new Date(NOW + 90 * 60_000).toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' })}. Try again then, or restart the engine with a different model.`);
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 44 * 3_600_000 }, { ...web, locale: 'en-US' }))
      .toContain(new Date(NOW + 44 * 3_600_000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }));
    expect(engineProblemSentence({ kind: 'key-missing', tool: 'gemini' }, web)).toBe('The engine has no Gemini key. Add the key, then restart the engine.');
    expect(engineProblemSentence({ kind: 'key-refused', tool: 'openai' }, web)).toBe('OpenAI didn’t accept the engine’s key. Check the key, then restart the engine.');
    expect(engineProblemSentence({ kind: 'sandbox-down' }, web)).toBe('The engine’s sandbox isn’t running. Start Docker, then send again.');
    expect(engineProblemSentence({ kind: 'offline', tool: 'gemini' }, web)).toBe('The engine couldn’t reach Gemini. Check this computer’s internet connection, then try again.');
    expect(engineProblemSentence({ kind: 'provider-refused', tool: 'openai' }, web)).toBe('OpenAI refused this request. Change the request, then send it again.');
    expect(engineProblemSentence({ kind: 'timed-out', tool: 'openai' }, web)).toBe('OpenAI took too long to answer. Try again in a moment.');
  });

  it('in the desktop app, points at its own Accounts and Restart Image Engine instead of Terminal', () => {
    expect(engineProblemSentence({ kind: 'cli-signed-out', tool: 'claude-cli' }, desktop)).toBe('The Claude Code command-line tool isn’t signed in. In Preferences → Accounts…, choose Sign In… for Claude Code, then send again.');
    expect(engineProblemSentence({ kind: 'cli-signed-out' }, desktop)).toBe('The engine’s command-line tool isn’t signed in. In Preferences → Accounts…, choose Sign In… for it, then send again.');
    expect(engineProblemSentence({ kind: 'cli-missing', tool: 'codex-cli' }, desktop)).toBe('The Codex command-line tool isn’t installed on this Mac. Install it and sign in under Preferences → Accounts…, then send again.');
    expect(engineProblemSentence({ kind: 'cli-updated', tool: 'agy-cli' }, desktop)).toBe('Antigravity was updated. Choose Restart Image Engine, then send again.');
    expect(engineProblemSentence({ kind: 'usage-limit', tool: 'codex-cli' }, desktop)).toBe('Codex has reached its usage limit. Try again when it resets, or choose another under Ask plans with in Preferences → Accounts… and choose Restart Image Engine.');
    expect(engineProblemSentence({ kind: 'key-missing', tool: 'gemini' }, desktop)).toBe('The engine has no Gemini key. Add it in Preferences → Accounts…, then choose Restart Image Engine.');
    expect(engineProblemSentence({ kind: 'key-refused', tool: 'openai' }, desktop)).toBe('OpenAI didn’t accept the engine’s key. Check it in Preferences → Accounts…, then choose Restart Image Engine.');
    expect(engineProblemSentence({ kind: 'sandbox-down' }, desktop)).toBe('The cut-out helper isn’t running. In Preferences → Accounts…, choose Start Cut-out Helper, then send again.');
    expect(engineProblemSentence({ kind: 'timed-out', tool: 'gemini' }, desktop)).toBe('Gemini took too long to answer. Try again in a moment.');
  });

  it('ignores a reset time that is past or absurdly far away', () => {
    const unknown = 'Claude Code has reached its usage limit. Try again when it resets, or restart the engine with a different model.';
    for (const until of [NOW - 1, NOW, NOW + GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS + 60_000, 8_000_000_000_000_000]) {
      expect(engineProblemSentence({ kind: 'usage-limit', tool: 'claude-cli', until }, web)).toBe(unknown);
    }
  });

  it('never says an internal role name, a path, a key-like token or raw engine text, for any reason, tool and window', () => {
    for (const kind of GENERAL_IMAGE_ENGINE_PROBLEM_KINDS) for (const tool of [undefined, ...GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS]) for (const options of [web, desktop]) {
      const sentence = engineProblemSentence({ kind, ...(tool ? { tool } : {}) }, options);
      expect(sentence).not.toMatch(/provider|planner|critic|worker|CLI is not signed in|HTTP|\/|\\|sk-|AIza|token|undefined|null|-cli\b|›/i);
      expect(sentence).toMatch(/^[A-Z].*\.$/u);
      expect(sentence.split('. ').length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('the sandbox helper has one name wherever a person reads it', () => {
  it('calls it the cut-out helper on the door, the Send card and the failure card, as the Accounts row does', () => {
    expect(SANDBOX_COPY.stopped).toBe('Cut-out helper stopped');
    expect(ENGINE_DOOR_COPY.sentence.sandbox).toBe('The image engine is running, but its cut-out helper isn’t ready.');
    expect(engineProblemSentence({ kind: 'sandbox-down' }, desktop)).toBe('The cut-out helper isn’t running. In Preferences → Accounts…, choose Start Cut-out Helper, then send again.');
    expect(ENGINE_FAILURE_COPY.sandbox).toBe('The image engine’s cut-out helper isn’t running.');
    // The browser has no Accounts row to point at, so it keeps its Docker words.
    expect(engineProblemSentence({ kind: 'sandbox-down' }, web)).toBe('The engine’s sandbox isn’t running. Start Docker, then send again.');
  });
});
