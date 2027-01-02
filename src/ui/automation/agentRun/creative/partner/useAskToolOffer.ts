import { useEffect, useRef } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { askEditorCommands } from '@/lib/command/askEditorCommands';
import { isPhotoBackdropRequest } from '@/lib/command/recentToolWords';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { namedLayerCommands, readLayerCommandId } from '@/lib/command/layerNames';
import { readNamedTakeBack } from '@/lib/command/steps/namedTakeBack';
import { readTextLayerEdits } from '@/lib/command/values/textLayerWishes';
import { forgetOfferedCommand, lastCommand, rememberOfferedCommand, type PressedCommand } from '@/lib/command/commandFollowUp';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from './askCopy';
import { askToolsFor, readAskToolOffer, type AskToolOffer } from './askEnginePrompt';
import { ASK_UNREADABLE_REPLY } from './askUnreadWords';
import type { AskExperienceProps } from './askPresentationTypes';

/** True when the open document has a text or named layer that handles `text` on device, so a paired image engine must not take it. */
export function hasNamedLayerAskOffer(document: Document | null, commands: readonly PaletteCommand[], text: string): boolean {
  if (!document) return false;
  if (readTextLayerEdits(document, text).length > 0) return true;
  if (namedLayerCommands(commands, document, text, sentence => askEditorCommands(commands, sentence, true, null)).length > 0) return true;
  const last = lastCommand();
  if (!last) return false;
  const { commandId, layerId } = readLayerCommandId(last.id);
  if (layerId === null && commandId !== 'editor.layer.add-text-layer' && commandId !== 'editor.layer.change-text') return false;
  const offer = readAskToolOffer(commands, [text], text, false, last);
  return offer.followsUp === true && offer.commands.some(command => readLayerCommandId(command.id).layerId !== null);
}

let lastRead: Readonly<{ commands: readonly PaletteCommand[]; text: string; comesFirst: boolean }> | null = null;
/** A free tool or window of this app comes close to the wish, so it is shown before the engine's Send card. Read on every keystroke, so the last answer is kept. */
export function hasFreeToolBeforeCard(commands: readonly PaletteCommand[], text: string): boolean {
  if (lastRead?.commands !== commands || lastRead.text !== text) {
    const { nearest, commands: found } = readAskToolOffer(commands, [text], text, false, null);
    lastRead = { commands, text, comesFirst: nearest === true || found[0]?.opensWindow === true };
  }
  return lastRead.comesFirst;
}

/** The tools that only come closest, or a window: they stand before the paid way, under a line that says they are free. */
export function readFreeTools(offer: AskToolOffer | null, commands: readonly PaletteCommand[]) {
  const areNearest = offer?.nearest === true, opensWindow = commands[0]?.opensWindow === true, areFree = areNearest || opensWindow;
  return { areNearest, opensWindow, areFree, line: offer?.numbered ? ASK_COPY.editorToolsInOrder : areFree ? ASK_COPY.freeTools(commands.length) : ASK_COPY.editorTools };
}

/** Null where a plan with the image engine names no tool: the ones that come closest are then looked for as for any other wish. */
export function retouchOrFallbackTools(commands: readonly PaletteCommand[], words: string, message: string, isRetouch: boolean): readonly PaletteCommand[] | null {
  const tools = askToolsFor(commands, words, message);
  return !isRetouch && tools.length === 0 ? null : tools;
}

/** Ask has made nothing to undo: the session says so in its hint, or the host at once, on the message itself. */
export function hasNothingOfAsksToUndo(view: AskExperienceProps['view'], reply: string | null | undefined): boolean {
  return view.reply?.kind === 'hint' && view.reply.reason === 'nothing-to-undo' || reply === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo || reply === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.leftAsIs;
}

/** "Put the stranger back" names a step. Where none answers to the name, Undo would take back another one. */
export function withoutOtherUndo<T extends AskToolOffer | null>(offer: T, words: string): T {
  if (!offer?.commands.some(command => UNDO.test(command.id)) || !readNamedTakeBack(words)) return offer;
  return { ...offer, commands: offer.commands.filter(command => !UNDO.test(command.id)) };
}
const UNDO = /^editor\.edit\.(?:undo|step-back\w*)$/u;

