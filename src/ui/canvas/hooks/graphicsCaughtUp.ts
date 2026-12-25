/**
 * Ends once the graphics card has done what it was given so far. Right after a change of photo that is all of the photo's
 * pixels and its first drawing, and anything asked of the card before then holds the window still for as long.
 *
 * Pass null until the engine draws on `canvas`: the first to ask for a canvas's context decides how it is made.
 */
export async function graphicsCaughtUp(canvas: HTMLCanvasElement | null, signal: AbortSignal): Promise<void> {
  const gl = canvas?.getContext('webgl2');
  const fence = typeof gl?.fenceSync === 'function' ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  if (!gl || !fence) return;
  gl.flush();
  try {
    const { waitGpuFenceAsync } = await import('@/engine/gl/waitGpuFence');
    await waitGpuFenceAsync(gl, fence, signal);
  } finally { gl.deleteSync(fence); }
}
