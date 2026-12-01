import type { Size } from '@/lib/marketplace/types';
import { sameFrameSize } from './framing';
import type { MatteWriteScope, PixelRect } from './layerProgramTypes';
import { projectWriteScope } from './matteExpr';
import { overlayStrokeFootprint, type TextBadgeColour } from './overlayStrokeFootprint';
import { SCENE_MODEL_GRID, type SceneNativeRoiMask, type SceneNormalizedBox } from './sceneModelTypes';

const MAX_CROP_EDGE = 192;
const CONTEXT_PX = 8;
const NATIVE_READ_MS = 250;

export interface NativeMarkRead {
  readonly size: Size;
  readonly read: (roi: PixelRect, signal: AbortSignal) => Promise<Uint8Array | null>;
  readonly permission?: Uint8Array;
  readonly selectionBounds?: () => SceneNormalizedBox | null;
}

/** Exact ROI evidence is zero outside the measured rectangle, including on a differently rounded Keep ROI. */
export function nativeMarkMaskInRoi(mark: SceneNativeRoiMask, roi: PixelRect): Uint8Array {
  const { box, alpha } = mark;
  const output = new Uint8Array(roi.width * roi.height);
  const left = Math.max(roi.x, box.x), right = Math.min(roi.x + roi.width, box.x + box.width);
  if (left >= right) return output;
  const bottom = Math.min(roi.y + roi.height, box.y + box.height);
  for (let y = Math.max(roi.y, box.y); y < bottom; y++) {
    const start = (y - box.y) * box.width + left - box.x;
    output.set(alpha.subarray(start, start + right - left), (y - roi.y) * roi.width + left - roi.x);
  }
  return output;
}

/** Read only the measured ROI and release the draft path if its source is no longer available. */
export async function readNativeMarkCrop(
  port: NativeMarkRead, box: PixelRect, signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (signal.aborted) return null;
  const deadline = new AbortController();
  const readSignal = AbortSignal.any([signal, deadline.signal]);
  const data = await new Promise<Uint8Array | null>(resolve => {
    const stop = () => finish(null);
    const timer = setTimeout(() => deadline.abort(), NATIVE_READ_MS);
    const finish = (bytes: Uint8Array | null) => {
      clearTimeout(timer);
      readSignal.removeEventListener('abort', stop);
      resolve(bytes);
    };
    readSignal.addEventListener('abort', stop, { once: true });
    void Promise.resolve().then(() => readSignal.aborted ? null : port.read(box, readSignal)).then(finish, stop);
  });
  return !readSignal.aborted && data?.length === box.width * box.height * 4 ? data : null;
}

export async function groundNativeChromaticMark(input: {
  readonly port: NativeMarkRead;
  readonly near?: SceneNormalizedBox;
  readonly colour: TextBadgeColour;
  readonly working: Size;
  readonly workingPermission?: Uint8Array;
  readonly writeScope?: MatteWriteScope;
  readonly signal: AbortSignal;
}): Promise<Readonly<{ alpha: Uint8Array; native: SceneNativeRoiMask }> | null> {
  const { port, working, near, writeScope, signal } = input;
  const native = port.size;
  const bounds = near ?? port.selectionBounds?.();
  if (!bounds || native.width < working.width || native.height < working.height || sameFrameSize(working, native)) return null;

  const scaledX = (value: number) => value * native.width / SCENE_MODEL_GRID;
  const scaledY = (value: number) => value * native.height / SCENE_MODEL_GRID;
  const left = Math.max(0, Math.floor(scaledX(bounds.left)) - CONTEXT_PX);
  const top = Math.max(0, Math.floor(scaledY(bounds.top)) - CONTEXT_PX);
  const right = Math.min(native.width, Math.ceil(scaledX(bounds.right)) + CONTEXT_PX);
  const bottom = Math.min(native.height, Math.ceil(scaledY(bounds.bottom)) + CONTEXT_PX);
  const box = { x: left, y: top, width: right - left, height: bottom - top };
  if (box.width <= 2 * CONTEXT_PX || box.height <= 2 * CONTEXT_PX
    || box.width > MAX_CROP_EDGE || box.height > MAX_CROP_EDGE) return null;

  const data = await readNativeMarkCrop(port, box, signal);
  if (!data) return null;

  // Inspect the padded crop before clipping. A stroke continuing into a forbidden region
  // cannot corroborate a separate mark on the permitted side of the boundary.
  const measured = overlayStrokeFootprint(data, box.width, box.height, input.colour);
  if (!measured) return null;
  const nativeScope = writeScope?.('native-roi', box, native);
  const nativeAllowed = input.workingPermission && projectWriteScope(input.workingPermission, working, native, box);
  const workingScope = writeScope?.('working', { x: 0, y: 0, ...working }, working);
  const allowed = new Uint8Array(measured.core.length);
  const projected = new Int32Array(allowed.length);
  const blocked = new Set<number>();
  const permission = port.permission;
  if (permission && permission.length !== native.width * native.height) return null;
  const workingX = (x: number) => Math.floor((x + 0.5) * working.width / native.width);
  const workingY = (y: number) => Math.floor((y + 0.5) * working.height / native.height);
  for (let i = 0; i < allowed.length; i++) {
    if (!measured.core[i]) continue;
    const x = box.x + i % box.width, y = box.y + Math.floor(i / box.width);
    const wi = workingY(y) * working.width + workingX(x);
    projected[i] = wi;
    if ((nativeScope && nativeScope[i] !== 255) || (nativeAllowed && nativeAllowed[i] < 128)
      || (workingScope && workingScope[wi] !== 255)
      || (permission && permission[y * native.width + x] !== 255)) {
      blocked.add(wi);
    } else {
      allowed[i] = 255;
    }
  }

  const alpha = new Uint8Array(working.width * working.height);
  let ink = 0;
  for (let i = 0; i < allowed.length; i++) {
    if (!allowed[i]) continue;
    const x = i % box.width, y = Math.floor(i / box.width);
    if (x === 0 || y === 0 || x === box.width - 1 || y === box.height - 1) return null;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const neighbor = i + dy * box.width + dx;
        if (measured.core[neighbor] && !allowed[neighbor]) return null;
      }
    }
    if (blocked.has(projected[i]!)) return null;
    alpha[projected[i]!] = 255;
    ink++;
  }
  return ink >= 12 ? { alpha, native: { box, alpha: allowed } } : null;
}
