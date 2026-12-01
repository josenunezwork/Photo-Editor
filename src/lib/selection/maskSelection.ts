import type { LayerSelectionPixels } from '@/engine/CompositorReadback';
import { srgbToLinearChannel } from '@/lib/color/color';
import { sourceSelectionToDocumentOwned, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { clamp01, combineSelectionsOwned, createSelectionFromNormalizedMask, type Selection, type SelectionCombineMode } from '@/model/Selection';
import { ensureSelectionBlockSummary, type SelectionBlockSummary } from '@/model/selectionBlockSummary';

export type SelectionSourceChannel = 'mask' | 'luminosity' | 'alpha';

export interface MaskSelectionRequest {
  pixels: LayerSelectionPixels;
  channel?: SelectionSourceChannel;
  geometry: RasterLayerGeometry;
  width: number;
  height: number;
  current: Selection | null;
  mode?: SelectionCombineMode;
}

export type PreparedMaskSelection = {
  selection: Selection | null;
  summary?: SelectionBlockSummary;
} | 'empty';

const linearSrgbByte = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinearChannel(byte / 255));

function sourceCoverage(pixels: LayerSelectionPixels, channel: SelectionSourceChannel): Float32Array {
  const coverage = new Float32Array(pixels.width * pixels.height);
  const { data } = pixels;
  if (channel === 'luminosity') {
    for (let index = 0; index < coverage.length; index += 1) {
      const offset = index * 4;
      const red = linearSrgbByte[data[offset] ?? 0]!;
      const green = linearSrgbByte[data[offset + 1] ?? 0]!;
      const blue = linearSrgbByte[data[offset + 2] ?? 0]!;
      coverage[index] = (red * 0.2126 + green * 0.7152 + blue * 0.0722) * ((data[offset + 3] ?? 0) / 255);
    }
  } else if (channel === 'alpha' && pixels.packedAlpha) {
    const alpha = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let index = 0; index < coverage.length; index += 1) {
      coverage[index] = clamp01(alpha.getFloat32(index * 4, true));
    }
  } else {
    const offset = channel === 'alpha' ? 3 : 0;
    for (let index = 0; index < coverage.length; index += 1) {
      coverage[index] = (data[index * 4 + offset] ?? 0) / 255;
    }
  }
  return coverage;
}

export function buildMaskSelection(request: MaskSelectionRequest): PreparedMaskSelection {
  const { pixels, channel = 'mask', geometry, width, height, current, mode } = request;
  const source = createSelectionFromNormalizedMask(pixels.width, pixels.height, sourceCoverage(pixels, channel));
  const mapped = sourceSelectionToDocumentOwned(source, geometry, { width, height });
  // Mask combine modes explicitly accept an empty mask. Direct selection commands preserve the existing selection.
  if (!mapped.bounds && (channel !== 'mask' || mode === undefined)) return 'empty';

  const selection = combineSelectionsOwned(current, mapped, mode ?? 'replace', width, height);
  return { selection, summary: selection ? ensureSelectionBlockSummary(selection) : undefined };
}