/** Buttons that account for every part of the sentence answer it; only without them (null) does Ask ask back. */
export function offerThatAnswersAll(view: AskExperienceProps['view'], reply: string | null | undefined, commands: readonly PaletteCommand[], words: string, last: PressedCommand | null): AskToolOffer | null {
  const asksBack = view.decision?.kind === 'clarification';
  const notUnderstood = view.reply?.kind === 'hint' && view.reply.text === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood
    || reply === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood
    || reply === ASK_UNREADABLE_REPLY;
  const needsArea = view.refusal === 'needs-target' || view.reply?.kind === 'hint' && view.reply.reason === 'needs-area';
  // A command pressed here or in a menu may have made something to undo.
  const nothingOfAsks = hasNothingOfAsksToUndo(view, reply);
  if (view.currentDraft || view.decision?.kind === 'constraint' || !(nothingOfAsks || notUnderstood || view.refusal !== null || asksBack || needsArea || reply === ASK_COPY.photoEditsOnly)) return null;
  const offer = withoutOtherUndo(readAskToolOffer(commands, [words], words, false, last), words);
  if (offer.commands.some(command => command.opensWindow)) return offer;
  // With nothing to undo, a gray Undo button says less than Ask's own hint.
  if (nothingOfAsks) return offer.complete && offer.commands.some(command => command.enabled) ? offer : null;
  if (needsArea && (
    offer.complete && offer.commands.some(command => readLayerCommandId(command.id).layerId !== null || command.id === 'editor.edit.hide-private-details' || command.id === 'editor.image.sky')
    || isPhotoBackdropRequest(stripConversationalEdgesV1(words)) && offer.commands.some(command => command.id === 'editor.select.replace-background')
  )) return offer;
  return offer.commands.length > 0 && (offer.followsUp || offer.complete && (notUnderstood || view.refusal === 'needs-clarification' || asksBack)) ? offer : null;
}

/** When the person asks to put another photo behind the subject and exactly one other photo is open, offer it by name. */
function withPhotoBackdropOffer(offer: AskToolOffer | null, singleOther: { readonly id: string; readonly name: string } | null): AskToolOffer | null {
  if (!offer || !singleOther) return offer;
  let changed = false;
  const commands = offer.commands.map(command => {
    if (command.id !== 'editor.select.replace-background') return command;
    const said = offer.words.get(command.id) ?? '';
    if (!isPhotoBackdropRequest(stripConversationalEdgesV1(said))) return command;
    changed = true;
    return { ...command, title: `Replace Background with ${singleOther.name}` };
  });
  return changed ? { ...offer, commands } : offer;
}

/**
 * The buttons under a message. Pressing the first of two changes the photo and Ask takes it up afresh, without its reply
 * (`takenUp`); the buttons then stay for the second press, as the menus have them now: enabled or not, under present titles.
 */
export function useAskToolOffer(read: AskToolOffer | null, messageId: string | undefined, takenUp: boolean, commands: readonly PaletteCommand[], suppressOfferRef?: Readonly<{ current: boolean }>): Readonly<{ offer: AskToolOffer | null; held: boolean }> {
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const tabs = useDocumentTabsStore(state => state.tabs);
  const otherTabs = tabs.filter(({ id, session }) => id !== activeTabId && session?.document);
  const singleOther = otherTabs.length === 1 ? { id: otherTabs[0]!.id, name: otherTabs[0]!.displayTitle ?? otherTabs[0]!.title } : null;
  useEffect(() => {
    if (messageId === undefined || suppressOfferRef?.current) shown.current = null;
    if (read?.takesAway) forgetOfferedCommand(read.takesAway);
    // While Ask still reads a message, the buttons of an earlier one stand under it.
    const [first] = read?.answersMessage ? read.commands : [], command = first && commands.find(({ id }) => id === readLayerCommandId(first.id).commandId);
    if (messageId !== undefined && command && !suppressOfferRef?.current) rememberOfferedCommand(`${useEditorStore.getState().document?.id ?? ''}:${messageId}`, readLayerCommandId(first!.id).layerId ? first! : command, read?.words.get(first!.id) ?? command.title);
  }, [read, messageId, commands, suppressOfferRef]);
  const shown = useRef<{ messageId: string | undefined; offer: AskToolOffer } | null>(null);
  const isSameMessage = messageId !== undefined && shown.current?.messageId === messageId;
  // A guess is made where nothing answered. After the first press, and after an Undo of it, the answer is still there, with the click that takes a thing out.
  const holds = isSameMessage && (read?.nearest ? takenUp || !shown.current?.offer.nearest : takenUp);
  if (read && read.commands.length > 0 && !(holds && read.nearest)) shown.current = { messageId, offer: read };
  else if (holds && shown.current) {
    const { offer } = shown.current;
    return { held: true, offer: withPhotoBackdropOffer({ ...offer, commands: [...offer.words].flatMap(([id, words]) =>
      // A button for a named layer is in no menu; its words are read again, for the layer as it is now.
      (readLayerCommandId(id).layerId === null ? commands : askToolsFor(commands, words, words)).find(command => command.id === id) ?? []) }, singleOther) };
  }
  return { held: false, offer: withPhotoBackdropOffer(read, singleOther) };
}
