import type { ChannelId } from '../types';
import { invariant, overlaps, type Box } from './policy';

export type Field = 'brand' | 'product' | 'priceLabel' | 'price' | 'sku';
export interface TextRegion extends Box { field: Field; sizes: readonly number[]; lines: number; color: string }
export interface Surface extends Box { color: string }
export interface Design { width: number; height: number; photo: Box; surfaces: Surface[]; fields: TextRegion[] }
const INK = '#202D31', MUTED = '#4A5659', PAPER = '#F4F3EF', WHITE = '#FFFFFF';
const rect = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const field = (name: Field, box: Box, sizes: readonly number[], lines = 1, color = INK): TextRegion =>
  ({ ...box, field: name, sizes, lines, color });

/** Three independent artboards; photographs always meet an opaque white well.
 * SKU/label sizes prefer 36 px for small screens; legacy tails preserve long-literal fit.
 */
export function designFor(channel: ChannelId, accent: string): Design {
  let design: Design;
  switch (channel) {
    case 'square': design = {
      width: 1080, height: 1080, photo: rect(64, 168, 952, 560),
      surfaces: [
        { ...rect(0, 0, 1080, 1080), color: PAPER },
        { ...rect(64, 132, 952, 3), color: '#D2D6D3' },
        { ...rect(64, 132, 96, 6), color: accent },
        { ...rect(63, 167, 954, 562), color: '#D2D6D3' },
        { ...rect(64, 168, 952, 560), color: WHITE },
        { ...rect(716, 780, 3, 216), color: '#D2D6D3' },
      ],
      fields: [
        field('brand', rect(56, 42, 968, 80), [40, 36, 32]),
        field('product', rect(56, 768, 636, 176), [52, 44, 36, 30], 3),
        field('sku', rect(56, 957, 636, 72), [36, 32, 30, 28, 24], 1, MUTED),
        field('priceLabel', rect(741, 783, 284, 76), [36, 32, 30, 26, 24], 2, MUTED),
        field('price', rect(740, 870, 284, 126), [72, 60, 48, 36], 2),
      ],
    }; break;
    case 'story': design = {
      width: 1080, height: 1920, photo: rect(88, 560, 904, 866),
      surfaces: [
        { ...rect(0, 0, 1080, 1920), color: PAPER },
        { ...rect(88, 112, 104, 8), color: accent },
        { ...rect(87, 559, 906, 868), color: '#D2D6D3' },
        { ...rect(88, 560, 904, 866), color: WHITE },
        { ...rect(0, 1500, 1080, 420), color: INK },
        { ...rect(0, 1500, 1080, 8), color: accent },
      ],
      fields: [
        field('brand', rect(80, 142, 920, 88), [46, 40, 34]),
        field('product', rect(80, 272, 920, 246), [72, 60, 48, 40], 3),
        field('priceLabel', rect(81, 1545, 920, 64), [36, 32, 30, 28], 1, WHITE),
        field('price', rect(80, 1620, 920, 136), [96, 80, 64, 48], 1, WHITE),
        field('sku', rect(80, 1764, 920, 72), [36, 32, 30, 28], 1, WHITE),
      ],
    }; break;
    case 'banner': design = {
      width: 1200, height: 628, photo: rect(32, 32, 552, 564),
      surfaces: [
        { ...rect(0, 0, 1200, 628), color: PAPER },
        { ...rect(31, 31, 554, 566), color: '#D2D6D3' },
        { ...rect(32, 32, 552, 564), color: WHITE },
        { ...rect(608, 32, 6, 564), color: accent },
      ],
      fields: [
        field('brand', rect(644, 36, 516, 72), [32, 28, 26]),
        field('product', rect(644, 148, 516, 202), [48, 40, 34, 28], 4),
        field('priceLabel', rect(645, 360, 516, 64), [36, 32, 30, 26, 22], 1, MUTED),
        field('price', rect(644, 430, 516, 104), [64, 56, 48, 36]),
        field('sku', rect(644, 537, 516, 66), [36, 32, 30, 24, 22], 1, MUTED),
      ],
    }; break;
    default: throw new Error('campaign-layout: unknown channel');
  }
  const boxes = [design.photo, ...design.fields];
  for (const [i, box] of boxes.entries()) {
    invariant([box.x, box.y, box.width, box.height].every(Number.isSafeInteger)
      && box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0
      && box.x + box.width <= design.width && box.y + box.height <= design.height, 'artboard range');
    invariant(!boxes.slice(i + 1).some(other => overlaps(box, other)), 'artboard overlap');
  }
  return design;
}
