import type { VectorPath, VectorSubpath } from '@/model/VectorContent';
import { isRecord } from '@/lib/guards';
import { listJsonKeepingUnreadable } from '@/lib/library/unreadableStoredRows';
import { vectorPathBounds } from '@/lib/vector/vector';
import { parseSvgPathData, svgPathData } from '@/lib/vector/svgPathData';

/** A shape a person kept from a Pen path or a placed SVG: kept on this device only, never sent anywhere. */
export interface MyShape {
  readonly id: string;
  readonly name: string;
  /** Width over height of its box. */
  readonly aspect: number;
  /** SVG path data in a box `aspect * 100` wide and 100 high. */
  readonly d: string;
}

const MY_SHAPES_KEY = 'gimpshop:myShapes';
/** Enough for a person's own set; the menu stays short and the stored list stays small. */
export const MY_SHAPES_MOST = 24;
const MOST_PATH_CHARACTERS = 24_000;

function parseMyShape(row: unknown): MyShape | null {
  if (!isRecord(row)) return null;
  const { id, name, aspect, d } = row;
  if (typeof id !== 'string' || typeof name !== 'string' || typeof d !== 'string') return null;
  if (typeof aspect !== 'number' || !Number.isFinite(aspect) || aspect <= 0) return null;
  if (d.length > MOST_PATH_CHARACTERS || !parseSvgPathData(d)) return null;
  return { id, name, aspect, d };
}

export function readMyShapes(): MyShape[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(MY_SHAPES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(parseMyShape).filter((shape): shape is MyShape => shape !== null) : [];
  } catch {
    return [];
  }
}

function writeMyShapes(shapes: readonly MyShape[]): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(MY_SHAPES_KEY, listJsonKeepingUnreadable(shapes, localStorage.getItem(MY_SHAPES_KEY), parseMyShape));
    return true;
  } catch {
    return false;
  }
}

export type MyShapeBuildResult =
  | { readonly shape: MyShape }
  | { readonly reason: 'nothing-closed' | 'too-complex' };

/** The closed outlines of a path, moved into a box 100 high, distinguishing missing closed paths from oversized ones. */
export function buildMyShape(path: VectorPath, name: string, id: string): MyShapeBuildResult {
  const closed: VectorSubpath[] = path.subpaths.filter((subpath) => subpath.closed && subpath.anchors.length >= 2);
  const bounds = closed.length > 0 ? vectorPathBounds({ subpaths: closed }) : null;
  if (!bounds || !(bounds.w > 0) || !(bounds.h > 0)) return { reason: 'nothing-closed' };
  const scale = 100 / bounds.h;
  const place = ({ x, y }: { x: number; y: number }) => ({
    x: Math.round((x - bounds.x) * scale * 10) / 10,
    y: Math.round((y - bounds.y) * scale * 10) / 10,
  });
  const d = svgPathData({
    subpaths: closed.map(({ anchors }) => ({
      closed: true,
      anchors: anchors.map(({ x, y, hIn, hOut }) => ({ ...place({ x, y }), ...(hIn ? { hIn: place(hIn) } : {}), ...(hOut ? { hOut: place(hOut) } : {}) })),
    })),
  });
  if (d.length > MOST_PATH_CHARACTERS) return { reason: 'too-complex' };
  return { shape: { id, name: name.trim() || 'My shape', aspect: bounds.w / bounds.h, d } };
}

/** The closed outlines of a path, moved into a box 100 high; null when nothing closed fits. */
export function myShapeFromPath(path: VectorPath, name: string, id: string): MyShape | null {
  const built = buildMyShape(path, name, id);
  return 'shape' in built ? built.shape : null;
}

export type MyShapeSaveResult = 'saved' | 'nothing-closed' | 'too-complex' | 'full' | 'not-stored';

/** Adds the shape at the front of the list. */
export function saveMyShape(shape: MyShape | null): MyShapeSaveResult {
  if (!shape) return 'nothing-closed';
  const shapes = readMyShapes();
  if (shapes.length >= MY_SHAPES_MOST) return 'full';
  return writeMyShapes([shape, ...shapes]) ? 'saved' : 'not-stored';
}

/** Builds and keeps the closed outlines of `path` in My shapes, reporting why when it cannot. */
export function saveMyShapeFromPath(path: VectorPath, name: string, id: string): MyShapeSaveResult {
  const built = buildMyShape(path, name, id);
  return 'reason' in built ? built.reason : saveMyShape(built.shape);
}

/** Takes the shape out of My Shapes; drawn copies on photos stay as they are. */
export function removeMyShape(id: string): boolean {
  return writeMyShapes(readMyShapes().filter((shape) => shape.id !== id));
}
