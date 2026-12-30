const LEAVING = 'gimpshop: the request leaves now';

export const sayRequestLeaves = () => new Promise<void>(done => { process.stderr.write(LEAVING + '\n', () => done()); });

export function keyWrapperNeverStarted(error: unknown): boolean {
  return error instanceof Error && 'syscall' in error && typeof error.syscall === 'string' && error.syscall.startsWith('spawn');
}

// Only a self-completed exit with an exit code and without the leaving marker proves nothing left; a stopped or timed-out process may have sent.
export function nothingLeft(error: unknown): boolean {
  if (keyWrapperNeverStarted(error)) return true;
  return error instanceof Error && 'code' in error && typeof error.code === 'number' && !('killed' in error && error.killed) && !('signal' in error && error.signal)
    && 'stderr' in error && typeof error.stderr === 'string' && !error.stderr.includes(LEAVING);
}
