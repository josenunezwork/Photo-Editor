import type { MoveAutoSelect } from '@/model/EditorValueTypes';

let lent = false;

/** Says whether Move is in hand only for as long as Command holds it there. Apart from `heldCommandMove.ts` so the canvas can ask without loading the store twice over. */
export function setMoveLent(next: boolean): void {
  lent = next;
}

/**
 * What a Move press picks. Command picks the layer under the pointer while Auto-select is off, as in Photoshop; where
 * Command is what lent Move to another tool, it says nothing about picking.
 */
export function autoSelectAtPress(mode: MoveAutoSelect, keys: { readonly metaKey: boolean; readonly ctrlKey: boolean }): MoveAutoSelect {
  return mode === 'off' && !lent && (keys.metaKey || keys.ctrlKey) ? 'layer' : mode;
}
