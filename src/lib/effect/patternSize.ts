import { createNewAdjustmentNode, getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';

/** The long edge at which a pattern's starting size is the one its table names. */
const PLAIN_EDGE = 2000;

/** Dots, lines and blocks drawn at a set number of pixels, by filter. On a large photo they would be too fine to see. */
const PATTERN_SIZES: Readonly<Partial<Record<AdjustmentOpType, readonly string[]>>> = {
  'film-grain': ['size'],
  halftone: ['dotSize'],
  pixelize: ['sizeX', 'sizeY'],
  scanlines: ['lineSize'],
};

/** How many times larger a pattern starts on a photo this long, so it looks as it does on one 2000 px wide; never smaller. */
export function patternGrowth(size: { readonly width: number; readonly height: number }): number {
  return Math.max(1, Math.max(size.width, size.height) / PLAIN_EDGE);
}

/** A node a person adds to this photo now, with its pattern as large as the photo asks for. Stored nodes keep their size. */
export function newNodeForPhoto(type: AdjustmentOpType, photo: { readonly width: number; readonly height: number }): AdjustmentNode {
  const node = createNewAdjustmentNode(type);
  const growth = patternGrowth(photo);
  if (growth === 1) return node;
  for (const name of PATTERN_SIZES[type] ?? []) {
    const spec = getOpDefinition(type).params.find((param) => param.name === name);
    const size = node.params[name];
    if (typeof size !== 'number' || spec?.kind !== 'slider') continue;
    const step = spec.step ?? 1;
    node.params[name] = Number(Math.min(spec.max, Math.round(size * growth / step) * step).toFixed(3));
  }
  return node;
}
