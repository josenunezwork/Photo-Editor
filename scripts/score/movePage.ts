/**
 * The in-page half of `move.ts`: builds Scene A and Truth B, opens Scene A in the running app, moves and scales the
 * `Moved Thing` layer to Place B through the app's own placement actions, reads the WebGL2 composite at full resolution
 * over the union box, computes `MoveFaults`, and creates side-by-side inspection pictures when requested.
 */
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { openMoveThing } from '@/lib/shell/moveThingState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';

import type { MoveCase } from './moveCases';
import { furthestOff, measureMove, type MoveFaults } from './moveMeasure';
import { buildMoveScene, type BuiltMoveScene } from './moveScene';

interface ActiveCase {
  readonly one: MoveCase;
  readonly scene: BuiltMoveScene;
  /** The photo as the app shows it before anything is lifted. */
  readonly before: Uint8ClampedArray;
  result?: Uint8ClampedArray;
}

let active: ActiveCase | null = null;

export interface OpenedMoveCase {
  readonly width: number;
  readonly height: number;
  readonly clickA: readonly [number, number];
}

export async function openCase({ folder, one }: { folder: string; one: MoveCase }): Promise<OpenedMoveCase> {
  const scene = await buildMoveScene(folder, one);
  const driver = window.__gimpshopDriver!;
  const { documentId } = await driver.seed!.openImage({ name: `${one.photo}-${one.thing}.jpg`, type: 'image/jpeg', bytes: scene.sceneAJpeg });
  await awaitPendingFullResolutionUpgrade(documentId);
  await driver.goto!('editor', { workspace: 'simple', ask: 'closed' });
  active = { one, scene, before: await readUnion(scene) };
  return { width: scene.width, height: scene.height, clickA: scene.clickA };
}

