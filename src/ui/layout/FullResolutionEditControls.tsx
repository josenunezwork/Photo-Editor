import type { ReactNode, SyntheticEvent } from 'react';

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

const controlKeys = new Set([
  ' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown', 'Delete', 'Backspace', 'F2', 'F10', 'ContextMenu',
]);

function editBlockReason(): string | null {
  return fullResolutionBlockReason(useEditorStore.getState().document?.id);
}

/** Keeps the document controls read-only while the compositor displays the preview. */
export function FullResolutionEditControls({ children }: { children: ReactNode }) {
  const actions = useOptionalCanvasActions();
  const refuse = (event: SyntheticEvent) => {
    const reason = editBlockReason();
    if (!reason) return;
    event.preventDefault();
    event.stopPropagation();
    actions?.showToast(reason, 'info');
  };

  return (
    <div
      className="contents"
      onChangeCapture={refuse}
      onClickCapture={refuse}
      onContextMenuCapture={refuse}
      onDragStartCapture={refuse}
      onDropCapture={refuse}
      onKeyDownCapture={(event) => { if (controlKeys.has(event.key)) refuse(event); }}
      onPointerDownCapture={(event) => {
        // Sliders, scrubs and label scrubs can start a mutation on press. Ordinary buttons
        // report on click so a press and its click share one notice.
        if (event.target instanceof Element && event.target.closest('[role="slider"], [role="spinbutton"], input[type="range"], [data-scrub-label]')) refuse(event);
        else if (editBlockReason()) event.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}
