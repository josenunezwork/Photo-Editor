import { generalImageEngineProblemResetAt, type GeneralImageEngineProblem, type GeneralImageEngineProblemTool } from '@/lib/automation/generalImage/engineProblem';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { arrowText } from '@/lib/shell/copyFormat';
import { upcomingTimeText } from '@/lib/shell/timeFormat';
// engineProblem.ts is a small leaf and platformHost is already in the shell; nothing of the request panel is imported,
// so Ask's Send card can read these words without pulling the panel's modules into Ask's chunk.

/**
 * How each tool is named, and the command a person runs to sign in to it; the command only for the command-line tools.
 * `update` is the tool's own update command, for the one tool the engine names as too old.
 */
const TOOLS: Readonly<Record<GeneralImageEngineProblemTool, Readonly<{ name: string; command?: string; update?: string }>>> = Object.freeze({
  'claude-cli': { name: 'Claude Code', command: 'claude', update: 'claude update' },
  'codex-cli': { name: 'Codex', command: 'codex' },
  'agy-cli': { name: 'Antigravity', command: 'agy' },
  gemini: { name: 'Gemini' },
  openai: { name: 'OpenAI' },
  anthropic: { name: 'Anthropic' },
});

/** The sign-in command the sentence names for a command-line tool, so a fix button copies exactly those words; null for the services. */
export function engineProblemToolCommand(tool: GeneralImageEngineProblemTool | undefined): string | null {
  return tool ? TOOLS[tool].command ?? null : null;
}

/** The command that updates a tool the engine is too new for, to show and copy; null where the engine never says that. */
export function engineProblemToolUpdate(tool: GeneralImageEngineProblemTool): string | null {
  return TOOLS[tool].update ?? null;
}

/** A tool too old for the engine. Only Claude's provider says so, and it says nothing else with this kind (claudeCliProvider.ts). */
export function engineProblemToolOutdated(problem: GeneralImageEngineProblem): boolean {
  return problem.kind === 'cli-not-accepted' && problem.tool === 'claude-cli';
}

/** Settings a copied start or restart command cannot repeat (engineProblem.ts, `omits`). */
const OMITTED = Object.freeze({ image: 'the image service settings', other: 'other settings', 'image,other': 'the image service and other settings' });
const leftOut = ({ omits }: GeneralImageEngineProblem): string => omits === 'models'
  ? ' It runs with a planner or settings that aren’t saved, so start it again with the command you used.' : omits
  ? ` The copied command leaves out ${OMITTED[omits]} you typed for this start and didn’t save. Add them to it if you still want them.` : '';

/** What to say beside Copy Restart Command where the engine's own reason is not shown; without one, what was typed is unknown. */
export function engineRestartNote(problem: GeneralImageEngineProblem | null | undefined): string {
  return problem ? leftOut(problem).trim() : 'The copied command uses your saved settings. Add again anything you only typed, such as turning images off.';
}

/** The desktop app's own labels (preferencesCopy, accountsCopy, desktopEngineStart), so the words point at real controls. */
const ACCOUNTS = arrowText('Preferences', 'Power…');
const RESTART = 'choose Restart Image Engine';

/** Whether this window is the desktop app, which has its own Accounts (sign-ins, keys) and a Restart Image Engine button. */
export function engineProblemOnDesktop(): boolean {
  return Boolean(getPlatformHost().accounts);
}

export interface EngineProblemWordsOptions {
  readonly now?: number;
  readonly locale?: string;
  /** Defaults to this window: the desktop app names its Accounts and Restart Image Engine instead of Terminal. */
  readonly desktop?: boolean;
}

/**
 * What went wrong and the one next step, from the engine's closed problem only: the single place its words live, read
 * before Send (the Send card) and after it (the failure card). Nothing here comes from the engine but the kind, the
 * tool's id and a reset time, so no log line, path, key or token can reach the page through it.
 *
 * "Restart the engine" is said only where the engine cannot pick the fix up by itself: a key and the planner are read
 * when it starts, while a command-line tool's sign-in, a newly installed tool and the sandbox are checked again on each
 * request.
 */
