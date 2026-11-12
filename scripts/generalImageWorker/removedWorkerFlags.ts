/**
 * Worker flags whose feature was removed or replaced. The launcher reads only the flags it knows,
 * so without this check a removed flag would be silently ignored and the operator would believe
 * the old feature was configured. The worker stops instead, with one sentence naming what to do.
 */
const REMOVED_WORKER_FLAGS: Readonly<Record<string, string>> = {
  '--sam-python': 'SAM 2.1 was removed; use --sam31-python, --sam31-checkpoint and --sam31-code-root instead (see docs/SAM_LOCAL_SETUP.md).',
  '--sam-checkpoint': 'SAM 2.1 was removed; use --sam31-python, --sam31-checkpoint and --sam31-code-root instead (see docs/SAM_LOCAL_SETUP.md).',
  '--sam-code-root': 'SAM 2.1 was removed; use --sam31-python, --sam31-checkpoint and --sam31-code-root instead (see docs/SAM_LOCAL_SETUP.md).',
  '--intermediate-stage-bytes': 'Private intermediate images were removed, so --intermediate-stage-bytes has no replacement; drop the flag.',
};

/** The sentence for the first removed flag in `argv` (also in `--flag=value` form), or null. */
export function removedWorkerFlagMessage(argv: readonly string[]): string | null {
  for (const argument of argv) {
    const flag = argument.split('=', 1)[0]!;
    if (Object.hasOwn(REMOVED_WORKER_FLAGS, flag)) return REMOVED_WORKER_FLAGS[flag]!;
  }
  return null;
}
