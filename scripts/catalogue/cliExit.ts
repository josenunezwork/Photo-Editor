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
