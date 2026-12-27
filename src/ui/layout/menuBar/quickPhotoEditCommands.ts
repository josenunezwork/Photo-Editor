import { editorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { admitQuickPhotoEditDocument, QUICK_PHOTO_EDITS } from '@/lib/command/quickPhotoEditCatalog';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

/**
 * Measured one-step photo edits for Search Commands and automation: each runs Ask's own quick-edit
 * code on demand, without loading it at start-up.
 */
export function quickPhotoEditCommands(actions: CanvasActions | null): PaletteCommand[] {
  const { document } = useEditorStore.getState();
  const admission = admitQuickPhotoEditDocument(document);
  const disabledReason = admission.ok ? null : admission.reason.replace(/\.$/, '');
  return QUICK_PHOTO_EDITS.map(({ id, title }) => {
    const automation = editorCommandAutomationMeta('Image', title, {
      id,
      requiresInput: false,
      sideEffect: 'reversible-edit',
    });
    return {
      automation,
      id,
      title,
      group: 'Image',
      enabled: disabledReason === null,
      ...(disabledReason === null ? {} : { disabledReason }),
      run: () => {
        if (!inlineTextDraftAdmission(actions).admitEdit()) {
          return { status: 'no-op', code: 'run-no-op', reason: textPlacementCopy.finishCanvasDraft } as const;
        }
        return import('@/ui/canvas/quickPhotoEdit').then(
          ({ runQuickPhotoEdit }) => runQuickPhotoEdit(id, actions),
          () => {
            const reason = `${title} did not load. Check your connection, then try again.`;
            actions?.showToast(reason, 'error');
            return { status: 'no-op', code: 'run-no-op', reason } as const;
          },
        );
      },
    };
  });
}