async function readUnion({ union: { x0, x1, y0, y1 } }: BuiltMoveScene): Promise<Uint8ClampedArray> {
  const doc = useEditorStore.getState().document, renderer = shopReadyPort()?.renderer();
  if (!doc || !renderer) throw new Error('Editor document or renderer unavailable.');
  const pixels = await renderer.readCompositeRegionPixelsSrgbAsync(doc, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  if (!pixels) throw new Error('Composite readback returned null.');
  return new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
}

/** Opens the interactive Move a Thing pick surface on the open document, the same call Edit ▸ Move a Thing… makes. */
export function startMoveThing(): void {
  const doc = useEditorStore.getState().document;
  if (!doc) throw new Error('No open document for Move a Thing.');
  openMoveThing(doc.id);
}

/** How far the photo with the thing lifted, and not moved yet, lies off the photo as it was. */
export async function putBackOff(): Promise<number> {
  if (!active) throw new Error('No active Move a Thing case.');
  return furthestOff(active.before, await readUnion(active.scene));
}

export interface MovedLayerInfo {
  readonly found: boolean;
  readonly filledBox?: { x: number; y: number; w: number; h: number };
  readonly thingBox?: { x: number; y: number; w: number; h: number };
}

/** Moves (and scales, if `scaleRatio !== 1`) the `Moved Thing` layer from Place A to Place B using the store's placement actions. */
export function moveThingToB(): MovedLayerInfo {
  if (!active) throw new Error('No active Move a Thing case.');
  const { centerA, centerB, scaleRatio } = active.scene;
  const store = useEditorStore.getState(), doc = store.document;
  if (!doc) return { found: false };
  const moved = doc.layers.find((l) => l.name === 'Moved Thing');
  const filled = doc.layers.find((l) => l.name === 'Filled Place');
  if (!moved) return { found: false };
  const filledBox = filled ? { x: filled.offset.x, y: filled.offset.y, w: filled.size.w, h: filled.size.h } : undefined;
  const thingBox = { x: moved.offset.x, y: moved.offset.y, w: moved.size.w, h: moved.size.h };

  const newX = centerB[0] + (moved.offset.x - centerA[0]) * scaleRatio;
  const newY = centerB[1] + (moved.offset.y - centerA[1]) * scaleRatio;
  if (Math.abs(scaleRatio - 1) < 1e-6) {
    store.setLayerOffset(moved.id, { x: Math.round(newX), y: Math.round(newY) });
  } else {
    store.setLayerPlacement(moved.id, { x: newX, y: newY }, { w: moved.size.w * scaleRatio, h: moved.size.h * scaleRatio });
  }
  shopReadyPort()?.markDirty();
  return { found: true, ...(filledBox ? { filledBox } : {}), thingBox };
}

/** Reads the final WebGL2 composited union region at full 1:1 resolution and measures all MoveFaults against Truth B. */
export async function measureNow(putBack: number): Promise<MoveFaults> {
  if (!active) throw new Error('No active Move a Thing case.');
  const { scene } = active;
  const result = await readUnion(scene);
  active.result = result;
  return measureMove({
    putBack,
    union: scene.union,
    ground: scene.ground,
    truthB: scene.truthB,
    result,
    thingA: scene.thingA,
    shadowA: scene.shadowA,
    thingB: scene.thingB,
    shadowB: scene.shadowB,
  });
}

/** Side-by-side JPEG of Scene A | Result | Truth B (over the union region) plus 1:1 crops of A and B underneath. */
export function comparisonPicture(): string {
  if (!active) throw new Error('No active Move a Thing case.');
  const { scene, result } = active;
  const uw = scene.union.x1 - scene.union.x0, uh = scene.union.y1 - scene.union.y0;
  const panels = [scene.sceneA, result ?? scene.sceneA, scene.truthB];
  const scale = Math.min(1, 460 / Math.max(uw, uh));
  const pw = Math.max(1, Math.round(uw * scale)), ph = Math.max(1, Math.round(uh * scale));
  const gap = 8;

  // Also add a second row showing tight zooms of Place A (Result vs Truth) and Place B (Result vs Truth).
  const cropBox = (box: typeof scene.boxA) => {
    const pad = Math.round(12 + 0.1 * Math.max(box.x1 - box.x0, box.y1 - box.y0));
    return {
      x: Math.max(0, box.x0 - scene.union.x0 - pad),
      y: Math.max(0, box.y0 - scene.union.y0 - pad),
      w: Math.min(uw, box.x1 - scene.union.x0 + pad) - Math.max(0, box.x0 - scene.union.x0 - pad),
      h: Math.min(uh, box.y1 - scene.union.y0 + pad) - Math.max(0, box.y0 - scene.union.y0 - pad),
    };
  };
  const cA = cropBox(scene.boxA), cB = cropBox(scene.boxB);
  const zH = Math.min(280, ph);
  const canvas = document.createElement('canvas');
  canvas.width = pw * 3 + gap * 2;
  canvas.height = ph + gap + zH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#141414';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';

  const makeSrc = (data: Uint8ClampedArray) => {
    const c = new OffscreenCanvas(uw, uh);
    c.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, uw, uh), 0, 0);
    return c;
  };
  const srcs = panels.map(makeSrc);
  const labels = ['Scene A', 'Result', 'Truth B'];
  srcs.forEach((src, i) => {
    const ox = i * (pw + gap);
    ctx.drawImage(src, 0, 0, uw, uh, ox, 0, pw, ph);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(ox + 4, 4, 68, 18);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(labels[i]!, ox + 9, 17);
  });

  // Bottom row: 4 zoomed tiles (Old place A Result, Old place A Truth, Moved B Result, Moved B Truth).
  const zW = Math.floor((canvas.width - gap * 3) / 4);
  const zooms: readonly [OffscreenCanvas, typeof cA, string][] = [
    [srcs[1]!, cA, 'Old A: Result'],
    [srcs[2]!, cA, 'Old A: Truth'],
    [srcs[1]!, cB, 'New B: Result'],
    [srcs[2]!, cB, 'New B: Truth'],
  ];
  zooms.forEach(([src, box, label], i) => {
    const ox = i * (zW + gap), oy = ph + gap;
    const s = Math.min(zW / Math.max(1, box.w), zH / Math.max(1, box.h));
    const dw = Math.round(box.w * s), dh = Math.round(box.h * s);
    ctx.drawImage(src, box.x, box.y, box.w, box.h, ox + Math.floor((zW - dw) / 2), oy + Math.floor((zH - dh) / 2), dw, dh);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(ox + 4, oy + 4, 96, 18);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(label, ox + 9, oy + 17);
  });

  srcs.forEach((c) => { c.width = 0; c.height = 0; });
  return canvas.toDataURL('image/jpeg', 0.90).split(',')[1]!;
}

export function clearActive(): void { active = null; }
