import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { generalImageMoney } from './generalImageMoney';
import { generalImageConnection } from './generalImageConnection';
import { GeneralImageReconnect, useGeneralImageReconnect } from './GeneralImageReconnect';
import type { GeneralImageTaskCompletion } from './generalImageTaskCompletion';
import { useGeneralImageKeptUndo } from './useGeneralImageKeptUndo';
import { useGeneralImageKeepAgain } from './useGeneralImageKeepAgain';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { ENGINE_DOOR_COPY } from './engineDoorCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { GeneralImageUnsentRequest } from './generalImageUnsentRequest';
import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { GENERAL_IMAGE_LIMITS, type GeneralImageCapture } from '@/lib/automation/generalImage/types';

interface HostProps {
  readonly initialGoal: string;
  readonly continueGoal?: Readonly<{ id: number; goal: string; send: boolean }> | null;
  readonly onContinueDeclined?: (goal: string) => void;
  readonly express?: boolean;
  readonly autoStartLocalUpscale?: boolean;
  readonly localFrameCapture?: GeneralImageCapture;
  readonly onLocalUpscaleChange?: (active: boolean) => void;
  readonly revealAddress?: boolean;
  readonly confirmFromAsk?: boolean;
  readonly reviewBeforeSend?: boolean;
  readonly deviceCannot?: boolean;
  readonly projectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string; createdAt?: number }>[];
  readonly actions: CanvasActions | null;
  readonly restored?: GeneralImageUnsentRequest;
  readonly onClose: (unsent?: GeneralImageUnsentRequest) => void;
  readonly onComplete?: (completion: GeneralImageTaskCompletion) => void;
  readonly onTryOnDevice?: (goal: string, now?: boolean) => void;
  readonly onOpenEngineDoor?: () => void;
  readonly renderQuickVersion?: (text: string, longEdge: number, signal: AbortSignal) => Promise<string | null>;
}

type TaskHost = ComponentType<HostProps>;
type TaskOpenRequest = Readonly<{ goal: string; deviceCannot?: true; restored?: GeneralImageUnsentRequest; localUpscale?: true; localFrameCapture?: GeneralImageCapture }>;
/** A request waiting for the engine to reconnect: the review it opens then says what it would have said at once. */
type ParkedRequest = Pick<TaskOpenRequest, 'goal' | 'deviceCannot' | 'restored'>;
type TaskRequest = TaskOpenRequest & Readonly<{ key: string; express: boolean; confirm?: boolean }>;

