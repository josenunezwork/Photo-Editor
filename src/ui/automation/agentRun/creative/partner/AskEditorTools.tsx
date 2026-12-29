import { Suspense, useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { readLayerCommandId } from '@/lib/command/layerNames';
import { isCableRemovalRequest } from '@/lib/command/cableRemovalRequest';
import { getProjectExportTwin, isProjectPageActive, isSwitchedProjectCommandTwin } from '@/lib/command/projectCommandTwins';
import { readProjectExportScope } from '@/lib/command/projectExportWish';
import { SPOT_HEAL_MAX_POINTS } from '@/lib/automation/generalImage/markedSpotHealContract';
import { rememberMadeStep, rememberPressedCommand } from '@/lib/command/commandFollowUp';
import { persistRecentCommands, loadRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { isPhotoBackdropRequest } from '@/lib/command/recentToolWords';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { hasCableProbe, openFindCablesIfFound, takeLastRemovedCablesCount, useFindCablesOpen } from '@/ui/canvas/findSpecksState';
import { requestPhotoBackdropStart } from '@/ui/canvas/hooks/useBackgroundReplacement';
export const cableRequestKeyFor = (eligible: boolean, words: string, key: string | undefined): string | undefined =>
  eligible && key && hasCableProbe() && isCableRemovalRequest(words) ? key : undefined;
import { useInspectorEffectUndo } from '@/ui/panels/adjust/useInspectorEffectUndo';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { armAskSpotHeal, type AskSpotDraftStatus } from './askSpotHealHandoff';
import { runWithValues, toolsWithValues, type AskTool } from './askToolValues';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import type { AskMessage } from './askPresentationTypes';
import { watchOpenPress } from './askPressWatch';
import { askTurnKey } from './askTurnFate';
import { readThingsToTakeOut } from '@/lib/command/thingsToTakeOut';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const AskTakeOutByClick = retryableSurface(async () => ({ default: (await import('./AskTakeOutByClick')).AskTakeOutByClick }), 'Click a thing to take it out', 'inline');
const TAKES_OUT = 'editor.edit.content-aware-fill';
const NOTHING_CHANGED = 'No photo has changed since an export. To send them all, say “export the photos”.';
const SELECT_FIRST = 'Select the photos first, then press Export in the bar that appears.';

export interface AskEditorToolsProps {
  readonly commands: readonly PaletteCommand[];
  readonly getCommands: () => readonly PaletteCommand[];
  readonly composerRef: RefObject<HTMLTextAreaElement>;
  readonly alternative: boolean;
  readonly introduced?: boolean;
  /** They come closest, or open a window: the line above them says what they cost. */
  readonly areFree?: boolean;
  /** The words each command answers, by its id: their figures go on its button, and the next message goes on from them. */
  readonly commandWords?: ReadonlyMap<string, string>;
  readonly numbered?: boolean;
  /** Parts of the request no command answers. */
  readonly missed?: readonly string[];
  /** The button to press two times, by its title. */
  readonly twice?: string;
  /** The message the buttons answer. */
  readonly messageKey?: string;
  /** The same message, for the record of what became of it. */
  readonly message?: Pick<AskMessage, 'id' | 'text'> | undefined;
  readonly spotRequestKey?: string;
  readonly cableRequestKey?: string;
  readonly onCableMissed?: (key: string | null) => void;
  readonly onSpotComplete?: () => void;
}

/** The human click invokes the same live menu closure as Search Commands. */
export function AskEditorTools({
  commands, getCommands, composerRef, alternative, introduced, areFree, spotRequestKey, cableRequestKey, onCableMissed, onSpotComplete, commandWords, numbered, twice, missed = [], messageKey, message,
}: AskEditorToolsProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const documentId = useEditorStore(state => state.document?.id ?? null);
  const layerId = useEditorStore(state => state.activeLayerId);
  const hasSelection = useEditorStore(state => Boolean(state.document?.selection?.bounds));
  const undo = useInspectorEffectUndo({ active: true, documentId, layerId, rootRef });
  const [receipt, setApplied] = useState<{ title: string; /** What was asked for; under the next message the line would answer that one. */ words?: string; /** The photo as the button for a named layer left it. */ onLayer: WeakRef<object> | null } | null>(null);
  // Undone or edited since, “Delete “Logo” applied” would no longer be true.
  const isReceiptCurrent = useEditorStore(state => !receipt?.onLayer || receipt.onLayer.deref() === state.document);
  const isOfThisMessage = !receipt?.words || !commandWords || [...commandWords.values()].includes(receipt.words);
  const applied = isReceiptCurrent && isOfThisMessage ? receipt : null;
  /** What the command did not take, still to be done by hand after it ran. */
  const [appliedNote, setAppliedNote] = useState<string | null>(null);
  /** An edit that took its time, so its Undo cannot be watched for at the press. */
  const [appliedLater, setAppliedLater] = useState<Command | null>(null);
  /** The selection made for the wish by its own button: History cannot join it with the edit, so the row says that it needs an Undo too. */
  const [selected, setSelected] = useState<{ command: Command; title: string } | null>(null);
  const isAboveSelection = useEditorStore(state => selected !== null && state.history.undoStack.at(-2) === selected.command);
  const [failed, setFailed] = useState(false);
  /** Why the project's Export did not open its window: never a window with other photos than were asked for. */
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [spotDraft, setSpotDraft] = useState<AskSpotDraftStatus | null>(null);
  const [spotReceipt, setSpotReceipt] = useState<{ command: Command; count: number } | null>(null);
  const [cablePhase, setCablePhase] = useState<null | { kind: 'probing' } | { kind: 'found'; count: number } | { kind: 'cancelled' } | { kind: 'removed'; count: number; command: Command }>(null);
  const cablesOpen = useFindCablesOpen(), wasCablesOpenRef = useRef(false);
  const spotHandoff = useRef<ReturnType<typeof armAskSpotHeal>>(null);
  const newestCommand = useEditorStore(state => state.history.undoStack.at(-1));
  const spotUndoHeld = useHeldAfterSwap(spotDraft?.marked ? 'keep' : spotReceipt && newestCommand === spotReceipt.command ? 'undo' : null);
  const handledSpotRef = useRef<string | null>(null), handledCableRef = useRef<string | null>(null);
  const getCommandsRef = useRef(getCommands); getCommandsRef.current = getCommands;
  const spotCompleteRef = useRef(onSpotComplete); spotCompleteRef.current = onSpotComplete;
  const cableMissedRef = useRef(onCableMissed); cableMissedRef.current = onCableMissed;
  useEffect(() => {
    if (!spotRequestKey || handledSpotRef.current === spotRequestKey) return;
    const command = getCommandsRef.current().find(entry => entry.id === 'tool:heal' || entry.id === 'tool.heal');
    if (!command) return;
    const handoff = armAskSpotHeal(command, setSpotDraft, () => {
      handledSpotRef.current = spotRequestKey;
      setSpotDraft(null);
    });
    if (!handoff) return;
    spotHandoff.current = handoff;
    return () => {
      handoff.release();
      spotHandoff.current = null;
      setSpotDraft(null);
    };
  }, [spotRequestKey]);
  useEffect(() => {
    if (!cableRequestKey) { setCablePhase(null); cableMissedRef.current?.(null); return; }
    if (handledCableRef.current === cableRequestKey) return;
    setCablePhase({ kind: 'probing' });
    const controller = new AbortController();
    void openFindCablesIfFound(controller.signal).then((count) => {
      if (controller.signal.aborted) return;
      handledCableRef.current = cableRequestKey;
      setCablePhase(count > 0 ? { kind: 'found', count } : null);
      cableMissedRef.current?.(count > 0 ? null : cableRequestKey);
    });
    return () => controller.abort();
  }, [cableRequestKey]);
  useEffect(() => {
    const wasOpen = wasCablesOpenRef.current;
    wasCablesOpenRef.current = cablesOpen;
    if (!wasOpen || cablesOpen || (cablePhase?.kind !== 'found' && cablePhase?.kind !== 'cancelled')) return;
    const removed = takeLastRemovedCablesCount(), topCommand = useEditorStore.getState().history.undoStack.at(-1);
    if (removed && topCommand) { if (message) rememberMadeStep(topCommand, message.text, { turnKey: askTurnKey(message), wishes: 1 }); setCablePhase({ kind: 'removed', count: removed, command: topCommand }); }
    else if (cablePhase.kind === 'found') setCablePhase({ kind: 'cancelled' });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the window's closing decides when; the message is the one it was opened for.
  }, [cablesOpen, cablePhase]);
  const run = ({ command: { id, title }, values }: AskTool, wish: string | undefined) => {
    const { commandId, layerId: named } = readLayerCommandId(id);
    const twin = isProjectPageActive() && isSwitchedProjectCommandTwin({ id: commandId }) ? getProjectExportTwin() : null;
    if (twin) {
      const scope = readProjectExportScope(commandWords?.get(id) ?? wish ?? '');
      const note = scope === 'chosen' ? SELECT_FIRST : scope === 'changed' && twin.changedCount === 0 ? NOTHING_CHANGED : null;
      setExportNote(note);
      if (!note) twin.openExport(scope);
      return;
    }
    if (named) {
      // The menu's commands work on the active layer: it is chosen first, and the menu has read it before one runs.
      flushSync(() => useEditorStore.getState().setActiveLayer(named));
      if (useEditorStore.getState().activeLayerId !== named) return;
    }
    const command = getCommands().find(entry => entry.id === commandId);
    if (!command?.enabled) return;
    setFailed(false);
    setAppliedLater(null);
    setAppliedNote(values?.besideValues ? null : values?.note ?? null);
    const isBeside = commandWords !== undefined && !commandWords.has(id), words = commandWords?.get(id) ?? wish;
    // The selection or the crop beside a wish is a part of it: "a bit less" goes on from the wish.
    if (!isBeside) rememberPressedCommand(named ? { ...command, id } : command, words ?? command.title, answers);
    if (commandId === 'editor.select.replace-background' && words && isPhotoBackdropRequest(stripConversationalEdgesV1(words))) {
      requestPhotoBackdropStart(null);
    }
    persistRecentCommands(recentCommandsWith(loadRecentCommands(), commandId));
    try {
      let invoked = false, asyncResult = false;
      const invoke = () => {
        invoked = true;
        const newestBefore = useEditorStore.getState().history.undoStack.at(-1);
        const result = runWithValues(command, values, useEditorStore.getState().document);
        if (result instanceof Promise) {
          asyncResult = true;
          void result.then(() => {
            const newest = useEditorStore.getState().history.undoStack.at(-1);
            const afterAsync = useEditorStore.getState().document;
            if (values?.parameters && newest && newest !== newestBefore) {
              setApplied({ title, words, onLayer: named && afterAsync ? new WeakRef(afterAsync) : null });
              setAppliedLater(newest);
            }
            if (named) spotCompleteRef.current?.();
          }, () => {
            // The app cannot tell what stands before the backdrop: its own window asks the person for a click on it.
            if (values && commandId === 'editor.select.replace-background') void command.run(); else setFailed(true);
          });
        }
      };
      const before = useEditorStore.getState().document;
      const changed = undo.observeMutation(invoke, title);
      if (!invoked) invoke();
      // Showing and hiding are no Undo step, and still have to be said.
      const after = useEditorStore.getState().document;
      if (changed || named && after !== before) setApplied({ title, words, onLayer: named && after ? new WeakRef(after) : null });
      if (!isBeside) watchOpenPress(command.automation?.requiresInput === true, command.id.startsWith('tool'));
      const newest = useEditorStore.getState().history.undoStack.at(-1);
      if (isBeside && changed && newest) setSelected({ command: newest, title });
      // The person changed the photo from here, so the next sentence need not wait for Continue From This Photo.
      if (named && !asyncResult) spotCompleteRef.current?.();
      if (!command.opensWindow && !command.automation?.requiresInput && !command.managesFocusOnClose) composerRef.current?.focus({ preventScroll: true });
    } catch { setFailed(true); }
  };
  /** After an Undo: what the next one takes back, or nothing more. */
  const offerSelectionUndo = () => {
    const isNext = selected !== null && useEditorStore.getState().history.undoStack.at(-1) === selected.command;
    setAppliedNote(null);
    setApplied(isNext && applied ? { ...applied, title: selected.title, onLayer: null } : null);
    setAppliedLater(isNext ? selected.command : null);
  };
  const showCableProbing = cablePhase?.kind === 'probing';
  const showCableOpenNote = cablePhase?.kind === 'found' && cablesOpen;
  const showCableCancelled = cablePhase?.kind === 'cancelled' && !cablesOpen;
  const showCableReceipt = cablePhase?.kind === 'removed' && newestCommand === cablePhase.command;
  // Without a selection the fill has nothing to fill: a click on the thing says what is meant. It stays while the clicks go on.
  const takesOut = commands.find(command => command.id === TAKES_OUT && (command.enabled || !hasSelection)), takeOutWords = takesOut && (commandWords?.get(TAKES_OUT) ?? '');
  const isByClick = takesOut !== undefined && !hasSelection && documentId !== null && messageKey !== undefined;
  const thingsToTakeOut = isByClick ? readThingsToTakeOut(takeOutWords ?? '') ?? [''] : [];
  // Two buttons for the same words are a choice, not two wishes.
  const answers = message && { turnKey: askTurnKey(message), wishes: Math.max(1, new Set(commandWords?.values()).size + missed.length + Math.max(0, thingsToTakeOut.length - 1)) };
  const uniqueCommands = commands.filter((command, index) => {
    if (isByClick && (command.id === TAKES_OUT || /^(?:tool[:.](?:heal|clone|eraser)|editor\.select\.subject)$/u.test(command.id))) return false;
    if ((showCableProbing || cablesOpen || showCableReceipt) && command.id === 'editor.filter.find-cables-and-wires') return false;
    return commands.findIndex(other => other.title.trim().toLowerCase() === command.title.trim().toLowerCase()) === index;
  });
  const width = useEditorStore(state => state.document?.width), height = useEditorStore(state => state.document?.height), dpi = useEditorStore(state => state.document?.dpi);
  const { tools, note } = toolsWithValues(uniqueCommands, commandWords ? getCommands() : [], commandWords, width && height && dpi ? { width, height, dpi } : null, numbered);
  if (uniqueCommands.length === 0 && !isByClick && !applied && !failed && !spotDraft && !showCableProbing && !showCableOpenNote && !showCableCancelled && !showCableReceipt && !(spotReceipt && newestCommand === spotReceipt.command)) return null;
  return <div ref={rootRef} className="grid min-w-0 gap-2" data-ask-editor-tools="true">
    {showCableProbing ? <p role="status" className="text-[12px] leading-5 text-secondary" data-ask-cables-probing="true">Looking for cables and wires…</p> : null}
    {showCableOpenNote ? <p role="status" className="text-[12px] leading-5 text-primary" data-ask-cables-found={cablePhase.count}>
      {cablePhase.count === 1 ? 'Found 1 cable on the photo. Click it to leave it out, or press Remove.' : `Found ${cablePhase.count.toLocaleString('en-US')} cables on the photo. Click any to leave it out, or press Remove.`}
    </p> : null}
    {showCableCancelled ? <p role="status" className="text-[12px] leading-5 text-secondary" data-ask-cables-cancelled="true">No cables were removed.</p> : null}
    {showCableReceipt ? <p className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-secondary" data-ask-cables-removed={cablePhase.count}>
      {cablePhase.count === 1 ? 'Removed 1 cable.' : `Removed ${cablePhase.count.toLocaleString('en-US')} cables.`}
      <button type="button" className={ASK_CONTROL_CLASS} onClick={() => {
        if (openTextEditRefusesUndo()) return;
        if (useEditorStore.getState().history.undoStack.at(-1) === cablePhase.command) { useEditorStore.getState().undo(); spotCompleteRef.current?.(); }
        setCablePhase({ kind: 'cancelled' });
        composerRef.current?.focus({ preventScroll: true });
      }}>{ASK_COPY.undoKeep}</button>
    </p> : null}
    {isByClick ? <Suspense fallback={null}><AskTakeOutByClick key={messageKey} messageKey={messageKey} things={thingsToTakeOut} words={message?.text ?? takeOutWords ?? ''} answers={answers} onChanged={onSpotComplete} /></Suspense> : null}
    {spotDraft ? <>
      <p role="status" className="text-[12px] leading-5 text-primary">
        {spotDraft.marked === 0 ? ASK_COPY.clickSpot : spotDraft.marked === SPOT_HEAL_MAX_POINTS
          ? ASK_COPY.spotLimitReached(spotDraft.marked) : ASK_COPY.spotsMarked(spotDraft.marked)}
      </p>
      {spotDraft.refused > 0 ? <p role="alert" className="text-[12px] text-primary">{ASK_COPY.spotsRefused(spotDraft.refused)}</p> : null}
      {spotDraft.marked > 0 && !spotDraft.pending && !spotDraft.keepable && spotDraft.refused === 0
        ? <p className="text-[12px] text-secondary">{spotDraft.changed ? ASK_COPY.spotPreviewUnavailable : ASK_COPY.spotsUnchanged}</p> : null}
      <div className="flex min-w-0 flex-wrap gap-2">
        {spotDraft.marked > 0 ? <>
          <button type="button" className={ASK_PRIMARY_CLASS} disabled={!spotDraft.keepable} onClick={() => {
            const kept = spotHandoff.current?.keep();
            setFailed(!kept);
            if (!kept) return;
            if (message) rememberMadeStep(kept.command, message.text, { turnKey: askTurnKey(message), wishes: 1 });
            handledSpotRef.current = spotRequestKey ?? null;
            setSpotReceipt({ command: kept.command, count: kept.components.filter(component => component.status === 'changed').length });
            setSpotDraft(null);
            spotCompleteRef.current?.();
            composerRef.current?.focus({ preventScroll: true });
          }}>{ASK_COPY.keep}</button>
          <button type="button" className={ASK_CONTROL_CLASS} onClick={() => spotHandoff.current?.removeLast()}>{ASK_COPY.removeLastSpot}</button>
        </> : null}
        <button type="button" className={ASK_CONTROL_CLASS} onClick={() => {
          spotHandoff.current?.dismiss();
          composerRef.current?.focus({ preventScroll: true });
        }}>{ASK_COPY.discard}</button>
      </div>
    </> : uniqueCommands.length > 0 ? <>
      {!introduced && !showCableOpenNote && !showCableCancelled && !showCableProbing ? <p className="text-[12px] leading-5 text-secondary">{alternative ? ASK_COPY.editorToolsAlternative : areFree ? ASK_COPY.freeTools(tools.length) : numbered || tools[0]?.command.id !== uniqueCommands[0]?.id && tools[0]?.values?.parameters ? ASK_COPY.editorToolsInOrder
        : tools.length === 1 && (tools[0]!.values?.parameters || tools[0]!.values?.textPatch) ? ASK_COPY.editorToolAtOnce : ASK_COPY.editorTools}</p> : null}
      {note && !areFree ? <p className="text-[12px] leading-5 text-primary" data-ask-tool-note="true">{note}</p> : null}
      <div className="flex min-w-0 flex-wrap gap-2">
        {tools.map(({ command, values }, index) => {
          // A button just applied shows its own receipt below; repeating "It is … already." right above it sounds broken.
          const showDisabledReason = !command.enabled && Boolean(command.disabledReason)
            && !(applied !== null && applied.title === command.title && command.alreadySatisfied === true);
          return <div key={command.id} className="grid max-w-full gap-1">
            <button type="button" className={`${ASK_CONTROL_CLASS} max-w-full whitespace-normal break-words text-left`}
              data-ask-editor-command={command.id} disabled={!command.enabled} title={command.enabled ? undefined : command.disabledReason}
              aria-describedby={showDisabledReason ? `${command.id}-ask-reason` : undefined}
              onClick={() => run({ command, values }, commandWords?.get(uniqueCommands[0]!.id))}>{numbered ? <span className="mr-1.5 tabular-nums text-secondary">{index + 1}</span> : null}{command.title}{values?.label ? ` ${values.label}` : ''}{command.enabled && (command.opensWindow || command.automation?.requiresInput) && !values?.parameters && !values?.textPatch ? '…' : ''}</button>
            {showDisabledReason ? <p id={`${command.id}-ask-reason`} className="break-words text-[11px] leading-4 text-secondary">{command.disabledReason}</p> : null}
          </div>;
        })}
      </div>
      {twice ? <p className="text-[12px] leading-5 text-secondary">{ASK_COPY.pressTwice(twice)}</p> : null}
      {missed.length > 0 ? <p className="break-words text-[12px] leading-5 text-secondary" data-ask-left-out="true">{ASK_COPY.partLeftOut(missed)}</p> : null}
    </> : null}
    {spotReceipt && newestCommand === spotReceipt.command ? <p className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-secondary">
      {ASK_COPY.spotsRepaired(spotReceipt.count)}
      <button type="button" className={ASK_CONTROL_CLASS} {...busyRefusal(spotUndoHeld, () => {
        if (openTextEditRefusesUndo()) return;
        if (useEditorStore.getState().history.undoStack.at(-1) === spotReceipt.command) {
          useEditorStore.getState().undo();
          spotCompleteRef.current?.();
        }
        setSpotReceipt(null);
        composerRef.current?.focus({ preventScroll: true });
      })}>{ASK_COPY.undoKeep}</button>
    </p> : null}
    {applied ? <p className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-secondary" data-ask-tool-receipt="true">
      {ASK_COPY.editorToolApplied(applied.title)}{appliedNote ? ` ${appliedNote}` : ''}{isAboveSelection ? ` ${ASK_COPY.selectionNeedsOneMoreUndo}` : ''}
      {undo.offerLabel !== null ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { if (openTextEditRefusesUndo()) return; undo.undo(); if (applied.onLayer) spotCompleteRef.current?.(); offerSelectionUndo(); composerRef.current?.focus({ preventScroll: true }); }}>{ASK_COPY.undoKeep}</button>
        : appliedLater && newestCommand === appliedLater ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => {
          if (openTextEditRefusesUndo()) return;
          if (useEditorStore.getState().history.undoStack.at(-1) === appliedLater) useEditorStore.getState().undo();
          offerSelectionUndo(); composerRef.current?.focus({ preventScroll: true });
        }}>{ASK_COPY.undoKeep}</button> : null}
    </p> : null}
    {exportNote ? <p role="status" className="text-[12px] text-primary">{exportNote}</p> : null}
    {failed ? <p role="alert" className="text-[12px] text-primary">{ASK_COPY.failedAction}</p> : null}
  </div>;
}
