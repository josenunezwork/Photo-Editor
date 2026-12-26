import { Suspense, useEffect } from 'react';
import { create } from 'zustand';

import { toggleSelectionEdges } from '@/lib/shell/selectionEdges';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { ShowNotification } from '@/lib/platform/notifications';
import { SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { activeLayerOf } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore, type ActiveEditTarget } from '@/state/editorStore';
import { closeChangeWords, useChangeWordsOpen } from '@/ui/canvas/changeWordsState';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { toolPressBlock } from '@/ui/canvas/hooks/toolPressBlock';
import { lockRefusal, transparentPixelsRefusal } from '@/ui/canvas/lockRefusal';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

import { retryableSurface } from './LazySurfaceBoundary';

const COPY = {
  cut: 'Selection cut to a new layer',
  misses: 'The selection does not overlap the active layer.',
  noSelection: 'Make a selection first',
  oneLayer: 'Select one layer to cut from',
} as const;

/** Says why the active layer's pixels cannot be changed now, in the words the Fill tool uses on the photo; a lock comes with the button that unlocks it. */
export function refusesPixels(activeEditTarget: ActiveEditTarget | null, notify: ShowNotification | undefined): boolean {
  const { document, quickMaskActive } = useEditorStore.getState();
  const block = fullResolutionBlockReason(document?.id)
    ?? toolPressBlock({ activeEditTarget, activeTool: 'bucket', document, quickMaskActive, settingSource: false });
  if (!block) return false;
  const layer = activeLayerOf(document);
  const lock = typeof block !== 'string' && block.kind === 'locked' && document && layer ? lockRefusal(document, layer) : null;
  if (lock) notify?.(lock.message, 'refused', lock.action);
  else notify?.(typeof block === 'string' ? block : block.reason, 'info');
  return true;
}

/** Layer via Cut: the selected pixels leave the layer for a new one above it, in one Undo step, without the old background's color in their edge. */
export function cutSelectionToLayer(notify: ShowNotification | undefined): void { void cutToLayer(notify); }

async function cutToLayer(notify: ShowNotification | undefined): Promise<void> {
  let before = useEditorStore.getState();
  if (!before.document) return;
  const refusal = !before.document.selection?.bounds ? COPY.noSelection
    : before.selectedLayerIds.length > 1 ? COPY.oneLayer : null;
  if (refusal) { notify?.(refusal, 'info'); return; }
  if (refusesPixels(null, notify)) return;
  const { document, resourceBridge } = before, layer = activeLayerOf(document), selection = document.selection;
  if (layer?.transparencyLocked) {
    const { message, action } = transparentPixelsRefusal(document, layer);
    notify?.(message, 'refused', action);
    return;
  }
  // The cut goes on without it when the photo cannot be read.
  const edge = await import('@/ui/canvas/photoMask')
    .then(({ edgeOfCut }) => (layer?.type === 'raster' && selection ? edgeOfCut(layer, selection, async () => resourceBridge?.readLayerPixelsAsync?.(layer)) : [])).catch(() => []);
  before = useEditorStore.getState();
  if (before.document !== document) return;
  const warning = before.documentByteAdmissionWarning?.id ?? 0;
  before.duplicateActiveLayer({ cut: true, edge, fromSelection: true }, false);
  const after = useEditorStore.getState();
  if (after.document !== before.document) showDocumentEditSuccess(notify, COPY.cut, before);
  else if ((after.documentByteAdmissionWarning?.id ?? 0) === warning) notify?.(COPY.misses, 'info');
}

const useFillDialog = create<{ open: boolean; used: boolean }>(() => ({ open: false, used: false }));

export function openFillDialog(notify: ShowNotification | undefined): void {
  if (!refusesPixels(useEditorStore.getState().activeEditTarget, notify)) useFillDialog.setState({ open: true, used: true });
}

const FillDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/FillDialog')).FillDialog }), 'Fill');
const ChangeWords = retryableSurface(async () => ({ default: (await import('@/ui/canvas/change-words-lazy/ChangeWords')).ChangeWords }), 'Change Words in Photo', 'corner');
const setOpen = (open: boolean) => useFillDialog.setState({ open });

export function FillDialogMount() {
  const { open, used } = useFillDialog();
  const changingWords = useChangeWordsOpen();
  useEffect(() => () => { useFillDialog.setState({ open: false, used: false }); closeChangeWords(); }, []);
  return (
    <>
      {used ? <FillDialog onOpenChange={setOpen} open={open} /> : null}
      {changingWords ? <Suspense fallback={null}><ChangeWords onLoadClose={closeChangeWords} /></Suspense> : null}
    </>
  );
}

/** The View menu with Selection Edges after Pixel Grid. */
export function withSelectionEdges<Menu extends { items: DropdownItem[] }>(selection: Selection | null | undefined, hidden: boolean, notify: ShowNotification | undefined, menu: Menu): Menu {
  const { items } = menu;
  const at = items.findIndex((item) => 'commandId' in item && item.commandId === 'editor.view.toggle-pixel-grid') + 1;
  const row: DropdownItem = {
    checked: Boolean(selection?.bounds) && !hidden,
    commandId: 'editor.view.toggle-selection-edges',
    disabled: !selection?.bounds,
    disabledReason: COPY.noSelection,
    label: 'Selection Edges',
    onSelect: () => { if (selection?.bounds) toggleSelectionEdges(selection, shortcutGlyphLabel(SHORTCUTS.selectionEdges), notify); },
    shortcut: SHORTCUTS.selectionEdges,
    standaloneToggle: true,
  };
  return { ...menu, items: [...items.slice(0, at), row, ...items.slice(at)] };
}
