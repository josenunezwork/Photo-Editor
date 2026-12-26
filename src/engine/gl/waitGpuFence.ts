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

/** Resolves once the card has done everything it was sent so far; the page goes on until then. A stopped wait resolves at once. */
export async function whenGpuCaughtUp(gl: WebGL2RenderingContext, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || gl.isContextLost() || typeof gl.fenceSync !== 'function') return;
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return;
  gl.flush();
  try {
    await waitGpuFenceAsync(gl, sync, signal);
  } finally {
    gl.deleteSync(sync);
  }
}
