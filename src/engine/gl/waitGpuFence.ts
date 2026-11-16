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

