// The menus need this at start; the rest of the transform copy loads with its fields.
export const LAYER_SET_FIXED_COPY = {
  nothing: 'There is nothing here to transform.',
  allFixed: 'Every layer here is locked or hidden.',
};

/** Why none of a group or selection can be transformed, or null when some layer in it can. */
export function layerSetFixedReason(target: { readonly members: readonly unknown[]; readonly locked: number; readonly hidden: number }): string | null {
  if (target.members.length > 0) return null;
  return target.locked + target.hidden > 0 ? LAYER_SET_FIXED_COPY.allFixed : LAYER_SET_FIXED_COPY.nothing;
}
