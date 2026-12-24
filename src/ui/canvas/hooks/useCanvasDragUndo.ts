import { useEffect, useRef, type RefObject } from 'react';

import { refreshCanvasDraftLabels, registerCanvasDrag } from '@/lib/shell/canvasDraftUndo';
import { useEditorStore } from '@/state/editorStore';
import { isCanvasToolTarget } from './useCanvasPointerBoundary';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

interface CanvasPress {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly target: Element;
  readonly draft: unknown;
  /** The newest edit when the press began. One made since, by the press or by a key, is newer than the drag. */
  readonly lastEdit: unknown;
}

interface CanvasDragUndoPorts {
  readonly containerRef: RefObject<HTMLElement | null>;
  /** The tools' unfinished draft. A press that changed it is that draft's own drag. */
  readonly readDraft: () => { readonly label: string } | null;
  readonly draftIdentity: () => unknown;
  /** True when a press that left the draft alone still belongs to it, as between two path points. */
  readonly draftOwnsPress: () => boolean;
  readonly dropDraftDrag: () => void;
}

/**
 * The one place that knows a pointer is pressed on the canvas, for Undo. It listens to the press itself, not to
 * the tools, so a new tool or on-canvas box is covered by default: Undo sends it the `pointercancel` the browser
 * would send, which every gesture must already answer by leaving nothing behind.
 */
export function useCanvasDragUndo(ports: CanvasDragUndoPorts): void {
  const live = useRef(ports);
  live.current = ports;

  useEffect(() => {
    const container = ports.containerRef.current;
    if (!container) return;
    let press = null as CanvasPress | null;
    let dropped = null as number | null;
    const lastEdit = () => useEditorStore.getState().history.undoStack.at(-1);

    const end = () => {
      if (!press) return;
      press = null;
      refreshCanvasDraftLabels();
    };
    const onDown = (event: PointerEvent) => {
      dropped = null;
      const { target } = event;
      // A field or slider over the canvas edits as it moves and has its own Undo.
      if (!(target instanceof Element) || target.closest('input, textarea, select, [contenteditable="true"]')) return;
      press = {
        pointerId: event.pointerId, pointerType: event.pointerType, target,
        draft: live.current.draftIdentity(), lastEdit: lastEdit(),
      };
    };
    // The button is still down after a drop. What is left of that press belongs to nobody.
    const onLeftover = (event: PointerEvent) => {
      if (event.type === 'pointermove' && event.buttons === 0) { dropped = null; end(); return; }
      if (dropped !== event.pointerId) return;
      event.stopPropagation();
      if (event.type === 'pointerup') dropped = null;
    };
    const onEnd = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !container.contains(event.target)) dropped = null;
      if (press?.pointerId === event.pointerId) end();
    };
    const onBlur = () => { dropped = null; end(); };
    // The menu can only be opened mid-drag from the keyboard or with a second pointer.
    const onOther = () => { if (press) refreshCanvasDraftLabels(); };

    container.addEventListener('pointerdown', onDown, true);
    container.addEventListener('pointermove', onLeftover, true);
    container.addEventListener('pointerup', onLeftover, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    window.addEventListener('blur', onBlur);
    const removeOther = addCanvasKeyListener(window, 'keydown', onOther, {
      capture: true, runsBehindHub: 'renames the Undo row during a drag; changes nothing',
    });
    const release = registerCanvasDrag({
      label: () => {
        if (!press || lastEdit() !== press.lastEdit) return null;
        return live.current.draftIdentity() !== press.draft ? live.current.readDraft()?.label ?? 'Drag' : 'Drag';
      },
      drop: () => {
        const held = press;
        if (!held) return;
        press = null;
        const identity = live.current.draftIdentity();
        if (identity && (identity !== held.draft
          || (live.current.draftOwnsPress() && isCanvasToolTarget({ target: held.target, currentTarget: container })))) {
          live.current.dropDraftDrag();
          return;
        }
        held.target.dispatchEvent(new PointerEvent('pointercancel', {
          bubbles: true, cancelable: false, pointerId: held.pointerId, pointerType: held.pointerType,
        }));
        dropped = held.pointerId;
      },
    });
    return () => {
      release();
      container.removeEventListener('pointerdown', onDown, true);
      container.removeEventListener('pointermove', onLeftover, true);
      container.removeEventListener('pointerup', onLeftover, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      window.removeEventListener('blur', onBlur);
      removeOther();
    };
  }, [ports.containerRef]);
}
