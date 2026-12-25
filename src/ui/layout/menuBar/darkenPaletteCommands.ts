import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';

const SIDES = [
  { side: 'top', title: 'Darken the Top' },
  { side: 'bottom', title: 'Darken the Bottom' },
  { side: 'left', title: 'Darken the Left Side' },
  { side: 'right', title: 'Darken the Right Side' },
] as const;
const PAINTED = [
  { mode: 'burn', title: 'Darken by Painting' },
  { mode: 'dodge', title: 'Lighten by Painting' },
] as const;
const NO_PHOTO = 'Place a photo first';

/** Dark or light in one part of the photo, for Search Commands: a side fades to dark in one step, any other part is painted. */
export function darkenPaletteCommands(actions: CanvasActions | null): PaletteCommand[] {
  const { document, setActiveTool, updateToolOptions } = useEditorStore.getState();
  const row = (id: string, title: string, group: string, disabledReason: string | null, run: () => void): PaletteCommand =>
    ({ id: 'human:' + id, title, group, humanOnly: true, run, enabled: disabledReason === null, ...(disabledReason === null ? {} : { disabledReason }) });
  const closed = document ? null : menuCommandsCopy.openOrCreateDocument;
  const photoless = closed ?? (document?.layers.some(({ type, visible }) => type === 'raster' && visible) ? null : NO_PHOTO);
  return [
    ...SIDES.map(({ side, title }) => ({
      ...row('darken:' + side, title, 'Image', photoless, () => inlineTextDraftAdmission(actions).runEdit(() => {
        void import('@/state/darkenSide').then(({ darkenSide }) => { if (!darkenSide(side, title)) actions?.showToast(NO_PHOTO, 'refused'); }).catch(() => undefined);
      })), managesFocusOnClose: true,
    })),
    ...PAINTED.map(({ mode, title }) => row('paint:' + mode, title, 'Tool Options', closed, () => {
      setActiveTool('dodgeBurn');
      updateToolOptions({ dodgeBurnMode: mode });
    })),
  ];
}
