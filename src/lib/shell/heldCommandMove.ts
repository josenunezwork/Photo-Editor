import type { ToolId } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

import { hasLiveCanvasDraft } from './canvasDraftUndo';
import { shortcutPlatform } from './shortcutLabels';

/** Tools where Command (Ctrl off the Mac) with a press means Move, as in Photoshop. The others use the key themselves, or need no Move. */
const LENDS_TO_MOVE: ReadonlySet<ToolId> = new Set<ToolId>([
  'marquee', 'lasso', 'magneticLasso', 'wand', 'quickSelect', 'brush', 'pencil', 'eraser', 'bucket', 'gradient',
  'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify',
]);

let lent: ToolId | null = null;

/** Whether Move is in hand only for as long as Command holds it there. */
export const moveIsLent = (): boolean => lent !== null;

/**
 * Command held while pressing on the photo moves the layer, or the selected pixels, and the tool in hand comes back on
 * release. With Option as well it copies; off the Mac that chord sizes the brush. The tool changes at the press, not at the key: Cmd+Z must not flash Move, and with the Brush the press used
 * to leave a stroke. Returns the function that stops listening.
 */
export function listenForHeldCommandMove(): () => void {
  let spaceHeld = false;
  const onKeyDown = (event: KeyboardEvent) => { if (event.code === 'Space') spaceHeld = true; };
  // A Mac sends no keyup for Space let go under Command, so the end of Command ends it too.
  const onKeyUp = (event: KeyboardEvent) => { if (event.code === 'Space' || event.key === 'Meta') spaceHeld = false; };
  const onPointerDown = (event: PointerEvent) => {
    const { activeTool, quickMaskActive, document, setActiveTool } = useEditorStore.getState();
    const mac = shortcutPlatform() === 'mac';
    const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey;
    if (lent || !document || !command || (event.altKey && !mac) || event.button !== 0 || event.pointerType === 'touch' || spaceHeld
      || quickMaskActive || !LENDS_TO_MOVE.has(activeTool) || hasLiveCanvasDraft()
      || !(event.target instanceof Element) || !event.target.closest('#canvas-workspace')
      || event.target.closest('button, input, [role="dialog"], [role="menu"], [role="toolbar"]')) return;
    lent = activeTool;
    setActiveTool('move');
  };
  const giveBack = () => {
    // After the canvas has taken the release.
    if (lent) window.setTimeout(() => {
      const tool = lent;
      lent = null;
      const { activeTool, setActiveTool } = useEditorStore.getState();
      if (tool && activeTool === 'move') setActiveTool(tool);
    }, 0);
  };
  const forget = () => { spaceHeld = false; giveBack(); };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointerup', giveBack, true);
  window.addEventListener('pointercancel', giveBack, true);
  window.addEventListener('blur', forget);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointerup', giveBack, true);
    window.removeEventListener('pointercancel', giveBack, true);
    window.removeEventListener('blur', forget);
  };
}
