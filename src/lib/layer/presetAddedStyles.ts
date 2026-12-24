import type { LayerStyle } from '@/model/Layer';

/** Styles a preset added this session. Style ids are never reused, so an undone or redone preset stays known. */
const presetStyleIds = new Set<string>();

export function rememberPresetAddedStyles(styles: readonly LayerStyle[]): void {
  for (const style of styles) presetStyleIds.add(style.id);
}

/** A layer's styles once a preset lands on it. `swap` drops the ones earlier presets added. The hover preview uses it too. */
export function stylesWithPresetAdded(current: readonly LayerStyle[], added: readonly LayerStyle[], swap: boolean): LayerStyle[] {
  return [...current.filter((style) => !swap || !presetStyleIds.has(style.id)), ...added];
}
