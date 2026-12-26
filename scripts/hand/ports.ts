import { fillTexture } from '@/lib/fill/textureFill';
import type { HandPorts } from '@/lib/hand/play';
import { cutOut } from '@/lib/hand/play';
import { healAlong } from '@/ui/canvas/pixelOps/healScratchRepair';

/** The healing brush and the fill for a program without a window: the same code, run right here. */
const fill: HandPorts['fill'] = async (pixels, state, width, height) => fillTexture({ width, height, data: pixels }, state);

export const ports: HandPorts = {
  fill,
  healAlong: async (photo, way, radius, signal) => {
    const result = await healAlong({ way: [...way], kept: [], start: null, radius, clicked: false }, {
      rest: [], size: photo, strengthAt: () => 1, signal, fillHere: (pixels, state, w, h) => fill(pixels, state, w, h, signal),
      read: (rect) => ({ width: rect.w, height: rect.h, data: new Uint8Array(cutOut(photo, rect).buffer) }),
    });
    if (!result) return null;
    const { rect, now, healed } = result, data = new Uint8ClampedArray(healed.length);
    for (let i = 0; i < healed.length; i += 4) if (healed[i] !== now[i] || healed[i + 1] !== now[i + 1] || healed[i + 2] !== now[i + 2]) { data.set(healed.subarray(i, i + 3), i); data[i + 3] = 255; }
    return { rect, data };
  },
};
