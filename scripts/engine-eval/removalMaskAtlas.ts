import type { MatteGrid, PartAtlas, PartRef, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

export function maskCrop(data: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const result = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (y + roi.y) * width + roi.x;
    result.set(data.subarray(start, start + roi.width), y * roi.width);
  }
  return result;
}

/** A native binary footprint supplies the grounded mask and independently caps native writes. */
export function removalMaskAtlas(
  atlas: PartAtlas, mark: string, native: Pick<Raster, 'width' | 'height'>,
  working: Pick<Raster, 'width' | 'height'>, support: Uint8Array, protectedPixels?: Uint8Array,
) {
  if (support.length !== native.width * native.height || (protectedPixels && protectedPixels.length !== support.length)) {
    throw new Error('Removal support must use the source raster grid.');
  }
  const sameGrid = native.width === working.width && native.height === working.height;
  const limit = protectedPixels ? support.map((value, i) => protectedPixels[i] ? 0 : value) : support;
  const work = sameGrid ? limit : new Uint8Array(working.width * working.height);
  const workProtected = sameGrid ? protectedPixels : protectedPixels && new Uint8Array(work.length);
  if (!sameGrid) {
    for (let y = 0; y < native.height; y++) {
      const workY = Math.floor(y * working.height / native.height);
      for (let x = 0; x < native.width; x++) {
        const i = y * native.width + x;
        const j = workY * working.width + Math.floor(x * working.width / native.width);
        if (limit[i]) work[j] = 255;
        if (workProtected && protectedPixels![i]) {
          // Area downsampling mixes a native edge pixel into both neighbouring working cells.
          const right = Math.ceil((x + 1) * working.width / native.width);
          const bottom = Math.ceil((y + 1) * working.height / native.height);
          for (let row = workY; row < bottom; row++) {
            const left = Math.floor(x * working.width / native.width);
            workProtected.fill(1, row * working.width + left, row * working.width + right);
          }
        }
      }
    }
    if (workProtected) {
      for (let i = 0; i < work.length; i++) if (workProtected[i]) work[i] = 0;
    }
  }
  const isMark = (ref: PartRef) => 'part' in ref && ref.part === mark;
  const get = (grid: MatteGrid, roi?: PixelRect) => {
    const onNative = grid === 'native-roi';
    const data = onNative ? limit : work;
    return roi ? maskCrop(data, onNative ? native.width : working.width, roi) : data;
  };
  const substituted: PartAtlas = {
    ...atlas,
    getMask: (ref, grid, roi) => isMark(ref) ? get(grid, roi) : atlas.getMask(ref, grid, roi),
    isReliable: ref => isMark(ref) || atlas.isReliable(ref),
    getWriteScope: ref => isMark(ref) ? get : atlas.getWriteScope?.(ref),
  };
  return { atlas: substituted, work, limit, workProtected };
}

export function outsideWrites(before: Raster, after: Raster, limit: Uint8Array): number {
  if (before.width !== after.width || before.height !== after.height || limit.length * 4 !== after.data.length) {
    throw new Error('Write audit requires matching raster grids.');
  }
  let count = 0;
  for (let i = 0; i < limit.length; i++) {
    if (limit[i]) continue;
    const j = i * 4;
    count += Number(before.data[j] !== after.data[j] || before.data[j + 1] !== after.data[j + 1]
      || before.data[j + 2] !== after.data[j + 2] || before.data[j + 3] !== after.data[j + 3]);
  }
  return count;
}
