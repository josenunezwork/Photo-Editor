import { IDENTITY_HOMOGRAPHY, maxCornerDisplacement, warpRgbaHomography } from '@/lib/align/photoAlign';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { MATCH_COLOR_LUT_ID, matchColorLutTitle } from '@/lib/effect/effectName';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { linearRgbOfLab, oklabOf } from '@/lib/color/oklab';
import { invertHomography, type Homography } from '@/lib/homography';
import type { LineUpDocumentPlan } from '@/lib/layer/lineUpDocumentPlan';
import { createMatchColorCube } from '@/lib/matchColor';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { countNoun } from '@/lib/shell/copyFormat';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import type { AlignedLayerOutcome } from '@/ui/canvas/pixelOps/multiLayerMergeWorkerProtocol';

/** What Line Up Photos does to the photos, for its window and for the command that carries its values. */

export interface CapturedLayer { readonly id: string; readonly name: string; readonly locked: boolean; readonly small: RgbaImage }
export interface SessionData { readonly source: Document; readonly layers: readonly CapturedLayer[] }

export function downsampleRgba(src: RgbaImage, maxEdge: number): RgbaImage {
  const long = Math.max(src.width, src.height);
  if (long <= maxEdge) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  const s = maxEdge / long, outW = Math.max(8, Math.round(src.width * s)), outH = Math.max(8, Math.round(src.height * s));
  const out = new Uint8ClampedArray(outW * outH * 4), sx = src.width / outW, sy = src.height / outH;
  for (let y = 0; y < outH; y += 1) {
    const sRow = Math.min(src.height - 1, Math.floor((y + 0.5) * sy)) * src.width;
    for (let x = 0; x < outW; x += 1) {
      const sp = (sRow + Math.min(src.width - 1, Math.floor((x + 0.5) * sx))) * 4, dp = (y * outW + x) * 4;
      out[dp] = src.data[sp]!; out[dp + 1] = src.data[sp + 1]!; out[dp + 2] = src.data[sp + 2]!; out[dp + 3] = src.data[sp + 3]!;
    }
  }
  return { width: outW, height: outH, data: out };
}

export async function toBitmap(img: RgbaImage): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function' || typeof ImageData !== 'function') return null;
  try {
    const s = downsampleRgba(img, 2048);
    return await createImageBitmap(new ImageData(new Uint8ClampedArray(s.data), s.width, s.height));
  } catch { return null; }
}

export async function readLayerPixels(doc: Document, layer: Layer, revOffset: number, signal: AbortSignal): Promise<RgbaImage | null> {
  const comp = shopReadyPort()?.renderer() ?? null;
  if (!comp || comp.isContextLost() || signal.aborted) return null;
  const iso: Document = { ...doc, layers: [{ ...layer, parentId: null, clipToBelow: false }], activeLayerId: layer.id, selection: null, revision: doc.revision + revOffset };
  const read = doc.width * doc.height >= 4_000_000 && typeof comp.readCompositePixelsSrgbAsync === 'function'
    ? await readPixelOnlyDocumentOutput('flatten', iso, (t) => comp.readCompositePixelsSrgbAsync(t, signal))
    : readPixelOnlyDocumentOutput('flatten', iso, (t) => comp.readCompositePixelsSrgb(t));
  if (!read || signal.aborted) return null;
  return { width: read.width, height: read.height, data: new Uint8ClampedArray(read.data.buffer, read.data.byteOffset, read.data.length) };
}

/** So near to the usual difference (in Oklab) both photos show the same thing in another light. */
const SAME_THING = 0.05;
/** At least this share of the overlap is compared as it is, so photos in very different light are still matched. */
const LEAST_SHARE = 0.4;

/**
 * Where the photos differ in more than the light (one mug in red and in blue, a wall painted since), the still photo gets
 * the moved one's own color in the usual light. Compared as they are, the match would pull the blue mug toward the red
 * one; left out, the pale ground alone would set the contrast and turn a black mug gray.
 */
function keepOtherColors(still: Uint8ClampedArray, moved: Uint8ClampedArray): void {
  const at: number[] = [], own: (readonly number[])[] = [], steps: number[][] = [[], [], []];
  const labAt = (data: Uint8ClampedArray, i: number) => oklabOf(srgbToLinearChannel(data[i]! / 255), srgbToLinearChannel(data[i + 1]! / 255), srgbToLinearChannel(data[i + 2]! / 255));
  for (let i = 0; i < still.length; i += 4) {
    if (still[i + 3] === 0) continue;
    const a = labAt(still, i), b = labAt(moved, i);
    at.push(i); own.push(b);
    for (let c = 0; c < 3; c += 1) steps[c]!.push(a[c]! - b[c]!);
  }
  const usual = steps.map((all) => Float64Array.from(all).sort()[all.length >> 1] ?? 0);
  const off = Float64Array.from(at, (_, n) => Math.hypot(...usual.map((u, c) => steps[c]![n]! - u)));
  const limit = Math.max(SAME_THING, Float64Array.from(off).sort()[Math.floor(off.length * LEAST_SHARE)] ?? 0);
  at.forEach((i, n) => {
    if (off[n]! <= limit) return;
    const [l, a, b] = own[n]!;
    linearRgbOfLab(l! + usual[0]!, a! + usual[1]!, b! + usual[2]!).forEach((v, c) => { still[i + c] = linearToSrgbChannel(Math.min(1, Math.max(0, v))) * 255; });
  });
}

