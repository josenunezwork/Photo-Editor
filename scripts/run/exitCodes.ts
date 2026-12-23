/** `--exit-codes run-v1`: the one meaning of the exit codes in docs/run-contract.md, for every batch command. Without it a command keeps its own. */
import { RUN_EXIT, type RunRecord } from '@/lib/run/contract';
import { CatalogueUsageError } from '../catalogue/spec';

const FLAG = '--exit-codes';
/** For a command's help, after its own codes. */
export const EXIT_CODES_HELP = `${FLAG} run-v1  Use the shared exit codes: 0 every photo passed, 2 finished and some photos need you, 1 did not finish,
  64 bad arguments. Without it, the codes are this command's own. Either way each photo's answer is in <out>/run-v1/
  (docs/run-contract.md); \`npm run run:read -- <out>\` shows it.`;

/** A process runs one command, so what happened to its run is known once here, whichever way the command ends. */
let run: 'none' | 'open' | RunRecord = 'none';
export const noteRun = (state: 'open' | RunRecord): void => { run = state; };

/** What was typed after the script's name, and where. */
export interface GivenCommand { readonly args: readonly string[]; readonly cwd: string }
let command: GivenCommand | null = null;
/** Null when this process was not started as a batch command. */
export const givenCommand = (): GivenCommand | null => command;

export interface ExitCodes {
  /** `--exit-codes run-v1` was given. */
  readonly shared: boolean;
  /** The command's arguments, without the flag. */
  readonly argv: readonly string[];
  /** The arguments were read: from here on an error means that the run did not finish, unless it is a usage error. */
  accepted(): void;
  /** The command ends on this error. */
  threw(error: unknown): void;
}

const isUsageError = (error: unknown): boolean => error instanceof CatalogueUsageError || (error as Error | null)?.name === 'UsageError';

/** The shared code for a command that would end with `own`. */
export function sharedExitCode(state: 'none' | 'open' | RunRecord, own: number, ended: { readonly accepted: boolean; readonly error?: unknown }): number {
  // A finished record says nothing about what broke after it: only a command that itself ends well (0, or 2 for photos to
  // look at) ends on the record's code.
  if (typeof state === 'object' && state.state === 'finished' && !('error' in ended) && (own === 0 || own === 2)) return state.exit!.code;
  if (state !== 'none') return RUN_EXIT.didNotFinish;
  if ('error' in ended) return !ended.accepted || isUsageError(ended.error) ? RUN_EXIT.badArguments : RUN_EXIT.didNotFinish;
  return own;
}

/** Call it first. The code is set as the process ends, so it holds for every way out of the command. */
export function exitCodes(args: readonly string[]): ExitCodes {
  const argv = [...args];
  command = { args: [...args], cwd: process.cwd() };
  const ended: { accepted: boolean; error?: unknown } = { accepted: false };
  const at = argv.findIndex(arg => arg === FLAG || arg.startsWith(FLAG + '='));
  if (at >= 0) {
    const [found] = argv.splice(at, 1);
    const value = found === FLAG ? argv.splice(at, 1)[0] : found!.slice(FLAG.length + 1);
    if (value !== 'run-v1' || argv.some(arg => arg === FLAG || arg.startsWith(FLAG + '='))) {
      process.stderr.write(`${FLAG} takes one value, run-v1\n`);
      process.exit(RUN_EXIT.badArguments);
    }
    process.on('uncaughtExceptionMonitor', error => { ended.error = error; });
    process.on('exit', code => { process.exitCode = sharedExitCode(run, code, ended); });
  }
  isCommand = true;
  return { argv, shared: at >= 0, accepted: () => { ended.accepted = true; }, threw: error => { ended.error = error; } };
}

let isCommand = false;
/**
 * The person stopped this command with `signal`. However it then comes to its end, it ends by that signal and not with a code: after
 * a code, a shell loop over folders and `npm` go on with the next one. A process that only uses a tool's functions is left alone.
 */
export function endBySignal(signal: NodeJS.Signals): void {
  if (!isCommand) return;
  process.on('exit', () => {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
    // The system may give the signal to another thread, which takes it a moment after `kill` returns.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  });
}
