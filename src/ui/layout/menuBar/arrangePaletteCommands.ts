import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { LayerArrangeKind } from '@/lib/layer/layerArrange';
import { useEditorStore } from '@/state/editorStore';
import { arrangeSelectedLayers } from '@/state/layerSetTransform';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { focusToolOption } from '@/ui/layout/focusToolOption';
import { moveArrangeCopy as COPY } from '@/ui/layout/moveArrangeCopy';

/** Even spacing and one size for several layers, for Search Commands: the Move row's own buttons and fields. */
export function arrangePaletteCommands(actions: CanvasActions | null): PaletteCommand[] {
  const { document, selectedLayerIds, setActiveTool } = useEditorStore.getState();
  const row = (id: string, title: string, needs: 'needs-two' | 'needs-three', run: () => void, managesFocusOnClose = false): PaletteCommand => {
    const enabled = document !== null && selectedLayerIds.length >= (needs === 'needs-two' ? 2 : 3);
    return {
      id: 'human:tool-options:' + id, title, group: 'Tool Options', humanOnly: true, enabled, run,
      ...(managesFocusOnClose ? { managesFocusOnClose } : {}), ...(enabled ? {} : { disabledReason: COPY.refusals[needs] }),
    };
  };
  const distribute = (kind: LayerArrangeKind) => () => inlineTextDraftAdmission(actions).runEdit(() => {
    const refusal = arrangeSelectedLayers(kind, 'layers');
    if (refusal) actions?.showToast(COPY.refusals[refusal], 'refused');
  });
  const size = (side: 'w' | 'h') => () => {
    setActiveTool('move');
    focusToolOption(COPY.eachSides[side].name);
  };
  return [
    row('distribute-horizontal', 'Distribute Horizontally', 'needs-three', distribute('distribute-horizontal')),
    row('distribute-vertical', 'Distribute Vertically', 'needs-three', distribute('distribute-vertical')),
    row('same-height', 'Same Height for Each Layer', 'needs-two', size('h'), true),
    row('same-width', 'Same Width for Each Layer', 'needs-two', size('w'), true),
  ];
}
