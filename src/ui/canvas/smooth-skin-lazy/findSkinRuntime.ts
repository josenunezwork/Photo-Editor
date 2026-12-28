import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Document } from '@/model/Document';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

import { findBlotches } from './findBlotches';
import { closerLooks, cutPart, enlarge, refineSkin, shrink, type PhotoPart, type SkinPhoto } from './skinArea';

/** Skin without a face shows a face's width in about this much of the root of its area. */
const FACELESS = 0.6;
/** Seen from close by, this share of what looks like skin must look very much like it: clay, wood and a pancake only just do. */
const SURE = 0.85, SURE_SHARE = 0.4;
/** The side the people model works at. */
const MODEL_SIDE = 256;

interface RoughSkin {
  readonly mask: Uint8Array | null;
  /** In this picture's pixels; null without a face. */
  readonly face: number | null;
  readonly faceBoxes: readonly PhotoPart[];
  readonly sure: boolean;
}
export type SkinDocumentRef = Pick<Document, 'id' | 'revision'>;
export interface SkinAreaSize { readonly width: number; readonly height: number }
export interface FoundSkin {
  readonly coverage: Float32Array;
  readonly face: number;
  readonly width?: number;
  readonly height?: number;
  readonly blotches?: readonly number[];
}

const covered = (mask: Uint8Array | null): number => mask ? mask.reduce((sum, value) => sum + (value ? 1 : 0), 0) : 0;

async function roughSkin(
  photo: SkinPhoto,
  document: SkinDocumentRef,
  getRuntime: () => Promise<LocalSegmentationRuntime>,
  signal?: AbortSignal,
): Promise<RoughSkin> {
  signal?.throwIfAborted();
  const model = await getRuntime();
  signal?.throwIfAborted();
  const step = Math.max(1, Math.floor(Math.max(photo.width, photo.height) / MODEL_SIDE));
  const little = shrink(photo, step);
  const { data: rgba, height, width } = little;
  const binding = { source: little, document, documentId: document.id, revision: document.revision, generation: 0, sourceDigest: await sha256Bytes(rgba), width, height };
  signal?.throwIfAborted();
  const look = async (threshold?: number) => {
    const [skin] = await model.segmentSelectionSet({ binding, rgba, kinds: ['skin'], ...(threshold === undefined ? {} : { threshold }), ...(signal ? { signal } : {}) });
    return skin ? readLocalSegmentationSelectionCandidateAlpha8(skin.candidate) : null;
  };
  const { face } = await model.segmentSubjectAndFace({ binding, rgba, ...(signal ? { signal } : {}) });
  let cells = 0;
  const faceBoxes: PhotoPart[] = [];
  if (face) {
    const side = Math.round(Math.sqrt(face.grid.length));
    const faceMask = new Uint8Array(face.grid.length);
    for (let i = 0; i < face.grid.length; i += 1) if (face.grid[i]! > 0.5) { faceMask[i] = 1; cells += 1; }
    if (cells >= 16 && side * side === face.grid.length) {
      const { padLeft, padTop, resizedHeight, resizedWidth } = face.preprocess;
      const { components } = labelComponents(faceMask, side, side, 8);
      for (const comp of [...components].sort((a, b) => b.pixels - a.pixels).slice(0, 6)) {
        if (comp.pixels < 16) continue;
        const x0 = Math.max(0, Math.floor(((comp.box.x - padLeft) / resizedWidth) * photo.width));
        const y0 = Math.max(0, Math.floor(((comp.box.y - padTop) / resizedHeight) * photo.height));
        const x1 = Math.min(photo.width, Math.ceil(((comp.box.x + comp.box.width - padLeft) / resizedWidth) * photo.width));
        const y1 = Math.min(photo.height, Math.ceil(((comp.box.y + comp.box.height - padTop) / resizedHeight) * photo.height));
        if (x1 - x0 >= 16 && y1 - y0 >= 16) faceBoxes.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
      }
    }
  }
  const found = await look();
  let mask: Uint8Array | null = null;
  if (found) {
    mask = new Uint8Array(photo.width * photo.height);
    for (let y = 0, i = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1, i += 1) mask[i] = found[Math.floor(y / step) * width + Math.floor(x / step)]!;
  }
  return {
    mask,
    sure: found !== null && covered(await look(SURE)) >= covered(found) * SURE_SHARE,
    // A face is about as wide as the root of its area.
    face: face && cells ? Math.sqrt(cells) * photo.width / face.preprocess.resizedWidth : null,
    faceBoxes,
  };
}

