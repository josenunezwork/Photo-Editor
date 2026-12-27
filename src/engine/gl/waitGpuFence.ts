import { glBatchClean, glErrorsSeen } from './glErrorPolicy';

export function waitGpuFenceAsync(
  gl: WebGL2RenderingContext,
  sync: WebGLSync,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const poll = () => {
      if (signal?.aborted || gl.isContextLost()) {
        resolve(false);
        return;
      }
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
        resolve(true);
        return;
      }
      if (status === gl.WAIT_FAILED) {
        resolve(false);
        return;
      }
      setTimeout(poll, 2);
    };
    poll();
  });
}

/** A fence that comes back this soon had nothing before it. */
const CAUGHT_UP_MS = 12;

/**
 * Resolves once the card has done everything it was sent; the page goes on until then. A frame drawn during the wait is
 * behind the fence, so it is asked again until a fence comes straight back, but not for ever on a page that keeps drawing.
 * A stopped wait resolves at once.
 */
export async function whenGpuCaughtUp(gl: WebGL2RenderingContext, signal?: AbortSignal): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    if (signal?.aborted || gl.isContextLost() || typeof gl.fenceSync !== 'function') return;
    const sentAt = performance.now();
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    try {
      if (!await waitGpuFenceAsync(gl, sync, signal)) return;
    } finally {
      gl.deleteSync(sync);
    }
    if (performance.now() - sentAt < CAUGHT_UP_MS) return;
  }
}

/**
 * The batch check of a long upload between two of its parts. Asked at once, it would hold the page until the card has taken
 * them in; so the page goes on until then. An error somebody else met meanwhile may have been this batch's, and counts too.
 */
export async function gpuBatchCleanLater(gl: WebGL2RenderingContext, signal?: AbortSignal): Promise<boolean> {
  const before = glErrorsSeen(gl);
  // A hidden window's timers run once a second or less, and nobody sees it stand.
  if (!globalThis.document?.hidden) await whenGpuCaughtUp(gl, signal);
  const clean = glBatchClean(gl) && glErrorsSeen(gl) === before;
  await new Promise<void>(resolve => { setTimeout(resolve, 0); });
  return clean;
}
