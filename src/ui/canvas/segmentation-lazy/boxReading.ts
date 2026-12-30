/** What the object finder sees in a box of a picture: its three readings as outlines of the picture's size, the likeliest first. */
import { PROMPT_OBJECT_CANDIDATES, PROMPT_OBJECT_MASK_SIZE } from '@/lib/segmentation/promptObjectModel';
import type { PromptBox } from '@/lib/segmentation/sam2BoxPrompt';

import type { PromptBoxOutline, PromptFrame } from './promptSegmentationProtocol';
import type { PromptSegmentationRuntime } from './promptSegmentationRuntime';

const SIDE = PROMPT_OBJECT_MASK_SIZE;

export async function readBox(finder: Pick<PromptSegmentationRuntime, 'visit'>, frame: PromptFrame, box: PromptBox, signal?: AbortSignal): Promise<readonly PromptBoxOutline[]> {
  const { iou, logits } = await finder.visit(frame, ({ inBox }) => inBox(box), signal);
  return Array.from({ length: PROMPT_OBJECT_CANDIDATES }, (_, n) => ({ alpha: enlarged(logits.subarray(n * SIDE * SIDE, (n + 1) * SIDE * SIDE), frame.width, frame.height), score: iou[n]! })).sort((one, other) => other.score - one.score);
}

/** The line lies where the plane, read between its cells, passes zero. */
function enlarged(plane: Float32Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height), at = (n: number, size: number): readonly [number, number, number] => { const v = Math.min(SIDE - 1, Math.max(0, (n + 0.5) * SIDE / size - 0.5)), low = Math.floor(v); return [low, Math.min(SIDE - 1, low + 1), v - low]; };
  const columns = Array.from({ length: width }, (_, x) => at(x, width));
  for (let y = 0; y < height; y += 1) {
    const [top, bottom, down] = at(y, height);
    for (let x = 0; x < width; x += 1) {
      const [left, right, across] = columns[x]!, row = (r: number): number => plane[r * SIDE + left]! * (1 - across) + plane[r * SIDE + right]! * across;
      if (row(top) * (1 - down) + row(bottom) * down > 0) out[y * width + x] = 255;
    }
  }
  return out;
}
