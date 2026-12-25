import type { MeasuredSize } from './exportPreviewStatus';

/** Below this a photo falls apart, so a smaller picture is the better answer. */
export const LOWEST_FITTED_QUALITY = 10;
const MAX_WHOLE_ENCODES = 5;

/** `fits` false: even the lowest quality is over the limit, and `size` says by how much. */
export interface ExportSizeFit { readonly percent: number; readonly size: MeasuredSize; readonly fits: boolean }

/**
 * The highest quality, `top` at most, whose file is no larger than `maxBytes`. `measure` may answer with an estimate from
 * parts of a large photo; the answer is then checked on the whole file (`measureWhole`), because an estimate that is a few
 * percent low would be refused at the end. Null when nothing could be measured.
 */
export async function fitExportQuality({ top, maxBytes, measure, measureWhole }: {
  top: number;
  maxBytes: number;
  measure: (percent: number) => Promise<MeasuredSize | null>;
  /** Null when the whole file is too large to try. */
  measureWhole: (percent: number) => Promise<number | null>;
}): Promise<ExportSizeFit | null> {
  const known = new Map<number, MeasuredSize>();
  const sizeAt = async (percent: number) => {
    const size = known.get(percent) ?? await measure(percent);
    if (size) known.set(percent, size);
    return size;
  };
  const search = async (ceiling: number): Promise<ExportSizeFit | null> => {
    const highest = await sizeAt(top);
    if (!highest) return null;
    if (highest.bytes <= ceiling || top <= LOWEST_FITTED_QUALITY) return { percent: top, size: highest, fits: highest.bytes <= ceiling };
    const lowest = await sizeAt(LOWEST_FITTED_QUALITY);
    if (!lowest) return null;
    let best = { percent: LOWEST_FITTED_QUALITY, size: lowest };
    if (lowest.bytes > ceiling) return { ...best, fits: false };
    let over = top;
    while (over - best.percent > 1) {
      const percent = Math.floor((best.percent + over) / 2);
      const size = await sizeAt(percent);
      if (!size) return null;
      if (size.bytes <= ceiling) best = { percent, size };
      else over = percent;
    }
    return { ...best, fits: true };
  };

  let found = await search(maxBytes);
  if (!found?.size.estimated) return found;
  const tried = new Set<number>();
  let best: ExportSizeFit | null = null;
  let last: ExportSizeFit = found;
  while (found && !tried.has(found.percent) && tried.size < MAX_WHOLE_ENCODES) {
    const { percent, size }: ExportSizeFit = found;
    tried.add(percent);
    const bytes = await measureWhole(percent);
    // Too large to try whole: room for what the estimate may be short of; the export still checks the file itself.
    if (bytes === null) return search(maxBytes * 0.92);
    last = { percent, size: { bytes, estimated: false }, fits: bytes <= maxBytes };
    if (last.fits && percent > (best?.percent ?? 0)) best = last;
    // How far the estimate was off here moves the line for the next look, a little more after each miss.
    found = await search(maxBytes * (size.bytes / bytes) * (1 - 0.01 * tried.size));
  }
  return best ?? last;
}
