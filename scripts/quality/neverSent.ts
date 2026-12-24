/**
 * Proof that a paid call did not leave this computer. The process that holds the key says on stderr that it is about to
 * send; the key wrapper passes that line through. A wrapper that cannot start, or that finds no key, ends without it.
 */
const LEAVING = 'gimpshop: the request leaves now';

/** The process with the key awaits this right before it sends, so the line is out before anything else can be. */
export const sayRequestLeaves = () => new Promise<void>(done => { process.stderr.write(LEAVING + '\n', () => done()); });

/** A wrapper that could not be started read no key and sent nothing. */
export function keyWrapperNeverStarted(error: unknown): boolean {
  return error instanceof Error && 'syscall' in error && typeof error.syscall === 'string' && error.syscall.startsWith('spawn');
}

/** Only an ending by itself, with an exit code and without the line, proves it. A stopped or timed-out process may have sent. */
export function nothingLeft(error: unknown): boolean {
  if (keyWrapperNeverStarted(error)) return true;
  return error instanceof Error && 'code' in error && typeof error.code === 'number' && !('killed' in error && error.killed) && !('signal' in error && error.signal)
    && 'stderr' in error && typeof error.stderr === 'string' && !error.stderr.includes(LEAVING);
}