export function engineProblemSentence(problem: GeneralImageEngineProblem, options: EngineProblemWordsOptions = {}): string {
  const now = options.now ?? Date.now();
  const desktop = options.desktop ?? engineProblemOnDesktop();
  const tool = problem.tool ? TOOLS[problem.tool] : null;
  const name = tool?.name ?? null;
  switch (problem.kind) {
    case 'cli-signed-out':
      if (desktop) return `The ${name ?? 'engine’s'} command-line tool isn’t signed in. In ${ACCOUNTS}, choose Sign In… for ${name ?? 'it'}, then send again.`;
      return tool?.command
        ? `The ${name} command-line tool isn’t signed in. Run ${tool.command} in Terminal and sign in, then send again.`
        : 'The engine’s command-line tool isn’t signed in. Sign in to it in Terminal, then send again.';
    case 'cli-missing':
      return desktop
        ? `The ${name ?? 'engine’s'} command-line tool isn’t installed on this Mac. Install it and sign in under ${ACCOUNTS}, then send again.`
        : `The ${name ?? 'engine’s'} command-line tool isn’t installed on this computer. Install it and sign in, then send again.`;
    case 'cli-updated':
      return `${name ?? 'The engine’s command-line tool'} was updated. ${desktop ? 'Choose Restart Image Engine' : 'Restart the engine'}, then send again.${desktop ? '' : leftOut(problem)}`;
    case 'cli-not-accepted':
      if (engineProblemToolOutdated(problem)) return `${name} is too old for this engine. ${desktop ? `Update it, ${RESTART}` : `Run ${tool?.update} in Terminal, restart the engine`}, then send again.`;
      return `This engine accepts only one version of ${name ?? 'its command-line tool'}, and a different one is installed. Restarting as before won’t help: start the engine set to accept the installed version, then send again.${desktop || !problem.pin ? '' : leftOut(problem)}`;
    case 'cli-not-signed':
      return `The ${name ?? 'command-line tool'} on this Mac isn’t from ${name ? 'Anthropic' : 'its maker'}, so nothing was sent to it. Install ${name ?? 'it'} from ${name ? 'Anthropic' : 'its maker'}, then send again.`;
    case 'cli-answer-unknown':
      return `${name ?? 'The engine’s command-line tool'} was updated and answers in a way this version doesn’t know yet. Update this app, or ${desktop ? `open ${ACCOUNTS} and choose another for Thinking` : 'restart the engine with a different model'}.`;
    case 'usage-limit': {
      const who = name ?? 'The model';
      if (problem.until !== undefined && problem.until <= now) return `${who}’s usage limit has reset, so you can send this request now.`;
      const until = generalImageEngineProblemResetAt(problem, now);
      const other = desktop ? `open ${ACCOUNTS} and choose another for Thinking` : 'restart the engine with a different model';
      return until !== null
        ? `${who} has reached its usage limit until ${upcomingTimeText(until, now, options.locale)}. Try again then, or ${other}.`
        : `${who} has reached its usage limit. Try again when it resets, or ${other}.`;
    }
    case 'key-missing':
      return desktop
        ? `The engine has no ${name ?? 'model service'} key. Add it in ${ACCOUNTS}, then ${RESTART}.`
        : `The engine has no ${name ?? 'model service'} key. Add the key, then restart the engine.${leftOut(problem)}`;
    case 'key-refused':
      return desktop
        ? `${name ?? 'The model service'} didn’t accept the engine’s key. Check it in ${ACCOUNTS}, then ${RESTART}.`
        : `${name ?? 'The model service'} didn’t accept the engine’s key. Check the key, then restart the engine.${leftOut(problem)}`;
    case 'sandbox-down':
      return desktop
        ? `The cut-out helper isn’t running. In ${ACCOUNTS}, choose Start Cut-out Helper, then send again.`
        : 'The engine’s sandbox isn’t running. Start Docker, then send again.';
    case 'sandbox-recovering':
      return desktop
        ? 'The cut-out helper is recovering after a slow step, so no request can start. Wait a minute or two, then check the connection.'
        : 'The engine’s sandbox is recovering after a slow step, so no request can start. Wait a minute or two, then check the connection.';
    case 'offline':
      return `The engine couldn’t reach ${name ?? 'the model service'}. Check this computer’s internet connection, then try again.`;
    case 'provider-refused':
      return `${name ?? 'The model service'} refused this request. Change the request, then send it again.`;
    case 'timed-out':
      return `${name ?? 'The model'} took too long to answer. Try again in a moment.`;
  }
}
