/** The terminal sends Ctrl+C to every process of a command, and npm passes it on as well: a signal this soon is the same press. */
const ONE_PRESS_MS = 500;

/**
 * Ctrl+C during a command that can stop between two pieces of work: the first press calls `stop`, the next ends the process at once.
 * Call the result when the work is over; Ctrl+C then does what it always does.
 */
export function onInterrupt(stop: () => void, host: Pick<NodeJS.Process, 'on' | 'off' | 'exit'> = process, now = () => performance.now()): () => void {
  let pressed: number | null = null;
  const press = () => {
    if (pressed === null) {
      pressed = now();
      stop();
    } else if (now() - pressed >= ONE_PRESS_MS) host.exit(130);
  };
  host.on('SIGINT', press);
  return () => { host.off('SIGINT', press); };
}
