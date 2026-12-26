import { carryLight } from '@/lib/fill/carriedLight';
import { fillContentAware } from '@/lib/fill/contentAwareFill';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

import type { SelectionFillWorkerRequest, SelectionFillWorkerResponse, StrokeCapsuleMask, StrokeMaskPoint } from './selectionFillWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SelectionFillWorkerRequest>) => void) | null;
  postMessage: (message: SelectionFillWorkerResponse, transfer?: Transferable[]) => void;
};

function stampCapsule(
  roles: Uint8Array, width: number, height: number, points: readonly StrokeMaskPoint[], radius: number, mark: number,
  pixels?: Uint8ClampedArray,
): void {
  if (points.length === 0) return;
  const r2 = radius * radius;
  const rCeil = Math.ceil(radius);
  const stamp = (ax: number, ay: number, bx: number, by: number): void => {
    const vx = bx - ax, vy = by - ay, lenSq = vx * vx + vy * vy;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - rCeil));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + rCeil));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - rCeil));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by) + rCeil));
    for (let y = y0; y <= y1; y += 1) {
      const py = y + 0.5, row = y * width;
      for (let x = x0; x <= x1; x += 1) {
        const px = x + 0.5;
        let dx: number, dy: number;
        if (lenSq <= 1e-6) { dx = px - ax; dy = py - ay; }
        else {
          const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
          dx = px - (ax + t * vx); dy = py - (ay + t * vy);
        }
        if (dx * dx + dy * dy >= r2) continue;
        const idx = row + x;
        if (pixels && pixels[idx * 4 + 3] !== 255) continue;
        roles[idx] = mark;
      }
    }
  };
  if (points.length === 1) stamp(points[0]!.x, points[0]!.y, points[0]!.x, points[0]!.y);
  else for (let i = 1; i < points.length; i += 1) stamp(points[i - 1]!.x, points[i - 1]!.y, points[i]!.x, points[i]!.y);
}

function buildStrokeRoles(width: number, height: number, pixels: Uint8ClampedArray, mask: StrokeCapsuleMask): Uint8Array {
  const roles = new Uint8Array(width * height);
  for (let i = 0; i < roles.length; i += 1) if (pixels[i * 4 + 3] !== 255) roles[i] = FILL_IGNORED;
  if (mask.exclude) for (const seg of mask.exclude) stampCapsule(roles, width, height, seg, mask.radius, FILL_IGNORED);
  stampCapsule(roles, width, height, mask.points, mask.radius, FILL_HOLE, pixels);
  return roles;
}

scope.onmessage = async (event) => {
  const { kind, width, height, pixels, state, skipBars, wideStroke, strokeMask } = event.data;
  try {
    const data = new Uint8ClampedArray(pixels);
    const image = { width, height, data };
    const roles = strokeMask && state.byteLength === 0
      ? buildStrokeRoles(width, height, data, strokeMask)
      : new Uint8Array(state);
    const native = await loadTextureFillWasm();
    const options = {
      seed: 1, native, skipBars, wideStroke,
      onProgress: (fraction: number) => scope.postMessage({ kind: 'progress', fraction }),
    };
    // Thin letter strokes skip line-splitting so wood grain and fabric seams stay fast and local.
    let filled: Uint8ClampedArray | null = null;
    if (kind === 'strokes') {
      filled = fillTexture(image, roles, options);
      if (filled) carryLight({ width, height, data: filled }, roles, native);
    } else if (kind === 'texture') {
      filled = fillContentAware(image, roles, options);
    }
    // A surround too thin to hold one clean patch still has colours to carry across.
    filled ??= fillSmooth(image, roles, options);
    if (!filled) { scope.postMessage({ kind: 'no-surround' }); return; }
    const buffer = filled.buffer as ArrayBuffer;
    scope.postMessage({ kind: 'done', pixels: buffer }, [buffer]);
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
