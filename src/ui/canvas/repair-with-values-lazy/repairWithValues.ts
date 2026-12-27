import { NothingToRepairError } from '@/lib/automation/recipe/commandValues/nothingToRepair';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { CleanPageMode } from '@/lib/pixelOps/pageClean';
import type { HidePrivateStyle } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import { RESTORE_FAULTS } from '@/lib/repairChoices';
import type { RestoreFaultId } from '@/lib/restoreOldPhoto/restoreTypes';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import type { RepairAnswer } from './repairAnswer';

export type RepairCommand = 'cables' | 'page' | 'portrait' | 'private' | 'restore' | 'specks';

/** The values were checked against `REPAIR_COMMAND_VALUES` before they come here. */
async function repair(command: RepairCommand, values: EditorCommandParameters, actions: CanvasActions, signal: AbortSignal): Promise<RepairAnswer> {
  const amount = (name: string) => values[name] as number, yes = (name: string) => values[name] === true;
  switch (command) {
    case 'cables': return (await import('./removeMarks')).removeCables(amount('amount'), signal);
    case 'specks': return (await import('./removeMarks')).cleanSpecks(amount('amount'), signal);
    case 'page': return (await import('./cleanPage')).cleanPage(values.look as CleanPageMode, yes('findCorners'), signal);
    case 'portrait': return (await import('./touchUpPortrait')).touchUpPortrait(actions, { spots: amount('spots'), shine: amount('shine') }, signal);
    case 'private': return (await import('./hidePrivate')).hidePrivate(
      actions, { style: values.style as HidePrivateStyle, face: yes('faces'), plate: yes('plates'), text: yes('writing'), unsure: yes('unsure') }, signal);
    case 'restore': return (await import('./restorePhoto')).restorePhoto(
      Object.fromEntries(RESTORE_FAULTS.map((id) => [id, typeof values[id] === 'number' ? values[id] : yes(id) ? 100 : 0])) as Record<RestoreFaultId, number>, yes('unsure'), signal);
  }
}

/** Runs one of the windows that find and repair without its window. Gives the receipt of the one step it made, or says why there is none. */
export async function repairWithValues(command: RepairCommand, values: EditorCommandParameters, actions: CanvasActions | null): Promise<unknown> {
  const before = useEditorStore.getState().document, stop = new AbortController();
  if (!before) return { code: 'run-document-missing', reason: 'Open a photo first.', status: 'no-op' };
  if (!actions) return { code: 'run-canvas-unavailable', reason: 'The canvas is not ready yet. Try again in a moment.', status: 'no-op' };
  try {
    const answer = await repair(command, values, actions, stop.signal);
    if (answer.kind === 'refused') return { code: 'run-no-op', reason: answer.reason, status: 'no-op' };
    if (answer.kind === 'nothing') throw new NothingToRepairError({ status: 'nothing-done', found: answer.found, reason: answer.reason, ...answer.details });
    return {
      ...answer.details, found: answer.found, sideEffect: 'document', status: 'applied',
      documentRevisionBefore: before.revision, documentRevisionAfter: useEditorStore.getState().document?.revision ?? before.revision,
    };
  } finally {
    // Ends the workers that wait for more questions.
    stop.abort();
  }
}
