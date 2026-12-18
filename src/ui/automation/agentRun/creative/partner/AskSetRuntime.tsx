import { useEffect, useLayoutEffect, useRef } from 'react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { useObjectModelDownload } from '@/ui/projects/catalogue-flow/useObjectModelDownload';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { useEffectiveAskProjectScopeId } from './host/askProjectContext';
import { useAskSetController } from './useAskSetController';
import type { AskSetRequest } from './useDeferredAskSet';
import type { AskSetReplyHandler } from './askSetReplies';
import { ASK_SET_HEADER_COPY } from './askSetCopy';
import { askSetProgress } from './askSetProgress';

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
  /** `open`: the set is live (routing). `onGrid`: it paints on the project grid, so the panel's review stands aside. */
  readonly onOpenChange: (open: boolean, onGrid: boolean) => void;
  readonly onStatusChange: (status: string, preparing: boolean) => void;
  readonly onScopeLabelChange: (label: string) => void;
}) {
  const controller = useAskSetController({ actions: props.actions, onReply: props.onReply, getReplyHandler: props.getReplyHandler });
  const { startSetDraft, repeatKeptFix, retire } = controller;
  // Each request starts once: a repeat drafts (or queues for the engine) only on the person's one press.
  const started = useRef<AskSetRequest | null>(null);
  const { request } = props;
  // The host marks the set open as it asks; a repeat that starts nothing (no photos left to try, a set busy) changes
  // no state here, so the last answer is said again or the host would stay open with a dead Keep (see `onOpenChange`).
  const reported = useRef({ open: false, onGrid: false, say: props.onOpenChange });
  useEffect(() => {
    if (started.current === request) return;
    started.current = request;
    if (request.repeat) {
      void repeatKeptFix(request.repeat, request.onReply).then(result => {
        if (result === null) reported.current.say(reported.current.open, reported.current.onGrid);
      });
    } else void startSetDraft(request.intent, undefined, request.onReply);
  }, [request, repeatKeptFix, startSetDraft]);
  const effectiveScopeId = useEffectiveAskProjectScopeId();
  const hubAskTransient = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount > 0);
  const isolated = useEditorStore(state => state.automationDocumentIsolationActive);
  const openDocId = useEditorStore(state => state.document?.id ?? null);
  const hubProjectId = useLibraryStore(state => state.hubProjectId);
  const view = controller.view;
  const transientWork = view.keepingAll || Boolean(view.inspection?.loading) || view.tiles.some(tile => tile.busyAction !== null) || hubAskTransient || isolated;
  const linkedProjectId = openDocId ? getProjectDocumentLink(openDocId)?.projectId ?? null : null;
  const liveTargetProjectId = effectiveScopeId ?? linkedProjectId ?? hubProjectId;
  const targetMatches = view.scope === 'tabs'
    ? effectiveScopeId === null
    : view.projectId !== null && (transientWork
      ? (effectiveScopeId === null || effectiveScopeId === view.projectId) && (hubProjectId === null || hubProjectId === view.projectId)
      : liveTargetProjectId === view.projectId);
  useLayoutEffect(() => {
    if ((view.open || view.intent !== null) && !targetMatches) retire();
  }, [retire, targetMatches, view.intent, view.open]);
  const { bind, onOpenChange, onStatusChange } = props;
  useLayoutEffect(() => { bind(controller); });
  useEffect(() => () => bind(null), [bind]);
  const effectiveOpen = view.open && targetMatches;
  const onGrid = view.onGrid === true;
  reported.current = { open: effectiveOpen, onGrid, say: onOpenChange };
  useEffect(() => { onOpenChange(effectiveOpen, onGrid); }, [effectiveOpen, onGrid, onOpenChange]);
  // The first set on a device waits on the look model's one-time download; the status says so.
  const modelDownload = useObjectModelDownload();
  const status = askSetProgress(view, modelDownload);
  useEffect(() => { onStatusChange(status, view.preparing); }, [status, view.preparing, onStatusChange]);
  // The Ask header's scope line (its only reader), in the short count-first form.
  const scopeLabel = view.scope === 'selection' ? ASK_SET_HEADER_COPY.selection(view.projectName ?? '', view.tiles.length)
    : view.scope === 'project' ? ASK_SET_HEADER_COPY.project(view.projectName ?? '', view.tiles.length) : ASK_SET_HEADER_COPY.openTabs(view.tiles.length);
  const { onScopeLabelChange } = props;
  useEffect(() => { onScopeLabelChange(scopeLabel); }, [scopeLabel, onScopeLabelChange]);
  if (!props.visible || !targetMatches) return null;
  return <AskSetReviewSurface view={view} engineCost={props.engineCost} inline={props.inline}
    onToggleChecked={controller.toggleChecked} onKeepTile={id => { void controller.keepTile(id); }}
    onKeepAll={() => { void controller.keepAll(); }} onToggleSkipTile={controller.toggleSkipTile}
    onRetryTile={controller.retryTile} onSendTileToEngine={controller.sendTileToEngine}
    onUndoTile={id => { void controller.undoTile(id); }} onInspectTile100={id => { void controller.inspectTile100(id); }}
    onFixTileAtPoint={(id, point) => { void controller.fixTileAtPoint(id, point); }}
    onCloseInspection={controller.closeInspection} onChangeScope={controller.changeScope}
    onChangeFidelity={controller.setFidelity} onStop={controller.stop} onClose={controller.close}
    onStartEngine={key => { void controller.startEngine(key); }}
    onAuthorizeEngineWholePhoto={(id, question) => { void controller.authorizeEngineWholePhoto(id, question); }}
    onAnswerEngineQuestion={(id, question, answer) => { void controller.answerEngineQuestion(id, question, answer); }}
    onEnginePreviewPresented={controller.markEnginePreviewPresented} />;
}
