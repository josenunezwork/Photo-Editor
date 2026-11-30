import { percentileSorted } from './color';
import { labelComponents } from './morphology';

interface CompactInput {
  readonly width: number;
  readonly height: number;
  readonly luma8: Uint8Array;
  readonly interior: Uint8Array;
  readonly bodyLuma8: number;
}

export function compactHardware({ width, height, luma8, interior, bodyLuma8 }: CompactInput) {
  const brightFloor = Math.max(114, bodyLuma8 + 34);
  const bright = Uint8Array.from(interior, (inside, i) => Number(inside && luma8[i]! >= brightFloor));
  const { labels, components } = labelComponents(bright, width, height);
  const gridScale = Math.max(width, height) / 600;
  const candidates = [];
  for (const component of components) {
    const box = component.box;
    const short = Math.min(box.width, box.height), long = Math.max(box.width, box.height);
    const fill = component.pixels / (box.width * box.height);
    if (short < Math.max(7, 10 * gridScale) || long > 64 * gridScale || short / long < 0.72 || fill < 0.64) continue;

    const levels = [];
    let exteriorCorners = 0;
    let complete = true;
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        const i = y * width + x;
        if (!interior[i]) complete = false;
        if (labels[i] !== component.id) continue;
        const r = ((2 * (x - box.x + 0.5) / box.width) - 1) ** 2 + ((2 * (y - box.y + 0.5) / box.height) - 1) ** 2;
        if (r > 1.16) exteriorCorners++;
        levels.push(luma8[i]!);
      }
    }
    if (!complete || exteriorCorners > 0.035 * component.pixels) continue;
    levels.sort((a, b) => a - b);
    const lower = percentileSorted(levels, 0.25), upper = percentileSorted(levels, 0.8);
    if (upper - lower < 23 || lower > 232) continue;
    candidates.push({ component, lower, upper });
  }
  return { labels, candidates };
}
