import type { DocumentCommitWitness } from '@/state/editorStore';
import { commandPublishedForWitness, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { undoableNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import { undoNotificationAction } from './documentEditNotifications';

const OTHER_VERSION = 'Other version';

/** A step that was made two ways: what the notice says, and what lays each way on the photo as a step of its own. */
export interface StepVersions {
  readonly message: string;
  /** Makes the step again, the shown way first. Null when it cannot be made; the photo is then as it was. */
  readonly lay: readonly [() => Promise<Command | null>, () => Promise<Command | null>];
}

/**
 * The notice of a finished step with Undo and "Other version". The other one takes the first one's place in History: the
 * step is undone and made the other way, so that one Undo takes it back however often they were changed about.
 */
export function offerOtherVersion(notify: ShowNotification | undefined, witness: DocumentCommitWitness | null, versions: StepVersions): void {
  const command = commandPublishedForWitness(witness);
  if (command) offer(notify, command, versions);
}

function offer(notify: ShowNotification | undefined, command: Command, { message, lay: [shown, other] }: StepVersions): void {
  const { document, documentReplacementEpoch, history } = useEditorStore.getState();
  if (!notify || !document || history.undoStack.at(-1) !== command) return;
  const undo = undoNotificationAction(document, documentReplacementEpoch, command);
  const change = async (): Promise<void> => {
    undo.run();
    // Undo keeps still while something else is being done, and once a later step lies over this one.
    if (useEditorStore.getState().history.redoStack.at(-1) !== command) return;
    const made = await other().catch(() => null);
    if (made) offer(notify, made, { message, lay: [other, shown] });
    else if (useEditorStore.getState().history.redoStack.at(-1) === command) useEditorStore.getState().redo();
  };
  notify(message, 'success', { ...undo, second: { label: OTHER_VERSION, run: () => { void change(); } } }, undefined, undoableNotificationPolicy(document.id, command));
}
