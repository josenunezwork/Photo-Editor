import { hasLiveRasterGesture, liveRasterGestureSettled, useEditorStore } from '@/state/editorStore';

let waiting: Promise<boolean> | null = null;

/**
 * Save asked for with the pointer still down on a stroke: it runs by itself once the stroke has ended, with the stroke
 * in it. The wait has no limit, because at its limit `liveRasterGestureSettled` would take the stroke back. Asking
 * again meanwhile is the same Save. Any other open edit is not a stroke, and `save` says what is in its way.
 */
export function saveAfterStroke(save: () => Promise<boolean>): Promise<boolean> {
  if (waiting) return waiting;
  if (!hasLiveRasterGesture()) return save();
  const photo = useEditorStore.getState().document?.id;
  waiting = liveRasterGestureSettled(Infinity)
    // Another photo that opened meanwhile was not the one to save.
    .then(() => { waiting = null; return useEditorStore.getState().document?.id === photo ? save() : false; });
  return waiting;
}
