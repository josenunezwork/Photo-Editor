import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { PartAtlas, PartRef, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import { JPEG_MARK_DCT_BLOCK_PX, markInkOverlapsProduct, type EncodedMarkReference } from '@/lib/marketplace/qualification';
import type { Rect, Size } from '@/lib/marketplace/types';
import { markPlacement, type MarkResult } from '../studioAssets/pixels/mark';
import { AssetHold, markOptions, raster, VISIBILITY_RULE, type MarkOptions } from '../studioAssets/pixels/contract';
import { encodeOutput, JPEG_SUBSAMPLING, redecode, type ExportedImage } from '../marketplaceBatch/exportImage';
import { JPEG_WASM_ENCODER_NAME, loadJpegWasmEncoder } from '../marketplaceBatch/jpegWasmEncoder';
import { relativeMarkVariant, type MarkProductAt, type PresentationFrameContinuation } from './presentationFrameProgram';

export interface PresentationMarkResult extends MarkResult {
  readonly unmarked: Uint8Array;
  readonly ink: Raster;
  readonly nativeSupport: { readonly bounds: PixelRect; readonly pixels: number };
}

export interface ApprovedPresentationMark {
  readonly sha256: string;
  readonly raster: Raster;
}

export interface CheckedMarkClearance {
  readonly assetSha256: string;
  readonly placement: Rect;
  readonly ink: Raster;
  readonly productAt: MarkProductAt;
}

function renderMarkInk(mark: Raster, placement: Rect): Raster {
  return mark.width === placement.width && mark.height === placement.height ? mark
    : resampleRgbaCatmullRom(mark, placement.width, placement.height);
}

export function checkPresentationMarkInkClearance(
  mark: ApprovedPresentationMark, placement: Rect, output: Size, productAt: MarkProductAt, pad = 0,
): CheckedMarkClearance | null {
  const ink = renderMarkInk(mark.raster, placement);
  return markInkOverlapsProduct(ink, placement, output, productAt, pad) ? null
    : { assetSha256: mark.sha256, placement, ink, productAt };
}

export async function renderFramedPresentationMark(
  image: Raster,
  mark: ApprovedPresentationMark,
  options: MarkOptions,
  continuation: PresentationFrameContinuation,
  output: { name: string; width: number; height: number },
  sourceSha256: string | null | undefined,
  protectedAlpha?: Float32Array,
  checkedClearance?: CheckedMarkClearance,
): Promise<PresentationMarkResult> {
  const frame = continuation.program.reframe;
  if (continuation.program.sourceSha256 !== sourceSha256 || frame?.kind !== 'frame'
    || output.width !== image.width || output.height !== image.height
    || frame.width !== image.width || frame.height !== image.height) {
    throw new Error('Presentation mark does not match its planned binding.');
  }
  return renderPresentationMark(image, mark.raster, options, mark.sha256, continuation, output.name, protectedAlpha, checkedClearance);
}

export async function renderPresentationMark(
  image: Raster,
  mark: Raster,
  options: MarkOptions,
  assetSha256: string,
  continuation: PresentationFrameContinuation,
  outputName: string,
  protectedAlpha?: Float32Array,
  checkedClearance?: CheckedMarkClearance,
): Promise<PresentationMarkResult> {
  markOptions(options);
  const binding = continuation.mark;
  const layer = continuation.program.post[0];
  const output = binding?.outputs.find(size => size.name === outputName);
  const relative = relativeMarkVariant(binding, outputName);
  if (!binding || binding.sha256 !== assetSha256 || binding.options.anchor !== options.anchor
    || (binding.relative ? relative?.insetPx !== options.inset
      || binding.artwork.width !== mark.width || binding.artwork.height !== mark.height : binding.options.inset !== options.inset)
    || binding.options.opacity !== options.opacity
    || !output || output.width !== image.width || output.height !== image.height
    || continuation.program.post.length !== 1 || layer?.kind !== 'patch' || !('asset' in layer.source)
    || layer.source.asset !== `mark:${assetSha256}` || layer.source.fit !== 'native' || layer.source.opacity !== options.opacity) {
    throw new Error('Presentation mark does not match its planned binding.');
  }
  raster(image);
  raster(mark);
  if (protectedAlpha && protectedAlpha.length !== image.width * image.height) {
    throw new Error('Presentation mark protection does not match the frame.');
  }
  for (let i = 3; i < image.data.length; i += 4) {
    if (image.data[i] !== 255) throw new AssetHold('nonopaque-photo');
  }
  const relativePlacement = relative?.placement;
  if (relative && !relativePlacement) throw new AssetHold('placement-out-of-bounds');
  const placement = relativePlacement ?? markPlacement(image, mark, options);
  if (checkedClearance) {
    const checked = checkedClearance.placement;
    if (checkedClearance.assetSha256 !== assetSha256 || checked.x !== placement.x || checked.y !== placement.y
      || checked.width !== placement.width || checked.height !== placement.height) {
      throw new Error('Presentation mark clearance does not match its planned binding.');
    }
  }
  const ink = checkedClearance?.ink ?? renderMarkInk(mark, placement);
  const productAt: MarkProductAt | undefined = protectedAlpha
    ? (x, y) => protectedAlpha[y * image.width + x]! > 0 : checkedClearance?.productAt;
  if (productAt && markInkOverlapsProduct(ink, placement, image, productAt, 0)) {
    throw new Error('Presentation mark changes protected product pixels.');
  }
  let coveredPixels = 0;
  for (let i = 3; i < ink.data.length; i += 4) if (ink.data[i] !== 0) coveredPixels++;
  if (coveredPixels === 0) throw new AssetHold('empty-mark');
  const size = { width: image.width, height: image.height };
  const mask = new Uint8Array(size.width * size.height);
  for (let y = placement.y; y < placement.y + placement.height; y++) {
    mask.fill(255, y * size.width + placement.x, y * size.width + placement.x + placement.width);
  }
  const atlas: PartAtlas = {
    workingSize: size,
    nativeSize: size,
    listParts: () => ['brand-mark-slot'],
    listPicks: () => [],
    isReliable: () => true,
    getMask(ref: PartRef, _grid, roi?: PixelRect) {
      if (!('part' in ref) || ref.part !== 'brand-mark-slot') return null;
      if (!roi) return mask;
      const crop = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const start = (roi.y + y) * size.width + roi.x;
        crop.set(mask.subarray(start, start + roi.width), y * roi.width);
      }
      return crop;
    },
  };
  const result = await executeLayerProgram({
    program: { ...continuation.program, pre: continuation.program.post, reframe: null, post: [] },
    atlas,
    cache: createLayerRenderCache(),
    target: 'native-keep',
    workingSource: image,
    resolveMatte,
    runSource: (source, crop, alpha, ring) => runSourceWithContext(source, crop, alpha, ring, {
      resolveAsset: id => id === `mark:${assetSha256}` ? ink : null,
    }),
  });
  const marked = result.raster.data;
  let changedPixels = 0;
  let visibleChangedPixels = 0;
  let left = image.width, top = image.height, right = 0, bottom = 0;
  // The supplied artwork owns the write boundary. A delta alone could certify a stray write.
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const pixel = y * image.width + x, offset = pixel * 4;
      if (marked[offset + 3] !== image.data[offset + 3]) throw new Error('Presentation mark changes output alpha.');
      const delta = Math.max(
        Math.abs(marked[offset]! - image.data[offset]!),
        Math.abs(marked[offset + 1]! - image.data[offset + 1]!),
        Math.abs(marked[offset + 2]! - image.data[offset + 2]!),
      );
      if (delta === 0) continue;
      const mx = x - placement.x, my = y - placement.y;
      if (mx < 0 || mx >= ink.width || my < 0 || my >= ink.height || !ink.data[(my * ink.width + mx) * 4 + 3]) {
        throw new Error('Presentation mark writes outside the supplied artwork.');
      }
      if (productAt?.(x, y)) {
        throw new Error('Presentation mark changes protected product pixels.');
      }
      changedPixels++;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
      if (delta >= VISIBILITY_RULE.channelDelta) visibleChangedPixels++;
    }
  }
  if (changedPixels === 0) throw new AssetHold('no-realized-change');
  if (visibleChangedPixels < Math.max(1, Math.ceil(coveredPixels * VISIBILITY_RULE.coverageFraction))) {
    throw new AssetHold('insufficient-visible-change');
  }
  return {
    image: result.raster, placement, visibleChangedPixels, unmarked: image.data, ink,
    nativeSupport: { bounds: { x: left, y: top, width: right - left, height: bottom - top }, pixels: changedPixels },
  };
}

