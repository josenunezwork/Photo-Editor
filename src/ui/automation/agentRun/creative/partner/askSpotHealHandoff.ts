import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';

/** Tool selection grants no pixel authority; the person's canvas stroke does. */
export function armAskSpotHeal(command: PaletteCommand, returnToAsk: (command: Command) => void, cancelled: () => void = () => {}): (() => void) | null {
  const initial = useEditorStore.getState();
  if (!command.enabled || !initial.document) return null;
  const documentId = initial.document.id;
  const previousTool = initial.activeTool;
  initial.updateToolOptions({ healAutomatic: true, brushSize: 60, brushOpacity: 100, cloneSourceArmed: false });
  command.run();
  if (useEditorStore.getState().activeTool !== 'heal') return null;
  let active = true;
  const unsubscribe = useEditorStore.subscribe((current, previous) => {
    if (!active) return;
    if (current.document?.id !== documentId || current.activeTool !== 'heal') { active = false; unsubscribe(); cancelled(); return; }
    const newest = current.history.undoStack.at(-1);
    if (newest && newest !== previous.history.undoStack.at(-1) && newest.label === 'Healing brush') {
      active = false;
      unsubscribe();
      // The History publisher finishes its witness before focus and tool return.
      queueMicrotask(() => {
        const live = useEditorStore.getState();
        if (live.document?.id === documentId && live.activeTool === 'heal') {
          live.setActiveTool(previousTool === 'heal' ? 'move' : previousTool);
          returnToAsk(newest);
        }
      });
    }
  });
  return () => { active = false; unsubscribe(); };
}
