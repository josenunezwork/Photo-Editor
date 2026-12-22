import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { type CarveImage, resampleBilinear } from '@/lib/bilinearResample';
import { layerDocumentBounds, prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { type Layer, layerSourceSize } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import {
  intersectRects,
  RegionFillConfig,
  RegionFillFn,
  RegionFillResult,
  selectionSourceRect,
  selectionValue,
} from '@/ui/canvas/pixelOps/coverage';

/**
 * Shared selection-fill core for Content-Aware Fill (PatchMatch) and Smooth Fill
 * (Poisson). Pure (no GPU): crops the layer to the selection's bounding box plus
 * a source margin, builds the hole mask (mapping the document selection into
 * layer-local coords exactly like the cut path), runs `fill` at a bounded working
 * resolution (OR-downsampling the mask so no original hole content survives an
 * upscale), and returns a new full-layer pixel buffer with only the hole pixels
 * replaced (alpha preserved).
 */
export function fillSelectionRegion(
  layer: Layer,
  sourcePixels: ReadbackPixels,
  selection: Selection,
  config: RegionFillConfig,
  fill: RegionFillFn
): RegionFillResult {
  if (!selection.bounds) {
    return { skip: { message: 'Make a selection first.', tone: 'info' } };
  }
  const sourceSize = layerSourceSize(layer);
  const layerW = sourceSize.w;
  const layerH = sourceSize.h;

  const displayedBounds = layerDocumentBounds(layer);
  const hit = intersectRects(displayedBounds, selection.bounds);
  if (!hit || hit.w < 1 || hit.h < 1) {
    return { skip: { message: 'The selection does not overlap the active layer.', tone: 'info' } };
  }

  let selectedX0 = layerW;
  let selectedY0 = layerH;
  let selectedX1 = -1;
  let selectedY1 = -1;

  const mapPoint = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const scan = selectionSourceRect(layer, layerW, layerH, selection.bounds, 0.5);
  if (scan) {
    for (let y = scan.y; y < scan.y + scan.h; y += 1) {
      for (let x = scan.x; x < scan.x + scan.w; x += 1) {
        const mapped = mapPoint(x + 0.5, y + 0.5, point);
        if (mapped && selectionValue(selection, point.x, point.y) > 0.5) {
          selectedX0 = Math.min(selectedX0, x);
          selectedY0 = Math.min(selectedY0, y);
          selectedX1 = Math.max(selectedX1, x);
          selectedY1 = Math.max(selectedY1, y);
        }
      }
    }
  }

  if (selectedX1 < selectedX0 || selectedY1 < selectedY0) {
    return { skip: { message: 'No selected pixels on the active layer.', tone: 'info' } };
  }

  const selectedWidth = selectedX1 - selectedX0 + 1;
  const selectedHeight = selectedY1 - selectedY0 + 1;
  const margin = config.margin(selectedWidth, selectedHeight);
  const rx0 = Math.max(0, selectedX0 - margin);
  const ry0 = Math.max(0, selectedY0 - margin);
  const rx1 = Math.min(layerW, selectedX1 + 1 + margin);
  const ry1 = Math.min(layerH, selectedY1 + 1 + margin);
  const regionW = rx1 - rx0;
  const regionH = ry1 - ry0;
  if (regionW < 3 || regionH < 3) {
    return { skip: { message: 'Selection is too small for this fill.', tone: 'info' } };
  }

  const region: CarveImage = { width: regionW, height: regionH, data: new Uint8ClampedArray(regionW * regionH * 4) };
  const holeMask = new Uint8Array(regionW * regionH);
  let holeCount = 0;
  for (let y = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1) {
      const lx = rx0 + x;
      const ly = ry0 + y;
      const si = (ly * layerW + lx) * 4;
      const di = (y * regionW + x) * 4;
      region.data[di] = sourcePixels.data[si];
      region.data[di + 1] = sourcePixels.data[si + 1];
      region.data[di + 2] = sourcePixels.data[si + 2];
      region.data[di + 3] = sourcePixels.data[si + 3];
      if (mapPoint(lx + 0.5, ly + 0.5, point) && selectionValue(selection, point.x, point.y) > 0.5) {
        holeMask[y * regionW + x] = 1;
        holeCount += 1;
      }
    }
  }

  if (holeCount === 0) {
    return { skip: { message: 'No selected pixels on the active layer.', tone: 'info' } };
  }
  if (holeCount >= regionW * regionH) {
    return { skip: { message: 'This fill needs surrounding pixels to sample from.', tone: 'info' } };
  }

  const regionLongEdge = Math.max(regionW, regionH);
  const fillScale = regionLongEdge > config.cap ? config.cap / regionLongEdge : 1;

  let filledRegion: CarveImage;
  if (fillScale < 1) {
    const workW = Math.max(3, Math.round(regionW * fillScale));
    const workH = Math.max(3, Math.round(regionH * fillScale));
    const workImg = resampleBilinear(region, workW, workH);
    const workMask = new Uint8Array(workW * workH);
    let workHole = 0;
    for (let y = 0; y < regionH; y += 1) {
      const wy = Math.min(workH - 1, Math.floor(y * fillScale));
      for (let x = 0; x < regionW; x += 1) {
        if (holeMask[y * regionW + x]) {
          const wi = wy * workW + Math.min(workW - 1, Math.floor(x * fillScale));
          if (!workMask[wi]) workHole += 1;
          workMask[wi] = 1;
        }
      }
    }
    if (workHole >= workW * workH) {
      // OR-downsampling grew the hole until no boundary survived (only reachable
      // for a near-full selection on a very large canvas). Fall back to a full-res
      // fill, which the full-res hole<region guard guarantees has a boundary.
      filledRegion = fill(region, holeMask);
    } else {
      filledRegion = resampleBilinear(fill(workImg, workMask), regionW, regionH);
    }
  } else {
    filledRegion = fill(region, holeMask);
  }

  const output = new Uint8Array(sourcePixels.data);
  for (let y = 0; y < regionH; y += 1) {
    for (let x = 0; x < regionW; x += 1) {
      if (!holeMask[y * regionW + x]) continue;
      const di = ((ry0 + y) * layerW + (rx0 + x)) * 4;
      const si = (y * regionW + x) * 4;
      output[di] = filledRegion.data[si];
      output[di + 1] = filledRegion.data[si + 1];
      output[di + 2] = filledRegion.data[si + 2];
    }
  }
  return {
    output,
    rect: { x: selectedX0, y: selectedY0, w: selectedWidth, h: selectedHeight },
  };
}
