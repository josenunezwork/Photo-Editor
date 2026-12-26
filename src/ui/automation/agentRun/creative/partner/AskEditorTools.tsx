import { useEffect, useRef, useState, type RefObject } from 'react';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { SPOT_HEAL_MAX_POINTS } from '@/lib/automation/generalImage/markedSpotHealContract';
import { persistRecentCommands, loadRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { hasCableProbe, openFindCablesIfFound, takeLastRemovedCablesCount, useFindCablesOpen } from '@/ui/canvas/findCablesState';
export { hasCableProbe };
import { useInspectorEffectUndo } from '@/ui/panels/adjust/useInspectorEffectUndo';
import { armAskSpotHeal, type AskSpotDraftStatus } from './askSpotHealHandoff';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';

export interface AskEditorToolsProps {
  readonly commands: readonly PaletteCommand[];
  readonly getCommands: () => readonly PaletteCommand[];
  readonly composerRef: RefObject<HTMLTextAreaElement>;
  readonly alternative: boolean;
  readonly introduced?: boolean;
  readonly spotRequestKey?: string;
  readonly cableRequestKey?: string;
  readonly onCableMissed?: (key: string | null) => void;
  readonly onSpotComplete?: () => void;
}

/** The human click invokes the same live menu closure as Search Commands. */
export function AskEditorTools({
  commands, getCommands, composerRef, alternative, introduced, spotRequestKey, cableRequestKey, onCableMissed, onSpotComplete,
}: AskEditorToolsProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const documentId = useEditorStore(state => state.document?.id ?? null);
  const layerId = useEditorStore(state => state.activeLayerId);
  const undo = useInspectorEffectUndo({ active: true, documentId, layerId, rootRef });
  const [applied, setApplied] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [spotDraft, setSpotDraft] = useState<AskSpotDraftStatus | null>(null);
  const [spotReceipt, setSpotReceipt] = useState<{ command: Command; count: number } | null>(null);
  const [cableState, setCableState] = useState<'idle' | 'probing' | 'found' | 'cancelled'>('idle');
  const [cableFoundCount, setCableFoundCount] = useState<number | null>(null);
  const [cableReceipt, setCableReceipt] = useState<{ command: Command; count: number } | null>(null);
  const cablesOpen = useFindCablesOpen();
  const wasCablesOpenRef = useRef(false);
  const spotHandoff = useRef<ReturnType<typeof armAskSpotHeal>>(null);
  const newestCommand = useEditorStore(state => state.history.undoStack.at(-1));
  const handledSpotRef = useRef<string | null>(null);
  const handledCableRef = useRef<string | null>(null);
  const getCommandsRef = useRef(getCommands);
  getCommandsRef.current = getCommands;
  const spotCompleteRef = useRef(onSpotComplete);
  spotCompleteRef.current = onSpotComplete;
  const cableMissedRef = useRef(onCableMissed);
  cableMissedRef.current = onCableMissed;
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
    if (!cableRequestKey) {
      setCableState('idle');
      setCableFoundCount(null);
      setCableReceipt(null);
      cableMissedRef.current?.(null);
      return;
    }
    if (handledCableRef.current === cableRequestKey) return;
    setCableReceipt(null);
    setCableFoundCount(null);
    setCableState('probing');
    const controller = new AbortController();
    void openFindCablesIfFound(controller.signal).then((count) => {
      if (controller.signal.aborted) return;
      handledCableRef.current = cableRequestKey;
      if (count > 0) {
        setCableFoundCount(count);
        setCableState('found');
        cableMissedRef.current?.(null);
      } else {
        setCableFoundCount(null);
        setCableState('idle');
        cableMissedRef.current?.(cableRequestKey);
      }
    });
    return () => controller.abort();
  }, [cableRequestKey]);
  // When Find Cables closes after Ask opened it (or after reopening from Ask's button), show a receipt or calm cancelled note.
  useEffect(() => {
    const wasOpen = wasCablesOpenRef.current;
    wasCablesOpenRef.current = cablesOpen;
    if (!wasOpen || cablesOpen) return;
    if (cableState !== 'found' && cableState !== 'cancelled') return;
    const removed = takeLastRemovedCablesCount();
    const topCommand = useEditorStore.getState().history.undoStack.at(-1);
    setCableFoundCount(null);
    if (removed !== null && removed > 0 && topCommand) {
      setCableState('idle');
      setCableReceipt({ command: topCommand, count: removed });
    } else if (cableState === 'found') {
      setCableState('cancelled');
      setCableReceipt(null);
    }
  }, [cablesOpen, cableState]);
  const run = (id: string) => {
    const command = getCommands().find(entry => entry.id === id);
    if (!command?.enabled) return;
    setFailed(false);
    persistRecentCommands(recentCommandsWith(loadRecentCommands(), id));
    try {
      let invoked = false;
      const invoke = () => {
        invoked = true;
        const result = command.run();
        if (result instanceof Promise) void result.catch(() => setFailed(true));
      };
      const changed = undo.observeMutation(invoke, command.title);
      if (!invoked) invoke();
      if (changed) setApplied(command.title);
      if (!command.automation?.requiresInput && !command.managesFocusOnClose) composerRef.current?.focus({ preventScroll: true });
    } catch { setFailed(true); }
  };
  const showCableProbing = cableState === 'probing';
  const showCableOpenNote = cableState === 'found' && cableFoundCount !== null && cablesOpen;
  const showCableCancelled = cableState === 'cancelled' && !cablesOpen;
  const showCableReceipt = cableReceipt !== null && newestCommand === cableReceipt.command;
  const uniqueCommands = commands.filter((command, index) => {
    if ((showCableProbing || cablesOpen || showCableReceipt) && command.id === 'editor.filter.find-cables-and-wires') return false;
    return commands.findIndex(other => other.title.trim().toLowerCase() === command.title.trim().toLowerCase()) === index;
  });
  if (
    uniqueCommands.length === 0 && !applied && !failed && !spotDraft
    && !showCableProbing && !showCableOpenNote && !showCableCancelled && !showCableReceipt
    && !(spotReceipt && newestCommand === spotReceipt.command)
  ) return null;
  return <div ref={rootRef} className="grid min-w-0 gap-2" data-ask-editor-tools="true">
    {showCableProbing ? <p role="status" className="text-[12px] leading-5 text-secondary" data-ask-cables-probing="true">
      Looking for cables and wires…
    </p> : null}
    {showCableOpenNote ? <p role="status" className="text-[12px] leading-5 text-primary" data-ask-cables-found={cableFoundCount}>
      {cableFoundCount === 1
        ? 'Found 1 cable on the photo. Click it to leave it out, or press Remove.'
        : `Found ${cableFoundCount.toLocaleString('en-US')} cables on the photo. Click any to leave it out, or press Remove.`}
    </p> : null}
    {showCableCancelled ? <p role="status" className="text-[12px] leading-5 text-secondary" data-ask-cables-cancelled="true">
      No cables were removed.
    </p> : null}
    {showCableReceipt ? <p className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-secondary" data-ask-cables-removed={cableReceipt.count}>
      {cableReceipt.count === 1 ? 'Removed 1 cable.' : `Removed ${cableReceipt.count.toLocaleString('en-US')} cables.`}
      <button type="button" className={ASK_CONTROL_CLASS} onClick={() => {
        if (openTextEditRefusesUndo()) return;
        if (useEditorStore.getState().history.undoStack.at(-1) === cableReceipt.command) {
          useEditorStore.getState().undo();
          spotCompleteRef.current?.();
        }
        setCableReceipt(null);
        setCableState('cancelled');
        composerRef.current?.focus({ preventScroll: true });
      }}>{ASK_COPY.undoKeep}</button>
    </p> : null}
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
      {!introduced && !showCableOpenNote && !showCableCancelled && !showCableProbing ? <p className="text-[12px] leading-5 text-secondary">{alternative ? ASK_COPY.editorToolsAlternative : ASK_COPY.editorTools}</p> : null}
      <div className="flex min-w-0 flex-wrap gap-2">
        {uniqueCommands.map(command => <div key={command.id} className="grid max-w-full gap-1">
          <button type="button" className={`${ASK_CONTROL_CLASS} max-w-full whitespace-normal break-words text-left`}
            data-ask-editor-command={command.id} disabled={!command.enabled} title={command.enabled ? undefined : command.disabledReason}
            aria-describedby={!command.enabled && command.disabledReason ? `${command.id}-ask-reason` : undefined}
            onClick={() => run(command.id)}>{command.title}{command.automation?.requiresInput ? '…' : ''}</button>
          {!command.enabled && command.disabledReason ? <p id={`${command.id}-ask-reason`} className="break-words text-[11px] leading-4 text-secondary">{command.disabledReason}</p> : null}
        </div>)}
      </div>
    </> : null}
    {spotReceipt && newestCommand === spotReceipt.command ? <p className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-secondary">
      {ASK_COPY.spotsRepaired(spotReceipt.count)}
      <button type="button" className={ASK_CONTROL_CLASS} onClick={() => {
        if (openTextEditRefusesUndo()) return;
        if (useEditorStore.getState().history.undoStack.at(-1) === spotReceipt.command) {
          useEditorStore.getState().undo();
          spotCompleteRef.current?.();
        }
        setSpotReceipt(null);
        composerRef.current?.focus({ preventScroll: true });
      }}>{ASK_COPY.undoKeep}</button>
    </p> : null}
    {applied ? <p className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-secondary" data-ask-tool-receipt="true">
      {ASK_COPY.editorToolApplied(applied)}
      {undo.offerLabel !== null ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { if (openTextEditRefusesUndo()) return; undo.undo(); setApplied(null); composerRef.current?.focus({ preventScroll: true }); }}>{ASK_COPY.undoKeep}</button> : null}
    </p> : null}
    {failed ? <p role="alert" className="text-[12px] text-primary">{ASK_COPY.failedAction}</p> : null}
  </div>;
}
