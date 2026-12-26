import type { ShowNotification } from '@/lib/platform/notifications';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { fillKeyAddsLayer } from '@/ui/canvas/hooks/fillKeyColors';

import { refusesPixels } from './fillAndCut';

/** A second press waits for the first, whose edit would otherwise look like someone else's. */
let last: Promise<void> = Promise.resolve();

/** Photoshop's Shift with the two fill keys: only what is already painted takes the color. One Undo step. */
export function fillKeepingTransparency(color: 'background' | 'foreground', notify: ShowNotification | undefined): Promise<void> {
  last = last.then(() => fill(color, notify));
  return last;
}

async function fill(color: 'background' | 'foreground', notify: ShowNotification | undefined): Promise<void> {
  const before = useEditorStore.getState();
  const layer = activeLayerOf(before.document);
  if (refusesPixels(before.activeEditTarget, notify) || !layer) return;
  try {
    const { commitFill, readFillAlpha } = await import('@/ui/dialogs/fillPaint');
    const onMask = before.activeEditTarget?.kind === 'mask';
    const alpha = onMask ? null : await readFillAlpha(layer, new AbortController().signal);
    // Reading takes a moment; an edit made meanwhile is not filled over.
    if (useEditorStore.getState().document !== before.document) return;
    if (!onMask && !alpha) throw new Error('The layer could not be read.');
    // Nothing on this layer is see-through, so the color would cover all of the picture.
    if (alpha?.every((own) => own === 1) && fillKeyAddsLayer(color, notify)) return;
    await new Promise<void>((settle) => commitFill(
      { blend: 'normal', color: color === 'foreground' ? before.foregroundColor : before.backgroundColor, opacity: 100, preserveTransparency: true },
      alpha, `Fill with ${color} color`, settle,
    ));
  } catch {
    notify?.('Could not fill. Nothing was changed.', 'error');
  }
}
