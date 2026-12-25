import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import type { Document } from '@/model/Document';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

import { closerLooks, cutMask, cutPart, refineSkin, shrink, type SkinPhoto } from './skinArea';

/** Skin without a face shows a face's width in about this much of the root of its area. */
const FACELESS = 0.6;

let runtime: Promise<LocalSegmentationRuntime> | null = null;
const people = () => runtime ??= import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')
  .then((module) => new module.LocalSegmentationRuntime()).catch((error: unknown) => { runtime = null; throw error; });

interface RoughSkin { readonly mask: Uint8Array | null; /** In this picture's pixels; null without a face. */ readonly face: number | null }

/** The side the people model works at. */
const MODEL_SIDE = 256;

async function roughSkin(photo: SkinPhoto, document: Document): Promise<RoughSkin> {
  const model = await people();
  const step = Math.max(1, Math.floor(Math.max(photo.width, photo.height) / MODEL_SIDE));
  const little = shrink(photo, step);
  const { data: rgba, height, width } = little;
  const binding = { source: little, document, documentId: document.id, revision: document.revision, generation: 0, sourceDigest: await sha256Bytes(rgba), width, height };
  const [skin] = await model.segmentSelectionSet({ binding, rgba, kinds: ['skin'] });
  const { face } = await model.segmentSubjectAndFace({ binding, rgba });
  let cells = 0;
  for (const value of face?.grid ?? []) if (value > 0.5) cells += 1;
  const found = skin && readLocalSegmentationSelectionCandidateAlpha8(skin.candidate);
  let mask: Uint8Array | null = null;
  if (found) {
    mask = new Uint8Array(photo.width * photo.height);
    for (let y = 0, i = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1, i += 1) mask[i] = found[Math.floor(y / step) * width + Math.floor(x / step)]!;
  }
  return {
    mask,
    // A face is about as wide as the root of its area.
    face: face && cells ? Math.sqrt(cells) * photo.width / face.preprocess.resizedWidth : null,
  };
}

/** People too small for a look at the whole photo show in one of four looks that overlap. */
async function smallPeople(photo: SkinPhoto, document: Document): Promise<Uint8Array | null> {
  const width = Math.ceil(photo.width * 0.6), height = Math.ceil(photo.height * 0.6);
  let all: Uint8Array | null = null;
  for (const y of [0, photo.height - height]) for (const x of [0, photo.width - width]) {
    const { mask } = await roughSkin(cutPart(photo, { x, y, width, height }), document);
    if (!mask) continue;
    all ??= new Uint8Array(photo.width * photo.height);
    for (let v = 0; v < height; v += 1) for (let u = 0; u < width; u += 1) if (mask[v * width + u]) all[(y + v) * photo.width + x + u] = 255;
  }
  return all;
}

/** Coverage of the skin over the whole picture, and how wide the largest face is. */
export async function findSkin(photo: SkinPhoto, document: Document): Promise<{ coverage: Float32Array; face: number } | null> {
  const whole = await roughSkin(photo, document);
  const mask = whole.mask ?? await smallPeople(photo, document);
  if (!mask) return null;
  const faceOf = ({ face, mask }: RoughSkin) => face ?? Math.sqrt(mask ? mask.reduce((sum, value) => sum + (value ? 1 : 0), 0) : 0) * FACELESS;
  const parts = closerLooks(mask, photo.width, photo.height);
  if (parts.length === 0) {
    const face = faceOf({ ...whole, mask });
    const coverage = refineSkin(photo, mask, face);
    return coverage && { coverage, face };
  }
  const coverage = new Float32Array(photo.width * photo.height);
  let widest = 0;
  for (const part of parts) {
    const near = cutPart(photo, part);
    const closer = await roughSkin(near, document);
    // Where the closer look sees nothing, what the first one saw stands.
    const rough = { ...closer, mask: closer.mask ?? cutMask(mask, photo.width, part) };
    const face = faceOf(rough);
    const skin = refineSkin(near, rough.mask, face);
    if (!skin) continue;
    widest = Math.max(widest, face);
    for (let y = 0; y < part.height; y += 1) coverage.set(skin.subarray(y * part.width, (y + 1) * part.width), (part.y + y) * photo.width + part.x);
  }
  return widest ? { coverage, face: widest } : null;
}
