// A click that lands on an object's very edge. The object model's masks can all stop a pixel or two short of it, on
// both sides, so the click is refused although it is plainly on something: on a wooden table, clicks half a percent
// of the photo apart gave the whole table, nothing, and the wall (2026-12-21). The refused click then fell to the
// quick pick, which marked a stepped piece of the table.
//
// Here the model is asked about four points one percent of the photo away. An answer needs two of them to agree on one
// object that comes up to the click, so a thin thing passing near a backdrop click is not enough.
//
// Worker-safe: pure functions over typed arrays.

import { PROMPT_OBJECT_MASK_SIZE } from './promptObjectModel';
import { finishPromptMask, PROMPT_MASK_BACKGROUND_EDGES, pickClickCandidate, planeIndex, promptCandidateStats, candidatePlane, type PromptPointDecode } from './sam2MaskSelection';
import type { PromptPoint } from './sam2PromptEncode';

const M = PROMPT_OBJECT_MASK_SIZE;
/** How far the extra points lie from the click, as a share of the long edge. */
export const CLICK_NUDGE_SHARE = 0.01;
/** The object must come within this many plane cells (about two percent of the photo) of the click. */
const REACH_CELLS = 5;
const SAME_OBJECT = 0.8;

export function clickNudgePoints(click: PromptPoint, width: number, height: number): PromptPoint[] {
  const step = CLICK_NUDGE_SHARE * Math.max(width, height);
  return [[-step, 0], [step, 0], [0, -step], [0, step]]
    .map(([dx, dy]) => ({ x: click.x + dx!, y: click.y + dy! }))
    .filter(p => p.x >= 0 && p.y >= 0 && p.x < width && p.y < height);
}

function reaches(plane: Float32Array, cell: number): boolean {
  const cx = cell % M, cy = Math.floor(cell / M);
  for (let y = Math.max(0, cy - REACH_CELLS); y <= Math.min(M - 1, cy + REACH_CELLS); y++) {
    for (let x = Math.max(0, cx - REACH_CELLS); x <= Math.min(M - 1, cx + REACH_CELLS); x++) if (plane[y * M + x]! > 0) return true;
  }
  return false;
}

function overlap(a: Float32Array, b: Float32Array): number {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i++) { const p = a[i]! > 0, q = b[i]! > 0; if (p && q) both++; if (p || q) either++; }
  return either ? both / either : 0;
}

/** The object two or more of the nudged points agree on, as a 0/255 mask, or null. Between two objects, the surer one. */
export function resolveClickNudges(click: PromptPoint, decodes: readonly PromptPointDecode[], width: number, height: number): Uint8Array | null {
  const cell = planeIndex(click, width, height);
  const found = decodes.flatMap(decode => {
    const stats = promptCandidateStats(decode, [decode.point], width, height);
    const index = pickClickCandidate(stats);
    if (index === null || stats[index]!.edges >= PROMPT_MASK_BACKGROUND_EDGES) return [];
    const plane = candidatePlane(decode, index);
    return reaches(plane, cell) ? [{ plane, iou: stats[index]!.iou, point: decode.point }] : [];
  });
  let best = null as { plane: Float32Array; iou: number; point: PromptPoint; score: number } | null;
  for (const one of found) {
    const agree = found.filter(other => other === one || overlap(one.plane, other.plane) >= SAME_OBJECT);
    if (agree.length < 2) continue;
    const score = agree.length + agree.reduce((sum, other) => sum + other.iou, 0) / agree.length;
    if (!best || score > best.score || (score === best.score && one.iou > best.iou)) best = { ...one, score };
  }
  return best ? finishPromptMask(best.plane.slice(), width, height, [best.point]).alpha : null;
}
