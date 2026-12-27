import { useEffect, useRef } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { readLayerCommandId } from '@/lib/command/layerNames';
import { forgetOfferedCommand, rememberOfferedCommand, type PressedCommand } from '@/lib/command/commandFollowUp';
import { useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from './askCopy';
import { askToolsFor, readAskToolOffer, type AskToolOffer } from './askEnginePrompt';
import type { AskExperienceProps } from './askPresentationTypes';

/** Ask has made nothing to undo: the session says so in its hint, or the host at once, on the message itself. */
export function hasNothingOfAsksToUndo(view: AskExperienceProps['view'], reply: string | null | undefined): boolean {
  return view.reply?.kind === 'hint' && view.reply.reason === 'nothing-to-undo' || reply === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo;
}

/** Buttons that account for every part of the sentence answer it; only without them (null) does Ask ask back. */
export function offerThatAnswersAll(view: AskExperienceProps['view'], reply: string | null | undefined, commands: readonly PaletteCommand[], words: string, last: PressedCommand | null): AskToolOffer | null {
  const asksBack = view.decision?.kind === 'clarification';
  // A command pressed here or in a menu may have made something to undo.
  const nothingOfAsks = hasNothingOfAsksToUndo(view, reply);
  if (view.currentDraft || view.decision?.kind === 'constraint' || !(nothingOfAsks || view.refusal !== null || asksBack || reply === ASK_COPY.photoEditsOnly)) return null;
  const offer = readAskToolOffer(commands, [words], words, false, last);
  // With nothing to undo, a gray Undo button says less than Ask's own hint.
  if (nothingOfAsks) return offer.complete && offer.commands.some(command => command.enabled) ? offer : null;
  return offer.commands.length > 0 && (offer.followsUp || offer.complete && (view.refusal === 'needs-clarification' || asksBack)) ? offer : null;
}

/**
 * The buttons under a message. Pressing the first of two changes the photo and Ask takes it up afresh, without its reply
 * (`takenUp`); the buttons then stay for the second press, as the menus have them now: enabled or not, under present titles.
 */
export function useAskToolOffer(read: AskToolOffer | null, messageId: string | undefined, takenUp: boolean, commands: readonly PaletteCommand[]): Readonly<{ offer: AskToolOffer | null; held: boolean }> {
  useEffect(() => {
    if (read?.takesAway) forgetOfferedCommand(read.takesAway);
    // While Ask still reads a message, the buttons of an earlier one stand under it.
    const [first] = read?.answersMessage ? read.commands : [], command = first && commands.find(({ id }) => id === readLayerCommandId(first.id).commandId);
    if (messageId !== undefined && command) rememberOfferedCommand(`${useEditorStore.getState().document?.id ?? ''}:${messageId}`, command, read?.words.get(first!.id) ?? command.title);
  }, [read, messageId, commands]);
  const shown = useRef<{ messageId: string | undefined; offer: AskToolOffer } | null>(null);
  if (read && read.commands.length > 0) shown.current = { messageId, offer: read };
  else if (takenUp && messageId !== undefined && shown.current?.messageId === messageId) {
    const { offer } = shown.current;
    return { held: true, offer: { ...offer, commands: [...offer.words].flatMap(([id, words]) =>
      // A button for a named layer is in no menu; its words are read again, for the layer as it is now.
      (readLayerCommandId(id).layerId === null ? commands : askToolsFor(commands, words, words)).find(command => command.id === id) ?? []) } };
  }
  return { held: false, offer: read };
}
