import type { KeyboardEvent } from 'react';
import { askKeyAction } from '@/lib/shell/askKeys';

export const ASK_SET_TILE_CONTROL_SELECTOR = 'input:not(:disabled), button:not(:disabled), [tabindex="0"]';

/**
 * `]` / `[` in the set review: focus moves to the next or previous photo's first control, so each tile's own Keep,
 * Skip and checkbox are a key and Space away. The tiles keep every other key.
 */
export function stepAskSetTiles(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || !(event.target instanceof Element) || !event.target.closest('[data-ask-set-review]')) return;
  const action = askKeyAction({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: event.target,
    isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode }, event.target.closest('[data-ask-set-review]'));
  if (action !== 'next' && action !== 'previous') return;
  const tiles = [...event.target.closest('[data-ask-set-review]')!.querySelectorAll<HTMLElement>('[data-ask-set-tile]')];
  const at = tiles.findIndex(tile => tile.contains(event.target as Node));
  const step = action === 'next' ? 1 : -1;
  for (let offset = 1; offset <= tiles.length; offset += 1) {
    const index = at < 0 ? (step > 0 ? offset - 1 : tiles.length - offset) : (at + step * offset + tiles.length * offset) % tiles.length;
    const control = tiles[index]?.querySelector<HTMLElement>(ASK_SET_TILE_CONTROL_SELECTOR);
    if (control) { event.preventDefault(); control.focus(); control.scrollIntoView?.({ block: 'nearest' }); return; }
  }
}
