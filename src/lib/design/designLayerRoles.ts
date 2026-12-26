import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';

/** Semantic color roles stored in layer ids (`design-c-<role>-<uid>`), matching `photo-frame-*`. */
export const DESIGN_COLOR_ROLES = ['ground', 'surface', 'ink', 'muted', 'accent', 'accentInk', 'rule', 'frame'] as const;
export type DesignColorRole = (typeof DESIGN_COLOR_ROLES)[number];

const ROLE_PREFIX = 'design-c-';
const ROLE_SET: ReadonlySet<string> = new Set(DESIGN_COLOR_ROLES);

export const newDesignRoleLayerId = (role: DesignColorRole): string => createId(`${ROLE_PREFIX}${role}`);

export function designLayerRole(layer: Pick<Layer, 'id'> | null | undefined): DesignColorRole | null {
  if (!layer?.id.startsWith(ROLE_PREFIX)) return null;
  const rest = layer.id.slice(ROLE_PREFIX.length);
  const split = rest.indexOf('-');
  const candidate = split > 0 ? rest.slice(0, split) : '';
  return ROLE_SET.has(candidate) ? (candidate as DesignColorRole) : null;
}

export const isDesignDocument = (document: Pick<Document, 'layers'> | null | undefined): boolean =>
  Boolean(document?.layers.some((layer) => designLayerRole(layer) !== null));
