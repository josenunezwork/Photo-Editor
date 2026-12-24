import { SEND_NOTHING_ARGS } from '../../../scripts/catalogue/releaseSendNothing';
import type { BatchProgram } from '../batch/protocol';

/**
 * The arguments a batch program runs with. A saved "Best quality" yes lets a release send photos with no flag at all, so
 * the app's release always says that nothing is sent. It is decided here and not in the main process, because this file
 * is in the release's own bundle: the two can never be built with different settings of the switch.
 */
export function programArgs(program: BatchProgram, args: readonly string[]): string[] {
  return program === 'releaseCli' ? [...args, ...SEND_NOTHING_ARGS] : [...args];
}
