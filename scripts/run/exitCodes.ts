import { RUN_EXIT, type RunRecord } from '@/lib/run/contract';
import { CatalogueUsageError } from '../catalogue/spec';

const FLAG = '--exit-codes';
export const EXIT_CODES_HELP = `${FLAG} run-v1  Use the shared exit codes: 0 every photo passed, 2 finished and some photos need you, 1 did not finish,
  64 bad arguments. Without it, the codes are this command's own. Either way each photo's answer is in <out>/run-v1/
  (docs/run-contract.md); \`npm run run:read -- <out>\` shows it.`;

let run: 'none' | 'open' | RunRecord = 'none';
export const noteRun = (state: 'open' | RunRecord): void => { run = state; };

export interface GivenCommand { readonly args: readonly string[]; readonly cwd: string }
let command: GivenCommand | null = null;
export const givenCommand = (): GivenCommand | null => command;

export interface ExitCodes {
  readonly shared: boolean;
  readonly argv: readonly string[];
  accepted(): void;
  threw(error: unknown): void;
}

const isUsageError = (error: unknown): boolean => error instanceof CatalogueUsageError || (error as Error | null)?.name === 'UsageError';

export function sharedExitCode(state: 'none' | 'open' | RunRecord, own: number, ended: { readonly accepted: boolean; readonly error?: unknown }): number {
  if (typeof state === 'object' && state.state === 'finished' && !('error' in ended) && (own === 0 || own === 2)) return state.exit!.code;
  if (state !== 'none') return RUN_EXIT.didNotFinish;
  if ('error' in ended) return !ended.accepted || isUsageError(ended.error) ? RUN_EXIT.badArguments : RUN_EXIT.didNotFinish;
  return own;
}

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
// End by re-raising the signal instead of an exit code: after a numeric code, shell loops over folders and npm go on to the next item.
export function endBySignal(signal: NodeJS.Signals): void {
  if (!isCommand) return;
  process.on('exit', () => {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
    // Wait briefly after kill because the OS may deliver the signal to another thread moments after kill returns.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  });
}
