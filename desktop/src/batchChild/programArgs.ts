import { QUALITY_CHOICE_ON } from '../../../src/lib/run/quality/choice';
import type { BatchProgram } from '../batch/protocol';

/**
 * The arguments a batch program runs with. A saved "Best quality" yes lets a release send photos with no flag at all, so
 * the app's release says `--quality mac`: nothing is sent. It is decided here and not in the main process, because this
 * file is in the release's own bundle: the two can never be built with different settings of the switch.
 */
export function programArgs(program: BatchProgram, args: readonly string[], qualityChoice = QUALITY_CHOICE_ON): string[] {
  // With the switch off nothing asks for a saved yes, and the release does not know the flag.
  return program === 'releaseCli' && qualityChoice ? [...args, '--quality', 'mac'] : [...args];
}