/** People too small for a look at the whole photo show in one of four looks that overlap. */
async function smallPeople(
  photo: SkinPhoto,
  document: SkinDocumentRef,
  getRuntime: () => Promise<LocalSegmentationRuntime>,
  signal?: AbortSignal,
): Promise<Uint8Array | null> {
  const width = Math.ceil(photo.width * 0.6), height = Math.ceil(photo.height * 0.6);
  let all: Uint8Array | null = null;
  for (const y of [0, photo.height - height]) for (const x of [0, photo.width - width]) {
    signal?.throwIfAborted();
    const { mask } = await roughSkin(cutPart(photo, { x, y, width, height }), document, getRuntime, signal);
    if (!mask) continue;
    all ??= new Uint8Array(photo.width * photo.height);
    for (let v = 0; v < height; v += 1) for (let u = 0; u < width; u += 1) if (mask[v * width + u]) all[(y + v) * photo.width + x + u] = 255;
  }
  return all;
}

function sized(
  photo: SkinPhoto,
  coverage: Float32Array,
  face: number,
  areaSize?: SkinAreaSize,
  faceBoxes?: readonly PhotoPart[],
  signal?: AbortSignal,
): FoundSkin {
  // Smooth Skin passes `areaSize` and needs localized blotches computed off the main thread before enlarging the matte.
  const blotches = areaSize
    ? findBlotches(photo, { width: photo.width, height: photo.height, coverage, face, ...(faceBoxes?.length ? { faceBoxes } : {}) }, signal)
    : undefined;
  const width = areaSize?.width ?? photo.width;
  const height = areaSize?.height ?? photo.height;
  const scaled = width === photo.width && height === photo.height ? coverage : enlarge(coverage, photo.width, photo.height, width, height);
  return { coverage: scaled, face, width, height, ...(blotches?.length ? { blotches } : {}) };
}

/** Runs skin detection, refinement and optional area enlargement inside a supplied LiteRT runtime (worker-safe). */
export async function findSkinInRuntime(
  photo: SkinPhoto,
  document: SkinDocumentRef,
  getRuntime: () => Promise<LocalSegmentationRuntime>,
  signal?: AbortSignal,
  areaSize?: SkinAreaSize,
): Promise<FoundSkin | null> {
  const whole = await roughSkin(photo, document, getRuntime, signal);
  const mask = whole.mask ?? await smallPeople(photo, document, getRuntime, signal);
  if (!mask) return null;
  signal?.throwIfAborted();
  const faceOf = ({ face, mask }: RoughSkin) => face ?? Math.sqrt(covered(mask)) * FACELESS;
  const parts = closerLooks(mask, photo.width, photo.height);
  if (parts.length === 0) {
    if (whole.mask && !whole.sure) return null;
    const face = faceOf({ ...whole, mask });
    const coverage = refineSkin(photo, mask, face);
    return coverage && sized(photo, coverage, face, areaSize, whole.faceBoxes, signal);
  }
  const coverage = new Float32Array(photo.width * photo.height);
  const faceBoxes: PhotoPart[] = [];
  let widest = 0;
  for (const part of parts) {
    signal?.throwIfAborted();
    const near = cutPart(photo, part);
    const closer = await roughSkin(near, document, getRuntime, signal);
    // Real skin shows better from close by; where it does not, the first look was mistaken.
    if (!closer.mask || !closer.sure) continue;
    const face = faceOf(closer);
    const skin = refineSkin(near, closer.mask, face);
    if (!skin) continue;
    widest = Math.max(widest, face);
    for (const box of closer.faceBoxes) faceBoxes.push({ x: part.x + box.x, y: part.y + box.y, width: box.width, height: box.height });
    for (let y = 0; y < part.height; y += 1) coverage.set(skin.subarray(y * part.width, (y + 1) * part.width), (part.y + y) * photo.width + part.x);
  }
  return widest ? sized(photo, coverage, widest, areaSize, faceBoxes.length ? faceBoxes : whole.faceBoxes, signal) : null;
}
