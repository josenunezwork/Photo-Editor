import { groupingMayLookDifferent, planLayerGrouping } from '@/lib/layer/layerGrouping';
import type { ShowNotification } from '@/lib/platform/notifications';
import { countNoun } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';

import { showDocumentEditSuccess } from './documentEditNotifications';

/** The longest edge the photo is compared at, and what rounding moves a channel at most, as after a merge. */
const COMPARE_EDGE = 2000, ROUNDING = 3;

function pixelsOnScreen(): Uint8Array | Uint8ClampedArray | null {
  try {
    const sample = useEditorStore.getState().resourceBridge?.captureCompositeSample(COMPARE_EDGE);
    return sample ? sample.data.slice() : null;
  } catch {
    // Without the graphics card the layers are still grouped.
    return null;
  }
}

/** Groups the chosen layers, or the active one alone, and says so when the photo looks different for it. */
export function groupLayers(notify: ShowNotification | undefined, includeSelection = true): void {
  const before = useEditorStore.getState(), { document } = before;
  const plan = document && planLayerGrouping(document, before.selectedLayerIds, includeSelection);
  const was = plan && groupingMayLookDifferent(document, plan) ? pixelsOnScreen() : null;
  before.groupActiveLayer(includeSelection);
  const is = was && useEditorStore.getState().document !== document ? pixelsOnScreen() : null;
  if (!plan || !was || !is || !was.some((value, index) => Math.abs(value - is[index]!) > ROUNDING)) return;
  showDocumentEditSuccess(notify, 'Grouped ' + countNoun(plan.rootIds.length, 'layer') + '. The photo looks different, because their place or what they are clipped to changed.', before);
}
