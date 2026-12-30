import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { groupEngineSendSink } from '@/lib/automation/project/groupEngine/groupSendRecord';
import { photoDeliveryHeadWitness } from '@/lib/library/projectDeliveryLedger';
import { SHOW_THREE_FROM } from '@/lib/automation/agent/creativePartner/chooseFirstThree';
import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useObjectModelDownload } from '@/ui/projects/catalogue-flow/useObjectModelDownload';
import { publishGroupEngineBoard } from '@/ui/projects/group-engine/groupEngineBoard';
import { AskSetReviewSurface, askSetStoppedGroupStatus, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { useAskSetController } from './useAskSetController';
import { takeAskSetRequest, type AskSetRequest } from './useDeferredAskSet';
import type { AskSetReplyHandler } from './askSetReplies';
import { askSetRanOnDevice } from './askSetProgress';
import type { AskSetSampleView } from './askSetTypes';
import { ASK_SET_HEADER_COPY } from './askSetCopy';
import { AskSetTileCorrections, GroupEngineCard } from './group-engine/GroupEngineCard';
import { useGroupEngineRun } from './group-engine/useGroupEngineRun';

type Controller = ReturnType<typeof useAskSetController>;

export function AskSetRuntime(props: {
  readonly request: AskSetRequest;
  readonly actions: CanvasActions | null;
  readonly visible: boolean;
  readonly inline?: boolean;
  readonly engineCost: AskSetReviewSurfaceProps['engineCost'];
  readonly onReply: AskSetReplyHandler;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
  readonly bind: (controller: Controller | null) => void;
  /** `open`: the set is live (routing). `onGrid`: it paints on the project grid, so the panel's review stands aside. `settled`: every draft was kept and no work remains. */
  readonly onOpenChange: (open: boolean, onGrid: boolean, settled: boolean) => void;
  readonly onStatusChange: (status: string, preparing: boolean) => void;
  readonly onScopeLabelChange: (label: string) => void;
  /** The sample the live set is, or null: Ask's scope line offers the rest from it. */
  readonly onSampleChange?: (sample: AskSetSampleView | null) => void;
  /** The person wants other words than the ones three photos were tried with; the box gets those to change. */
  readonly onChangeWish?: (words: string) => void;
  /** Whether everything the live set has done ran on this device; null with no set. */
  readonly onRanOnDeviceChange?: (ran: boolean | null) => void;
}) {
  const controller = useAskSetController({ actions: props.actions, onReply: props.onReply, getReplyHandler: props.getReplyHandler, noEngine: !props.engineCost?.connectionState });
  const { startSetDraft, repeatKeptFix } = controller;
  const { request } = props;
  // The host marks the set open as it asks; a request or repeat that starts nothing (cap exceeded, no photos left
  // to try, a set busy) changes no state here, so the last answer is said again or the host would stay open.
  const reported = useRef({ id: 0, open: false, onGrid: false, settled: false, say: props.onOpenChange });
  // Each request starts once (takeAskSetRequest): a repeat drafts (or queues for the engine) only on the person's one press.
  useEffect(() => {
    const start = takeAskSetRequest(request);
    if (!start) return;
    if (start.repeat) {
      void repeatKeptFix(start.repeat, start.onReply).then(result => {
        if (result === null) reported.current.say(reported.current.open, reported.current.onGrid, reported.current.settled);
        start.settle?.(result !== null);
      }, () => { start.settle?.(false); });
    } else void Promise.resolve(startSetDraft(start.intent, undefined, start.onReply, ...(start.firstOnly ? [{ firstOnly: true }] : start.only ? [{ only: start.only }] : []))).then(() => {
      if (reported.current.id === start.id) reported.current.say(reported.current.open, reported.current.onGrid, reported.current.settled);
    });
  }, [request, repeatKeptFix, startSetDraft]);
  const view = controller.view;
  // Sent and spent rows go to the project's record, which loads only when a group run first writes.
  const groupSendSink = useMemo(() => {
    const project = useLibraryStore.getState().projects.find(p => p.id === view.projectId);
    return project ? groupEngineSendSink(() => import('@/lib/automation/project/record/projectRecordHandle').then(m => m.projectRecord()),
      { projectId: project.id, projectCreatedAt: project.createdAt }) : undefined;
  }, [view.projectId]);
  // A repeat that needs consent is sent as one group: one approval on its card, then the rest two at a time.
  const group = useGroupEngineRun({
    plan: request.repeat ?? null, set: controller, engineCost: props.engineCost,
    headKeyOf: refId => {
      const ref = useLibraryStore.getState().projects.find(p => p.id === view.projectId)?.documents.find(d => d.id === refId);
      return ref ? photoDeliveryHeadWitness(ref) : null;
    },
    sink: groupSendSink,
  });
  useEffect(() => {
    publishGroupEngineBoard(group.board ? { ...group.board, onOpenFirst: group.openFirst, onStop: group.stopHere } : null);
    return () => publishGroupEngineBoard(null);
  }, [group.board, group.openFirst, group.stopHere]);
  // Whether the set still belongs where the person is, and ending it when it does not, are the controller's.
  const inScope = view.outOfScope !== true;
  const { bind, onOpenChange, onStatusChange } = props;
  useLayoutEffect(() => { bind(controller); });
  useEffect(() => () => bind(null), [bind]);
  const effectiveOpen = view.open && inScope;
  const groupSending = group.board?.phase === 'first-sending'
    || group.board?.phase === 'first-shown'
    || group.board?.phase === 'rest-sending';
  const engineUnloadGuarded = effectiveOpen && (
    group.locked
    || groupSending
    || view.engineRunning
    || view.tiles.some(tile => tile.engineTaskOpen === true || (tile.engineDraft === true && tile.status === 'ready'))
  );
  // Drafts of a large set live in this window only, also while the person looks at another project: closing it asks first.
  const manyDrafts = view.open && view.tiles.length >= SHOW_THREE_FROM && view.settled !== true
    && (view.preparing || view.keepingAll || view.tiles.some(tile => tile.status === 'ready' && tile.afterUrl !== null && !tile.skipped));
  const unloadGuarded = engineUnloadGuarded || manyDrafts;
  useEffect(() => (unloadGuarded ? registerUnloadGuard(() => true) : undefined), [unloadGuarded]);
  const onGrid = view.onGrid === true;
  const settled = effectiveOpen && view.settled === true;
  reported.current = { id: request.id, open: effectiveOpen, onGrid, settled, say: onOpenChange };
  useEffect(() => { onOpenChange(effectiveOpen, onGrid, settled); }, [effectiveOpen, onGrid, settled, onOpenChange]);
  // The first set on a device waits on the look model's one-time download; the status says so.
  const modelDownload = useObjectModelDownload();
  const status = askSetStoppedGroupStatus(view, modelDownload, group.stoppedTileIds, group.notSentTileIds);
  useEffect(() => { onStatusChange(status, view.preparing); }, [status, view.preparing, onStatusChange]);
  // The Ask header's scope line (its only reader), in the short count-first form.
  const scopeLabel = view.scope === 'selection' ? ASK_SET_HEADER_COPY.selection(view.projectName ?? '', view.tiles.length)
    : view.scope === 'project' ? ASK_SET_HEADER_COPY.project(view.projectName ?? '', view.tiles.length) : ASK_SET_HEADER_COPY.openTabs(view.tiles.length);
  const { onScopeLabelChange } = props;
  useEffect(() => { onScopeLabelChange(scopeLabel); }, [scopeLabel, onScopeLabelChange]);
  const { onSampleChange } = props;
  const sampleKey = effectiveOpen && view.sample ? JSON.stringify(view.sample) : null;
  useEffect(() => { onSampleChange?.(sampleKey === null ? null : JSON.parse(sampleKey) as AskSetSampleView); }, [sampleKey, onSampleChange]);
  const { onRanOnDeviceChange } = props;
  const ranOnDevice = effectiveOpen ? askSetRanOnDevice(view) : null;
  useEffect(() => { onRanOnDeviceChange?.(ranOnDevice); }, [ranOnDevice, onRanOnDeviceChange]);
  // The engine's own card works on one open photo. A project page with none chosen names the photo this group sends next.
  const openEngineForGroup = () => {
    const { card, waitingTileIds, notSentTileIds } = group;
    if (!card) return;
    const next = card.members.find(member => waitingTileIds.has(member.tileId) || notSentTileIds.has(member.tileId))
      ?? card.members.find(member => member.refId === card.goesFirst) ?? card.members[0];
    if (next && props.engineCost?.needsPhotoChoice?.()) props.engineCost.onOpenEngine(card.words, next.refId);
    else props.engineCost?.onOpenEngine(card.words);
  };
  // Hiding the review must not lose the words typed on a photo, so what holds them stays.
  return <AskSetTileCorrections set={controller} engineCost={props.engineCost}
    group={!group.locked ? null : group.card?.phase === 'rest-sending' ? 'rest' : 'first'}>{!props.visible || !inScope ? null : <AskSetReviewSurface view={view} engineCost={props.engineCost} inline={props.inline}
    onShowOnGrid={controller.onShowOnGrid} onToggleChecked={controller.toggleChecked} onKeepTile={id => { void controller.keepTile(id); }}
    onKeepAll={() => { void controller.keepAll(); }} onGoOn={controller.finishSample} onStopFirstThree={controller.stopFirstThree}
    onChangeWish={() => { const words = view.intent?.originalText ?? ''; controller.close(); props.onChangeWish?.(words); }} onUndoAll={() => { void controller.undoAll(); }} onToggleSkipTile={group.locked ? () => undefined : controller.toggleSkipTile}
    onRetryTile={controller.retryTile} onSendTileToEngine={controller.sendTileToEngine}
    onUndoTile={id => { void controller.undoTile(id); }} onInspectTile100={id => { void controller.inspectTile100(id); }}
    onFixTileAtPoint={(id, point) => { void controller.fixTileAtPoint(id, point); }}
    onCloseInspection={controller.closeInspection} onChangeScope={controller.changeScope}
    onChangeFidelity={controller.setFidelity} onStop={controller.stop} onClose={controller.close}
    onStartEngine={(key, press) => { void controller.startEngine(key, undefined, press); }}
    onAuthorizeEngineWholePhoto={(id, question) => { void controller.authorizeEngineWholePhoto(id, question); }}
    onAnswerEngineQuestion={(id, question, answer) => { void controller.answerEngineQuestion(id, question, answer); }}
    onEnginePreviewPresented={controller.markEnginePreviewPresented}
    // While the group governs, the set's own engine prompt stays hidden, even after Not Now closes the card.
    waitingTurnTileIds={group.waitingTileIds}
    stoppedWithEngineTileIds={group.stoppedTileIds}
    notSentTileIds={group.notSentTileIds}
    groupLocked={group.locked}
    onOpenProjectLooks={controller.openProjectLooks}
    groupCard={group.governing ? (group.card ? <GroupEngineCard view={group.card} onApprove={group.approve} onRelease={group.release}
      onChooseFirst={group.chooseFirst} onWords={group.editWords} onWrong={group.sayWrong} onCorrect={group.correct}
      onFirstShown={group.firstShown} onStop={group.stopHere} onNotNow={group.notNow} onOpenFirst={group.openFirst}
      onOfferAgain={group.offerAgain}
      onOpenEngine={openEngineForGroup}
      hideSpent={Boolean(view.engineSpend)} standIn={props.engineCost?.connectionState === 'replay'} /> : <></>) : undefined} />}</AskSetTileCorrections>;
}
