import type { Size } from '@/lib/marketplace/types';
import type { Layer, LayerProgram, MatteWriteScope, PartAtlas, PixelRect, Raster, Source } from './layerProgramTypes';
import { matteWriteScope, projectWriteScope } from './matteExpr';
import { isRemovalRequest } from './removalRequest';

/** A write can use at most the coverage admitted by every applicable scope. */
export function limitWriteAlpha(alpha: Uint8Array, allowed: Uint8Array): Uint8Array {
  return alpha.map((value, i) => Math.min(value, allowed[i] ?? 0));
}

function isRemovalSource(source: Source, intent: string, goal?: string): boolean {
  if ('op' in source && (source.op === 'remove-mark' || source.op === 'remove-corner-mark')) return true;
  if (goal && isRemovalRequest(goal)) return true;
  if (goal) return false;
  if (intent) return isRemovalRequest(intent);
  if ('generative' in source) return isRemovalRequest(source.generative.prompt);
  return 'inpaint' in source || ('fill' in source && source.fill === 'match-ring');
}

/** A repair overlay inherits the original action and its spatial ceiling. */
export function removalLayerContext(program: LayerProgram, layer: Extract<Layer, { kind: 'patch' }>) {
  const ancestors: Extract<Layer, { kind: 'patch' }>[] = [];
  let parent = layer.over;
  while (parent && !ancestors.some(ancestor => ancestor.id === parent)) {
    const ancestor = [...program.pre, ...program.post].find(item => item.id === parent);
    if (ancestor?.kind !== 'patch') break;
    ancestors.push(ancestor);
    parent = ancestor.over;
  }
  const original = ancestors.at(-1) ?? layer;
  const intent = program.intent.find(entry => entry.layerId === original.id)?.say ?? '';
  return { intent, ancestors };
}

export function removalScope(
  layer: Extract<Layer, { kind: 'patch' }>,
  atlas: PartAtlas,
  intent: string,
  goal?: string,
  permission?: Readonly<{ alpha: Uint8Array; size: Size }> | null,
  ancestry: readonly Extract<Layer, { kind: 'patch' }>[] = [],
): MatteWriteScope | undefined {
  const original = ancestry.at(-1) ?? layer;
  if (!isRemovalSource(original.source, intent, goal)) return undefined;
  const grounded = [layer, ...ancestry].map(item => matteWriteScope(item.where, atlas))
    .filter(scope => scope !== undefined);
  if (!grounded.length && !permission) return undefined;
  return (grid, roi, gridSize) => {
    const size = gridSize ?? (grid === 'working' ? atlas.workingSize : atlas.nativeSize);
    let allowed: Uint8Array = new Uint8Array(roi.width * roi.height).fill(255);
    for (const bound of grounded) allowed = limitWriteAlpha(allowed, bound(grid, roi, size));
    if (permission) allowed = limitWriteAlpha(allowed, projectWriteScope(permission.alpha, permission.size, size, roi));
    return allowed;
  };
}

/** Preserve the fitted result inside scope and restore the source bytes outside it. */
export function constrainRemovalWrites(
  before: Raster, after: Raster, roi: PixelRect, limit: Uint8Array,
): Raster {
  if (before === after) return before;
  if (limit.length !== roi.width * roi.height) return before;
  const right = Math.min(roi.width, before.width - roi.x);
  const bottom = Math.min(roi.height, before.height - roi.y);
  for (let y = Math.max(0, -roi.y); y < bottom; y++) {
    for (let x = Math.max(0, -roi.x); x < right; x++) {
      if (limit[y * roi.width + x]) continue;
      const offset = ((roi.y + y) * before.width + roi.x + x) * 4;
      for (let channel = 0; channel < 4; channel++) after.data[offset + channel] = before.data[offset + channel]!;
    }
  }
  return after;
}
