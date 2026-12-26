import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';

/**
 * Semantic color roles carried by a design's live layers.
 * Stored in the layer id (`design-c-<role>-<uid>`), matching `photo-frame-*` in `photoFrame.ts`:
 * saved files, copies, Undo and older builds preserve the id with no format change.
 */
export const DESIGN_COLOR_ROLES = [
  'ground',
  'surface',
  'ink',
  'muted',
  'accent',
  'accentInk',
  'rule',
  'frame',
] as const;

export type DesignColorRole = (typeof DESIGN_COLOR_ROLES)[number];

const ROLE_PREFIX = 'design-c-';
const ROLE_SET: ReadonlySet<string> = new Set(DESIGN_COLOR_ROLES);

export function newDesignRoleLayerId(role: DesignColorRole): string {
  return createId(`${ROLE_PREFIX}${role}`);
}

/** The color role a layer belongs to, or null for any ordinary layer. */
export function designLayerRole(layer: Pick<Layer, 'id'> | null | undefined): DesignColorRole | null {
  if (!layer || !layer.id.startsWith(ROLE_PREFIX)) return null;
  const rest = layer.id.slice(ROLE_PREFIX.length);
  const split = rest.indexOf('-');
  if (split <= 0) return null;
  const candidate = rest.slice(0, split);
  return ROLE_SET.has(candidate) ? (candidate as DesignColorRole) : null;
}

/** True when the document holds live color-role layers from a design. */
export function isDesignDocument(document: Pick<Document, 'layers'> | null | undefined): boolean {
  return Boolean(document?.layers.some((layer) => designLayerRole(layer) !== null));
}
