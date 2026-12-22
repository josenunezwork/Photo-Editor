import type { LayerResourceBridge } from '@/state/layerResourceBridge';

/**
 * Runs `read` once the photo's newest frame has finished on the GPU, and returns a cancel. A small readback
 * waits for every draw queued before it, so reading straight after a full-size render of a large photo froze
 * the page until that render ended. The read itself stays the synchronous one: the asynchronous sampler
 * shrinks differently and would change what these panels show.
 */
export function afterPhotoDrawn(bridge: LayerResourceBridge, read: () => void): () => void {
  const controller = new AbortController();
  const readUnlessCancelled = () => { if (!controller.signal.aborted) read(); };
  const frame = window.requestAnimationFrame(() => {
    if (!bridge.whenPhotoDrawn) { readUnlessCancelled(); return; }
    void bridge.whenPhotoDrawn(controller.signal).catch(() => undefined).then(readUnlessCancelled);
  });
  return () => {
    controller.abort();
    window.cancelAnimationFrame(frame);
  };
}