export function presentationMarkReference(
  mark: PresentationMarkResult, output: Pick<ExportedImage, 'format' | 'encoder'>,
): EncodedMarkReference | null {
  const { image, unmarked, nativeSupport } = mark;
  if (output.format === 'png') return {
    region: { x: 0, y: 0, width: image.width, height: image.height },
    unmarked, marked: image.data, nativeChangedPixels: nativeSupport.pixels,
  };

  // The final encode (jpeg-js or the wasm jpeg-encoder, both baseline) is 4:4:4. Align both controls to its 8×8
  // blocks and include one adjacent block so the same-settings reference also checks the immediate perimeter. The
  // reference is encoded by the encoder the output names, so a fallback output is never compared with wasm controls.
  const { name, quality, subsampling } = output.encoder;
  if ((name !== 'jpeg-js' && name !== JPEG_WASM_ENCODER_NAME) || subsampling !== JPEG_SUBSAMPLING || quality === undefined
    || !Number.isInteger(quality) || quality < 1 || quality > 100) return null;
  const wasm = name === JPEG_WASM_ENCODER_NAME ? loadJpegWasmEncoder() : null;
  if (name === JPEG_WASM_ENCODER_NAME && !wasm) return null;
  const bounds = nativeSupport.bounds;
  const block = JPEG_MARK_DCT_BLOCK_PX;
  const x = Math.max(0, Math.floor(bounds.x / block) * block - block);
  const y = Math.max(0, Math.floor(bounds.y / block) * block - block);
  const width = Math.min(image.width, Math.ceil((bounds.x + bounds.width) / block) * block + block) - x;
  const height = Math.min(image.height, Math.ceil((bounds.y + bounds.height) / block) * block + block) - y;
  const encodeRegion = (data: Uint8Array) => {
    const pixels = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row++) {
      const start = ((y + row) * image.width + x) * 4;
      pixels.set(data.subarray(start, start + width * 4), row * width * 4);
    }
    return redecode(encodeOutput(pixels, width, height, 'jpeg', quality, wasm)).rgba;
  };
  return {
    region: { x, y, width, height }, nativeChangedPixels: nativeSupport.pixels,
    unmarked: encodeRegion(unmarked), marked: encodeRegion(image.data),
    nativeInk: { placement: mark.placement, raster: mark.ink },
  };
}
