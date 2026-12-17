import type { GeneralImageEngineProblem, GeneralImageEngineProblemTool } from '@/lib/automation/generalImage/engineProblem';
// Type-only on purpose: Ask's Send card and the request panel both read these words, and a runtime import of the panel's
// modules would pull them into Ask's chunk.

/** How each tool is named, and the command a person runs to sign in to it; the command only for the command-line tools. */
const TOOLS: Readonly<Record<GeneralImageEngineProblemTool, Readonly<{ name: string; command?: string }>>> = Object.freeze({
  'claude-cli': { name: 'Claude', command: 'claude' },
  'codex-cli': { name: 'Codex', command: 'codex' },
  'agy-cli': { name: 'Antigravity', command: 'agy' },
  gemini: { name: 'Gemini' },
  openai: { name: 'OpenAI' },
  anthropic: { name: 'Anthropic' },
});

/** "3:40 PM" within the next 20 hours, otherwise with the day ("Fri 3:40 PM"), in the person's own locale and time zone. */
function resetTime(until: number, now: number, locale?: string): string {
  const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  return new Date(until).toLocaleString(locale, until - now < 20 * 3_600_000 ? time : { ...time, weekday: 'short' });
}

/**
 * What went wrong and the one next step, from the engine's closed problem only: the single place its words live, read
 * before Send (the Send card) and after it (the failure card). Nothing here comes from the engine but the kind, the
 * tool's id and a reset time, so no log line, path, key or token can reach the page through it.
 */
export function engineProblemSentence(problem: GeneralImageEngineProblem, now: number = Date.now(), locale?: string): string {
  const tool = problem.tool ? TOOLS[problem.tool] : null;
  const name = tool?.name ?? null;
  switch (problem.kind) {
    case 'cli-signed-out':
      return tool?.command
        ? `The ${name} command-line tool isn’t signed in. Run ${tool.command} in Terminal and sign in, then restart the engine.`
        : 'The engine’s command-line tool isn’t signed in. Sign in to it in Terminal, then restart the engine.';
    case 'cli-missing':
      return `The ${name ?? 'engine’s'} command-line tool isn’t installed on this computer. Install it and sign in, then restart the engine.`;
    case 'usage-limit': {
      const who = name ?? 'The model';
      return problem.until !== undefined && problem.until > now
        ? `${who} has reached its usage limit until ${resetTime(problem.until, now, locale)}. Try again then, or restart the engine with a different model.`
        : `${who} has reached its usage limit. Try again when it resets, or restart the engine with a different model.`;
    }
    case 'key-missing':
      return `The engine has no ${name ?? 'model service'} key. Add the key, then restart the engine.`;
    case 'key-refused':
      return `${name ?? 'The model service'} didn’t accept the engine’s key or sign-in. Check it, then restart the engine.`;
    case 'sandbox-down':
      return 'The engine’s sandbox isn’t running. Start Docker, then restart the engine.';
    case 'offline':
      return `The engine couldn’t reach ${name ?? 'the model service'}. Check this computer’s internet connection, then try again.`;
    case 'provider-refused':
      return `${name ?? 'The model service'} refused this request. Change the request, then send it again.`;
    case 'timed-out':
      return `${name ?? 'The model'} took too long to answer. Try again in a moment.`;
  }
}
