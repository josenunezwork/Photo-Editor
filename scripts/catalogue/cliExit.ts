/**
 * Ends a finished command-line run that something it opened still holds open.
 *
 * Call it after the work is done and `process.exitCode` is set. The timer is unref'd, so it never keeps the process
 * alive: a run whose event loop drains exits as usual and the timer never fires. When something the run opened still
 * holds the loop after `graceMs`, the run names those resources on stderr (so the leak can be found) and exits with
 * the code it already chose. Seen on Linux CI, where a resumed catalogue release finished its report and then hung.
 */
export function exitIfStillHeld(command: string, graceMs = 5_000): void {
  const timer = setTimeout(() => {
    const held = process.getActiveResourcesInfo().filter(kind => kind !== 'Timeout');
    console.error(`${command} finished, but ${held.length ? held.join(', ') : 'an unnamed resource'} still held the process; exiting.`);
    process.exit();
  }, graceMs);
  timer.unref();
}

/**
 * Makes a run whose promise never settles fail loudly instead of exiting 0.
 *
 * Under vite-node a top-level await that never settles does not hold the process: once the event loop drains, Node
 * fires `beforeExit` and exits with whatever `process.exitCode` says, which is still 0 because the run never got to
 * set it. Seen with `catalogue:release`, which stopped after Prepare with no Method and no finished report. Register
 * this before awaiting: if the loop drains while `run` is still pending, it prints `<label> stopped before finishing
 * (last stage: …)` to stderr and sets exit code 1. A run that settles, either way, is left alone.
 */
export function exitLoudlyIfUnsettled<T>(label: string, run: Promise<T>, lastStage: () => string): Promise<T> {
  let settled = false;
  const onBeforeExit = () => {
    process.off('beforeExit', onBeforeExit);
    if (settled) return;
    console.error(`${label} stopped before finishing (last stage: ${lastStage()}).`);
    process.exitCode = 1;
  };
  process.on('beforeExit', onBeforeExit);
  // A side chain that handles both outcomes, so a rejected run is still reported by the caller's own await only.
  run.then(() => { settled = true; }, () => { settled = true; });
  return run;
}

/**
 * Remembers the last stage a run reported on stderr, for `exitLoudlyIfUnsettled`. Every write still goes to stderr
 * unchanged; `classify` names the stage a line belongs to, or returns undefined to keep the current one. The answer is
 * the stage and the last line printed in it, e.g. `Method, after "Method [3/10] released …"`.
 */
export function trackStderrStage(classify: (line: string) => string | undefined, initial = 'starting'): () => string {
  let stage = initial;
  let last = '';
  const write = process.stderr.write.bind(process.stderr) as (...args: unknown[]) => boolean;
  process.stderr.write = ((...args: unknown[]) => {
    const chunk = args[0];
    const text = typeof chunk === 'string' ? chunk : chunk instanceof Uint8Array ? Buffer.from(chunk).toString('utf8') : '';
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      stage = classify(line) ?? stage;
      last = line;
    }
    return write(...args);
  }) as typeof process.stderr.write;
  return () => last ? `${stage}, after ${JSON.stringify(last.length > 200 ? last.slice(0, 200) + '…' : last)}` : stage;
}
