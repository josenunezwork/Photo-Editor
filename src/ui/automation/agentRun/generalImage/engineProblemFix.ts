import { generalImageEngineProblemResetAt, type GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import { engineProblemToolCommand } from './engineProblemCopy';
import { ENGINE_PROBLEM_FIX_COPY } from './engineProblemFixCopy';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';

/**
 * The controls that carry out the one next step an engine problem sentence names (engineProblemCopy.ts), in the order
 * the sentence says them. Each only opens, re-checks or restarts something the person could already reach by hand:
 * none sends, signs in, stores a key or changes when Send is allowed.
 */
export type EngineProblemFixAction =
  | Readonly<{ kind: 'open-accounts' }>
  | Readonly<{ kind: 'restart-engine' }>
  | Readonly<{ kind: 'copy-command'; command: string; label: string }>
  | Readonly<{ kind: 'wait-until'; until: number }>
  | Readonly<{ kind: 'check-again' }>;

export interface EngineProblemFixOptions {
  /** The desktop app (it has Accounts and Restart Image Engine); otherwise the web page, whose fixes are Terminal commands. */
  readonly desktop: boolean;
  readonly now: number;
}

const OPEN_ACCOUNTS: EngineProblemFixAction = Object.freeze({ kind: 'open-accounts' });
const RESTART: EngineProblemFixAction = Object.freeze({ kind: 'restart-engine' });
const CHECK_AGAIN: EngineProblemFixAction = Object.freeze({ kind: 'check-again' });

const copyRestart = (problem: GeneralImageEngineProblem): readonly EngineProblemFixAction[] => {
  const command = ENGINE_CONNECTION_COPY.restartCommand(problem);
  return command === null ? [] : [{ kind: 'copy-command', command, label: ENGINE_CONNECTION_COPY.copyRestart }];
};

/**
 * At most two, so the row never outgrows the sentence. `provider-refused` and `timed-out` get none: the card's own
 * action (change the request, try again) already is the fix.
 */
export function engineProblemFix(problem: GeneralImageEngineProblem, { desktop, now }: EngineProblemFixOptions): readonly EngineProblemFixAction[] {
  switch (problem.kind) {
    case 'cli-signed-out': {
      if (desktop) return [OPEN_ACCOUNTS];
      const command = engineProblemToolCommand(problem.tool);
      return command ? [{ kind: 'copy-command', command, label: ENGINE_PROBLEM_FIX_COPY.copySignIn }] : [];
    }
    case 'cli-missing':
    case 'cli-not-signed':
    case 'cli-answer-unknown':
    case 'sandbox-down':
      return desktop ? [OPEN_ACCOUNTS] : [];
    case 'key-missing':
    case 'key-refused':
      return desktop ? [OPEN_ACCOUNTS, RESTART] : copyRestart(problem);
    case 'cli-updated':
      return desktop ? [RESTART] : copyRestart(problem);
    case 'cli-not-accepted':
      // The desktop app always starts its own engine with the installed version, so this one was started by hand, by a
      // command the app cannot know. A browser gets the command only when the engine said which side it surely fixes.
      return desktop || !problem.pin ? [] : [{ kind: 'copy-command', command: ENGINE_CONNECTION_COPY.acceptInstalledCommand(problem.pin, problem.carry), label: ENGINE_CONNECTION_COPY.copyStart }];
    case 'usage-limit': {
      const until = generalImageEngineProblemResetAt(problem, now);
      const wait: EngineProblemFixAction[] = until === null ? [] : [{ kind: 'wait-until', until }];
      return desktop ? [...wait, OPEN_ACCOUNTS] : wait;
    }
    case 'sandbox-recovering':
    case 'offline':
      return [CHECK_AGAIN];
    case 'provider-refused':
    case 'timed-out':
      return [];
  }
}
