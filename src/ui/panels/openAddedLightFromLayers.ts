import type { ShowNotification } from '@/lib/platform/notifications';
import {
  addedLightEditLocks,
  addedLightEditRefusalReason,
  findAddedLightGroup,
  openAddLight,
} from '@/lib/shell/addLightState';
import { useEditorStore } from '@/state/editorStore';
import { lockRefusal } from '@/ui/canvas/lockRefusal';

/** Opens Add Light in place for a group or its child, or announces the lock/hidden-ancestor refusal. */
export function openAddedLightFromLayers(
  layerId: string,
  admitEdit: () => boolean,
  onAdmitted: () => void,
  showToast: ShowNotification | undefined,
): void {
  const current = useEditorStore.getState().document;
  const group = findAddedLightGroup(current, layerId);
  if (!current || !group || !admitEdit()) return;
  onAdmitted();
  const locks = addedLightEditLocks(current, group);
  const lock = lockRefusal(current, group) ?? (locks[0] ? lockRefusal(current, locks[0]) : null);
  if (lock) {
    showToast?.(lock.message, 'refused', lock.action);
    return;
  }
  const refusal = addedLightEditRefusalReason(current, group);
  if (refusal) {
    showToast?.(refusal, 'info');
    return;
  }
  openAddLight(group.id);
}