/** A gesture owns the optional import, preserving Ask if the task code cannot load. */
export function GeneralImageTaskEntry({ initialGoal, actions, projectId, projects, onOpenChange, onTryOnDevice, onOpenEngineDoor, onKept, onExportKept, exportKeptEnabled = false, renderQuickVersion, expressRequest = null, openRequest = null, continueRequest = null, undoAnswered = false, replyHasPrimary = false }: Omit<HostProps, 'continueGoal' | 'onContinueDeclined' | 'onClose' | 'onComplete' | 'express' | 'revealAddress' | 'confirmFromAsk' | 'reviewBeforeSend' | 'deviceCannot' | 'restored' | 'autoStartLocalUpscale' | 'localFrameCapture' | 'onLocalUpscaleChange'> & Readonly<{ onOpenChange?: (open: boolean, onDevice?: true, unsent?: GeneralImageUnsentRequest) => void; onKept?: (result: Extract<GeneralImageTaskCompletion, { outcome: 'kept' }>) => void;
  /**
   * The next step after a kept result, as Ask's own kept row offers it: opens the editor's Export. The host reads the
   * command when it is pressed; a throw or rejection says Export could not open. Shown only with `exportKeptEnabled`.
   */
  onExportKept?: () => unknown;
  /** The export command is there and enabled, and no other kept row in the thread already offers Export. */
  exportKeptEnabled?: boolean;
  /**
   * A follow-up from Ask reuses the kept task only while its History command still owns the photo. `send: false` only
   * fills in the direction, as without a remembered setup (a held continuation the person opened).
   */
  continueRequest?: Readonly<{ id: number; goal: string; send?: false }> | null;
  /** Ask's thread already answered a typed Undo of this Keep, so a second "Undone." line here would repeat it. */
  undoAnswered?: boolean;
  /** Ask's reply already shows a filled button, so the reconnect card's one action is drawn as a plain one. */
  replyHasPrimary?: boolean;
  /** A first request sent from Ask's own box while a setup is remembered; a new `id` is a new request. */
  expressRequest?: Readonly<{ id: number; goal: string }> | null;
  /**
   * Opens the panel with `goal` as its request. With a kept setup or an offered link it is one send card (MAGIC1 E1):
   * pairing is prefilled and checked, and nothing is captured, chosen or started until the person presses one of its
   * two send buttons, which is their own send with the sharing choice in view (ADR 0097). With neither, it is the
   * ordinary form with the address showing. A new `id` opens it again; a re-render with the same `id` does nothing.
   */
  openRequest?: (TaskOpenRequest & Readonly<{ id: number }>) | null }>) {
  const setup = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.get, generalImageSessionSetup.get);
  const offered = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.getOffer, generalImageSessionSetup.getOffer);
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const { reconnect, reconnecting } = useGeneralImageReconnect();
  const [parked, setParked] = useState<ParkedRequest | null>(null);
  const needsReconnect = connection.needsReconnect === true || parked !== null;
  const [request, setRequest] = useState<TaskRequest | null>(null);
  const [revealAddress, setRevealAddress] = useState(false);
  const servedRequest = useRef<number | null>(null);
  const servedOpenRequest = useRef<number | null>(null);
  const servedContinueRequest = useRef<number | null>(null);
  const declineSequence = useRef(0);
  const [continueGoal, setContinueGoal] = useState<HostProps['continueGoal']>(null);
  const [Host, setHost] = useState<TaskHost | null>(null);
  const [hostVisible, setHostVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const retried = useRef(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  /** The thread's place for a failed open: this entry can be folded away behind Ask's own box, where nobody would see it. */
  const [failureSeat, setFailureSeat] = useState<HTMLElement | null>(null);
  const opening = useRef<object | null>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const launchSection = useRef<HTMLElement>(null);
  const task = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  /** What had focus when the task was asked for; leaving the task without a result gives focus back to it. */
  const opener = useRef<HTMLElement | null>(null);
  const [exportFailed, setExportFailed] = useState(false);
  const [completion, setCompletion] = useState<(GeneralImageTaskCompletion & { readonly localFrame?: true }) | null>(null);
  const [conversation, setConversation] = useState<HTMLElement | null>(null);
  const askRoot = useRef<HTMLElement | null>(null);
  const completionNotice = useRef<HTMLParagraphElement>(null);
  const keptUndo = useGeneralImageKeptUndo();
  const { run: runKeepAgain, busy: keepingAgain, problem: keepAgainProblem, unconfirmed: keepAgainUnconfirmed, clear: clearKeepAgain } = useGeneralImageKeepAgain(keptUndo);
  const editorDocument = useEditorStore(state => state.document);
  const projectCreatedAt = projects.find(project => project.id === projectId)?.createdAt;
  const scope = JSON.stringify([projectId, projectCreatedAt]);
  const boundScope = useRef({ key: scope });
  const scopeOwner = boundScope.current;
  const scopeChanged = scopeOwner.key !== scope;
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (boundScope.current.key === scope) return;
    // The hidden host can still refine its last result. Drop that controller before a different project can reuse it.
    boundScope.current = { key: scope };
    opening.current = null;
    setFailed(false);
    setHost(null);
    setHostVisible(false);
    setCompletion(null);
    setContinueGoal(null);
    setRequest(null);
    setParked(null);
    keptUndo.retire();
    if (hostVisible) onOpenChange?.(false);
  }, [scope, hostVisible, keptUndo, onOpenChange]);
  const completionUndone = completion?.outcome === 'kept' && (keptUndo.undone || !findLayerById(editorDocument?.layers ?? [], completion.layerId));
  const keepAgain = completionUndone && completion.keepAgain?.available() && completion.keepAgain.documentId === editorDocument?.id ? completion.keepAgain : null;
  // Undo and Keep Again share a seat: the second click of a double click must not reverse the first.
  const keptChoiceHeld = useHeldAfterSwap(completion?.outcome === 'kept' && keptUndo.available ? 'undo' : keepAgain ? 'keep-again' : null);
  useEffect(() => {
    if (!completion || hostVisible) return;
    const target = askRoot.current?.querySelector<HTMLElement>('[data-ask-engine-receipt]');
    if (target && target !== conversation) setConversation(target);
    completionNotice.current?.scrollIntoView?.({ block: 'nearest' });
  }, [completion, completionUndone, conversation, hostVisible]);
  useEffect(() => {
    if (Host && hostVisible) {
      const target = firstStep(task.current, revealAddress);
      focusUnlessTyping(target, { preventScroll: target?.matches('[data-general-image-send-card]') });
    }
    else if (restoreFocus.current) {
      const target = returnTarget(opener.current);
      focusUnlessTyping(target, {});
      // A browser refuses focus on a control that is no longer drawn; the box takes it then.
      if (!target || document.activeElement !== target) focusUnlessTyping(askRoot.current?.querySelector<HTMLElement>('[data-ask-composer]') ?? launch.current, {});
      restoreFocus.current = false; opener.current = null;
    }
  // A new host moves focus; closing or reconnecting can return it to the composer or launch button.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Host, hostVisible, reconnecting, connection.needsReconnect]);
  useEffect(() => {
    if (!expressRequest || servedRequest.current === expressRequest.id) return;
    servedRequest.current = expressRequest.id;
    // Opening with a remembered setup can warm the photo. Keep the words here until reconnect offers fresh Send review.
    if (generalImageConnection.get().needsReconnect) { setParked({ goal: expressRequest.goal }); return; }
    const express = setup !== null;
    open({ key: `express-${expressRequest.id}`, goal: expressRequest.goal, express, confirm: !express });
  // The request id is the trigger; `open` reads only refs and setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expressRequest]);
  useEffect(() => {
    if (!openRequest || servedOpenRequest.current === openRequest.id) return;
    servedOpenRequest.current = openRequest.id;
    const { localUpscale, localFrameCapture, goal, deviceCannot, restored } = openRequest;
    const onDevice = localUpscale || localFrameCapture;
    if (!onDevice && generalImageConnection.get().needsReconnect) { setParked({ goal, deviceCannot, restored }); return; }
    // The address field is revealed only when nothing is kept or offered to prefill it.
    open({ key: `open-${openRequest.id}`, goal, express: false, confirm: !onDevice && !!(setup || offered), deviceCannot, restored, localUpscale, localFrameCapture }, !onDevice && !setup && !offered);
  // The request id is the trigger; `setup` and `offered` are read at that moment, as a click would read them.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest]);
  useEffect(() => {
    if (!continueRequest || servedContinueRequest.current === continueRequest.id) return;
    servedContinueRequest.current = continueRequest.id;
    if (completion?.outcome === 'kept' && !completionUndone && !completion.upscale && !completion.localFrame
      && Host !== null && !opening.current && !scopeChanged && keptUndo.available
      && !needsReconnect && !generalImageConnection.get().needsReconnect) {
      setContinueGoal({ id: continueRequest.id, goal: continueRequest.goal, send: continueRequest.send !== false && setup !== null });
      setHostVisible(true);
      onOpenChange?.(true);
    } else openFreshRequest(`continue-${continueRequest.id}`, continueRequest.goal, false, continueRequest.send === false);
  // A request id owns one gesture; eligibility is read when that request arrives.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [continueRequest]);
  useEffect(() => {
    // A goal parked for reconnect opens its Send review once the pairing returns by any path (setup, another
    // surface), not only through this entry's Reconnect button; otherwise the words wait behind a retry that has
    // nothing left to do. The button's own callback serves the goal while `reconnecting` is true.
    if (parked === null || reconnecting || connection.phase !== 'connected' || connection.needsReconnect === true) return;
    setParked(null);
    open({ ...parked, key: 'reconnected', express: false, confirm: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `open` reads only refs and setters.
  }, [parked, reconnecting, connection.phase, connection.needsReconnect]);
  /** `review`: open the Send review even with a remembered setup (a request that must not send on its own). */
  function openFreshRequest(key: string, goal: string, replace = false, review = false) {
    if (generalImageConnection.get().needsReconnect) {
      if (replace) {
        setHost(null); setHostVisible(false); setRequest(null); setContinueGoal(null);
        onOpenChange?.(false);
      }
      setParked({ goal });
      return;
    }
    const remembered = generalImageSessionSetup.get() !== null;
    const offered = generalImageSessionSetup.getOffer() !== null;
    open({ key, goal, express: remembered && !review, confirm: review ? remembered || offered : !remembered && offered }, !remembered && !offered, replace);
  }
  function open(next: TaskRequest | null = null, address = false, replace = false) {
    if (opening.current || !replace && Host && hostVisible && !scopeChanged) return;
    if (!replace && Host && !scopeChanged && !next) { setHostVisible(true); onOpenChange?.(true); return; }
    setCompletion(null);
    setExportFailed(false);
    keptUndo.retire();
    setContinueGoal(null);
    setRequest(next);
    setRevealAddress(address);
    if (replace && Host && !scopeChanged) {
      setHostVisible(true);
      onOpenChange?.(true);
      return;
    }
    setFailed(false);
    const pending = {};
    opening.current = pending;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The build flag must guard the import itself so offline builds do not pull the engine's host graph into agent-image-task.
    void (__AGENTIC_PROVIDERS__ ? import('./GeneralImageTaskHost') : Promise.reject(new Error('Image engine unavailable.'))).then(module => {
      if (!mounted.current || opening.current !== pending) return;
      opening.current = null;
      setHost(() => module.GeneralImageTaskHost);
      setHostVisible(true);
      if (next?.localUpscale || next?.localFrameCapture) onOpenChange?.(true, true); else onOpenChange?.(true);
    }, () => {
      if (!mounted.current || opening.current !== pending) return;
      opening.current = null;
      setFailureSeat(launchSection.current?.closest('[data-creative-partner-host]')?.querySelector<HTMLElement>('[data-ask-engine-receipt]') ?? null);
      setFailed(true);
    });
  }
  useLayoutEffect(() => {
    // The button leaves while its try runs, so a second failure hands the keyboard back to it.
    if (failed && retried.current && (document.activeElement === null || document.activeElement === document.body)) retryButton.current?.focus();
    if (failed) retried.current = false;
  }, [failed]);
  /** Opens the same request for review: pressing this never sends, even when the first try would have. */
  function retryOpen() {
    const onDevice = request?.localUpscale || request?.localFrameCapture;
    if (request && !onDevice && generalImageConnection.get().needsReconnect) {
      // As in every other open: with a kept setup the panel would contact the engine before the person reconnects it.
      launchSection.current?.closest('[data-creative-partner-host]')?.querySelector<HTMLElement>('[data-ask-composer]')?.focus();
      setParked({ goal: request.goal, deviceCannot: request.deviceCannot, restored: request.restored });
      return;
    }
    retried.current = true;
    open(request && !onDevice ? { ...request, express: false, confirm: request.confirm || request.express } : request, revealAddress);
  }
  function complete(result: GeneralImageTaskCompletion) {
    setContinueGoal(null);
    const root = task.current?.closest<HTMLElement>('[data-creative-partner-host]') ?? null;
    askRoot.current = root;
    setConversation(root?.querySelector<HTMLElement>('[data-ask-conversation-scroll]') ?? null);
    setExportFailed(false);
    clearKeepAgain();
    if (result.outcome === 'kept') { keptUndo.admit(result.before, result.layerId); onKept?.(result); }
    setCompletion(request?.localFrameCapture ? { ...result, localFrame: true } : result);
    restoreFocus.current = true;
    opener.current = null;
    onOpenChange?.(false);
    setHostVisible(false);
    if (result.outcome === 'discarded' || request?.localFrameCapture) { setHost(null); setRequest(null); }
  }
  /** Closing the task drops everything it received: the drafts with its host, and the result held for Keep Again. */
  function dropHost() {
    setHost(null); setHostVisible(false); setRequest(null); setContinueGoal(null);
    setCompletion(current => current?.outcome === 'kept' && current.keepAgain ? { ...current, keepAgain: undefined } : current);
  }
  function reconnectEngine() {
    const focused = document.activeElement;
    const retryHasFocus = Boolean(focused?.closest('[data-general-image-reconnect]'));
    askRoot.current = launchSection.current?.closest<HTMLElement>('[data-creative-partner-host]') ?? null;
    const waiting: ParkedRequest = parked ?? { goal: initialGoal };
    void reconnect(() => {
      if (!mounted.current || boundScope.current !== scopeOwner) return;
      setParked(null);
      if (waiting.goal.trim()) open({ ...waiting, key: 'reconnected', express: false, confirm: true });
      else if (retryHasFocus && (document.activeElement === focused || document.activeElement === document.body)) restoreFocus.current = true;
    });
  }
  /** Undo removes the focused button (and Export and Refine), so a successful one hands focus to the composer. */
  function undoKept() {
    if (!keptUndo.undo()) return;
    (askRoot.current?.querySelector<HTMLElement>('[data-ask-composer]') ?? launch.current)?.focus();
  }
  function keepResultAgain() {
    if (!keepAgain || completion?.outcome !== 'kept') return;
    void runKeepAgain(keepAgain, landed => {
      const next = { ...completion, ...landed, again: true as const };
      onKept?.(next);
      setCompletion(next);
      (askRoot.current?.querySelector<HTMLElement>('[data-ask-composer]') ?? launch.current)?.focus();
    });
  }
  function exportKept() {
    if (!onExportKept) return;
    const fail = () => { if (mounted.current) setExportFailed(true); };
    setExportFailed(false);
    try {
      const result = onExportKept();
      if (result instanceof Promise) void result.catch(fail);
    } catch { fail(); }
  }
  // The thread that answered the Undo offers Redo beside it. Once a later edit took that Redo, Keep Again stands here alone.
  const answered = completionUndone && undoAnswered, redoLost = keepAgain !== null && !keptUndo.undone;
  const notice = completion && !scopeChanged && (!answered || redoLost || keepAgainUnconfirmed) ? <p ref={completionNotice} role="status" data-general-image-completion={completion.outcome} className="flex items-center gap-2 px-1 py-2 text-[12px] text-secondary">
    {completion.outcome === 'kept' ? completionUndone ? answered || keepAgainUnconfirmed ? null : COPY.keptUndone : RESULT_COPY.kept : RESULT_COPY.discarded}
    {keepAgain ? <button type="button" data-general-image-keep-again="true" className={ASK_CONTROL_CLASS} disabled={keepingAgain} {...busyRefusal(keptChoiceHeld, keepResultAgain)}>{COPY.keepAgain}</button> : null}
    {keepAgainProblem && completionUndone ? <span className="text-primary">{keepAgainProblem}</span> : null}
    {completion.outcome === 'kept' && keptUndo.available ? <><span aria-hidden="true">·</span><button type="button" className={ASK_CONTROL_CLASS} {...busyRefusal(keptChoiceHeld, undoKept)}>{RESULT_COPY.undo}</button></> : null}
    {completion.outcome === 'kept' && !completionUndone && onExportKept && exportKeptEnabled ? <button type="button" data-general-image-export-kept="true" className={ASK_CONTROL_CLASS} onClick={exportKept}>{COPY.exportKept}</button> : null}
    {completion.outcome === 'kept' && !completionUndone && !completion.upscale && !completion.localFrame && !completion.onePicture ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => open()}>{COPY.refineKept}</button> : null}
    {completion.outcome === 'kept' && !completionUndone && exportFailed ? <span data-general-image-export-failed="true" className="text-primary">{COPY.exportKeptUnavailable}</span> : null}
  </p> : null;
  const host = Host && !scopeChanged ? <div ref={task} hidden={!hostVisible} className={hostVisible ? 'flex h-full min-h-0 flex-1 flex-col' : 'hidden'}><Host continueGoal={continueGoal} onContinueDeclined={goal => { openFreshRequest(`declined-${++declineSequence.current}`, goal, true); }} key={request?.key ?? 'manual'} initialGoal={request?.goal ?? initialGoal} express={request?.express ?? false} autoStartLocalUpscale={request?.localUpscale === true} localFrameCapture={request?.localFrameCapture} onLocalUpscaleChange={active => { if (active) onOpenChange?.(true, true); else onOpenChange?.(true); }} revealAddress={revealAddress} confirmFromAsk={request?.confirm ?? false} reviewBeforeSend={request?.confirm ?? false} deviceCannot={request?.deviceCannot === true} restored={request?.restored} actions={actions} projectId={projectId} projects={projects} renderQuickVersion={renderQuickVersion} onComplete={complete} onOpenEngineDoor={onOpenEngineDoor} onTryOnDevice={onTryOnDevice ? (goalText, now) => { restoreFocus.current = true; opener.current = null; onOpenChange?.(false); dropHost(); onTryOnDevice(goalText, now); } : undefined} onClose={unsent => { restoreFocus.current = true; askRoot.current = task.current?.closest<HTMLElement>('[data-creative-partner-host]') ?? askRoot.current; if (unsent) onOpenChange?.(false, undefined, unsent); else onOpenChange?.(false); dropHost(); }} /></div> : null;
  // Words parked for a reconnect are the newer request; Try Again beside them would open the older one.
  const failure = failed && parked === null ? <div className="flex flex-wrap items-center gap-2 px-1 py-2 text-[12px] leading-5 text-secondary"><p role="status">{COPY.panelLoadFailed}</p>
    <button ref={retryButton} type="button" data-general-image-retry-open="true" className={ASK_CONTROL_CLASS} onClick={retryOpen}>{COPY.panelLoadRetry}</button></div> : null;
  return <>{host}{!hostVisible ? <>{failure && failureSeat ? createPortal(<div data-automation-workspace-host="true" className="contents">{failure}</div>, failureSeat) : null}{notice && conversation ? createPortal(notice, conversation) : notice}<section ref={launchSection} className={`grid gap-1 border-b border-ask-muted pb-3${needsReconnect ? ' pt-2' : ''}`} aria-label={COPY.launch}>
    {/* The limits a person agreed to at setup, said before they send: the honest answer to how long and how much. */}
    {setup && !needsReconnect && !reconnecting ? <p className="text-[11px] leading-4 text-secondary" data-general-image-engine-bounds="true">{COPY.engineBounds(Math.round(GENERAL_IMAGE_LIMITS.taskTimeoutMs / 60_000), generalImageMoney(setup.maxModelCostMicros, 'left'), setup.allowImageServices ? generalImageMoney(setup.maxImageCostMicros, 'left') : null)}</p> : null}
    {failureSeat ? null : failure}
    {parked?.goal ? <p className="break-words text-[12px] leading-5 text-primary">{SETUP_COPY.requestQuote(parked.goal)}</p> : null}
    {reconnecting || needsReconnect ? <GeneralImageReconnect phase={connection.phase} reconnecting={reconnecting} quiet={replyHasPrimary} onReconnect={reconnectEngine} /> : <div className="flex flex-wrap gap-2">
      {setup || offered ? <button ref={launch} type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => open()}>{setup ? COPY.engineOptions : COPY.launch}</button>
        : <button ref={launch} type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => open(null)}>{ENGINE_DOOR_COPY.entry}</button>}
      {setup ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => void generalImageConnection.disconnect()}>{COPY.engineDisconnect}</button> : null}
    </div>}
  </section></> : null}</>;
}

/**
 * The control that opened the task, if it can take focus again. The composer's own Send gives way to the box, so a second
 * Enter never sends. Ask's sheets take the set review away while the task is open, so its button is found again.
 */
function returnTarget(opener: HTMLElement | null): HTMLElement | null {
  if (!opener || opener === document.body || opener.getAttribute('type') === 'submit') return null;
  const target = opener.isConnected ? opener
    : opener.matches('[data-ask-set-open-engine]') ? document.querySelector<HTMLElement>('[data-ask-set-open-engine]') : null;
  return target && !target.matches(':disabled') && !target.closest('[hidden], [inert], [aria-hidden="true"]') ? target : null;
}

/** Focus the address when requested, then the send card, reconnect control, request box or first available control. */
function firstStep(root: HTMLElement | null, address: boolean): HTMLElement | null {
  if (!root) return null;
  if (address) { const field = root.querySelector<HTMLInputElement>('[data-general-image-address] input'); if (field) return field; }
  const card = root.querySelector<HTMLElement>('[data-general-image-send-card]');
  if (card) return card;
  const reconnect = root.querySelector<HTMLElement>('[data-general-image-reconnect] button');
  if (reconnect) return reconnect;
  const box = [...root.querySelectorAll<HTMLTextAreaElement>('textarea')].find(element => !element.closest('[hidden]'));
  return box ?? root.querySelector<HTMLInputElement>('#general-image-direction:not(:disabled)') ?? root.querySelector<HTMLElement>('[data-general-image-body="true"] button:not(:disabled)');
}
