import type { Compositor } from '@/engine/Compositor';

const canvases = new WeakMap<Compositor, HTMLCanvasElement>();

/** Said by whoever makes the engine. The first to ask for a canvas's context decides how it is made, so nobody asks before. */
export function noteEngineCanvas(engine: Compositor, canvas: HTMLCanvasElement): void { canvases.set(engine, canvas); }

/**
 * Ends once the graphics card has done what it was given so far. Right after a photo was opened or came to the front that is
 * all of its pixels, and the first question to the card before then holds the window still for as long as they take: up to a
 * second on a busy computer. So whatever reads pixels back, and can wait, waits here first.
 */
export async function graphicsCaughtUp(engine: Compositor | null, signal?: AbortSignal): Promise<void> {
  const gl = engine && canvases.get(engine)?.getContext('webgl2');
  const fence = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!gl || !fence) return;
  gl.flush();
  try {
    const { waitGpuFenceAsync } = await import('@/engine/gl/waitGpuFence');
    await waitGpuFenceAsync(gl, fence, signal);
  } finally { gl.deleteSync(fence); }
}

/** The same for what nobody waits for: asked again until the card has nothing left, also of what was drawn meanwhile. */
export async function graphicsAtRest(engine: Compositor, signal: AbortSignal): Promise<void> {
  const gl = canvases.get(engine)?.getContext('webgl2');
  if (gl) await (await import('@/engine/gl/waitGpuFence')).whenGpuCaughtUp(gl, signal);
}
