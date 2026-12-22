import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import { layerContentBounds, unionBox } from '@/lib/layer/layerContentBounds';
import type { Document } from '@/model/Document';

import type { FrameSize } from './canvasFrame';
import type { CropOperation, DocumentGeometryOperation } from './documentGeometry';

/** Trigonometry leaves a quarter turn a hair over a whole pixel. */
const HAIR = 1e-6;

/** The smallest side that holds `exact` pixels and shares a middle with `side` on the pixel grid. */
function centeredSide(side: number, exact: number): number {
  const grown = side + 2 * Math.ceil((exact - side) / 2 - HAIR);
  return Math.max(grown, side % 2 === 0 ? 2 : 1);
}

/** The canvas that holds the whole photo turned by `degrees`, clockwise. */
export function turnedCanvasSize({ height, width }: FrameSize, degrees: number): FrameSize {
  const angle = degrees * Math.PI / 180;
  const across = Math.abs(Math.cos(angle)), along = Math.abs(Math.sin(angle));
  if (along < HAIR) return { height, width };
  if (across < HAIR) return { height: width, width: height };
  return { height: centeredSide(height, width * along + height * across), width: centeredSide(width, width * across + height * along) };
}

/** Turns the whole image by `degrees`, clockwise. Quarter turns move whole pixels; null leaves it as it is. */
export function turnCanvasOperation(size: FrameSize, degrees: number): DocumentGeometryOperation | null {
  const turn = ((degrees % 360) + 360) % 360;
  if (turn === 0) return null;
  if (turn === 90) return { kind: 'rotate-90-cw' };
  if (turn === 180) return { kind: 'rotate-180' };
  if (turn === 270) return { kind: 'rotate-90-ccw' };
  const { height, width } = turnedCanvasSize(size, turn);
  return { angle: (turn > 180 ? turn - 360 : turn) * Math.PI / 180, height, kind: 'crop', pastEdges: true, width, x: (size.width - width) / 2, y: (size.height - height) / 2 };
}

/** The canvas grown to hold all of every visible layer; null when nothing visible lies outside it. */
export function revealAllOperation(document: Document): CropOperation | null {
  const boxes = effectivelyVisibleLayers(document).filter((layer) => layer.type === 'raster').map(layerContentBounds);
  const all = unionBox([{ h: document.height, w: document.width, x: 0, y: 0 }, ...boxes])!;
  const x = Math.floor(all.x + HAIR), y = Math.floor(all.y + HAIR);
  const width = Math.ceil(all.x + all.w - HAIR) - x, height = Math.ceil(all.y + all.h - HAIR) - y;
  if (x === 0 && y === 0 && width === document.width && height === document.height) return null;
  return { height, kind: 'crop', pastEdges: true, width, x, y };
}