async function buildOverlapLut(baseSmall: RgbaImage, movSmall: RgbaImage, backFullH: Homography, docW: number, docH: number, baseName: string): Promise<LutAsset | null> {
  const refS = downsampleRgba(baseSmall, 320), movS = downsampleRgba(movSmall, 320);
  const sx = docW / refS.width, sy = docH / refS.height, ix = refS.width / docW, iy = refS.height / docH;
  const smallH: Homography = [backFullH[0] * ix * sx, backFullH[1] * ix * sy, backFullH[2] * ix, backFullH[3] * iy * sx, backFullH[4] * iy * sy, backFullH[5] * iy, backFullH[6] * sx, backFullH[7] * sy, backFullH[8]];
  const warped = warpRgbaHomography(movS, refS.width, refS.height, smallH);
  const rD = new Uint8ClampedArray(refS.data), mD = new Uint8ClampedArray(warped.data);
  let shared = 0;
  for (let i = 3; i < rD.length; i += 4) { if (rD[i]! > 128 && mD[i]! > 128) shared += 1; else { rD[i] = 0; mD[i] = 0; } }
  keepOtherColors(rD, mD);
  return shared >= 64 ? await createLutAsset(createId(MATCH_COLOR_LUT_ID), createMatchColorCube({ width: refS.width, height: refS.height, data: mD }, { width: refS.width, height: refS.height, data: rD }, matchColorLutTitle(baseName))) : null;
}

/** Which photos move and how, which stand right already, and which have too little in common. */
export function sortAlignments(layers: readonly CapturedLayer[], stillId: string, outcomes: readonly AlignedLayerOutcome[], width: number, height: number) {
  const homographies = new Map<string, Homography>(), identityIds = new Set<string>(), failed: string[] = [];
  for (const o of outcomes) {
    const l = layers[o.layerIndex];
    if (!l || l.id === stillId || l.locked) continue;
    if (o.aligned) {
      const isId = o.isIdentity || maxCornerDisplacement(o.forwardH, width, height) < 0.35;
      homographies.set(l.id, isId ? IDENTITY_HOMOGRAPHY : o.forwardH);
      if (isId) identityIds.add(l.id);
    } else failed.push(l.id);
  }
  return { failed, homographies, identityIds };
}

/** Light and color of each moving photo, matched to the one that stays, where the two overlap. */
export async function matchColorLutsFor({ layers, source }: SessionData, stillId: string, homographies: ReadonlyMap<string, Homography>): Promise<Map<string, LutAsset>> {
  const still = layers.find((l) => l.id === stillId), out = new Map<string, LutAsset>();
  if (!still) return out;
  for (const [id, fwd] of homographies) {
    const mov = id !== stillId ? layers.find((l) => l.id === id) : undefined;
    const back = mov && !mov.locked ? invertHomography(fwd) : null;
    if (!mov || !back) continue;
    try { const a = await buildOverlapLut(still.small, mov.small, back, source.width, source.height, still.name); if (a) out.set(id, a); } catch { /* skip */ }
  }
  return out;
}

/** One Undo step. Null when nothing was committed. */
export async function commitLineUp(session: SessionData, plan: LineUpDocumentPlan, fitToWindow: (() => void) | undefined): Promise<DocumentCommitWitness | null> {
  const live = useEditorStore.getState();
  if (plan.hasMaskCropResources && plan.croppedInCommit && plan.sharedCrop && live.resourceBridge?.executeManualDocumentGeometry) {
    const ids = new Set(session.layers.map((l) => l.id));
    const aligned = new Map(plan.commitDocument.layers.map((l) => [l.id, l]));
    const res = await live.resourceBridge.executeManualDocumentGeometry(
      { kind: 'crop', ...plan.sharedCrop },
      (rawAfter) => ({ ...rawAfter, layers: rawAfter.layers.map((l) => (ids.has(l.id) ? (aligned.get(l.id) ?? l) : l)) }),
      'Line Up Photos',
    );
    return (res as DocumentCommitWitness | undefined) ?? null;
  }
  const publish = () => live.commitDocumentChange('Line Up Photos', session.source, plan.commitDocument);
  const witness = plan.move ? publishPointMove(plan.move, publish) : publish();
  if (witness && plan.croppedInCommit) fitToWindow?.();
  return witness;
}

export function lineUpSummary(plan: LineUpDocumentPlan, matched: boolean): string {
  const parts = [plan.croppedInCommit ? 'cropped to shared area' : '', matched ? 'matched light and color' : ''].filter(Boolean);
  return `Lined up ${countNoun(plan.movedLayerCount, 'photo')}${parts.length ? ` and ${parts.join(', ')}` : ''}.`;
}
