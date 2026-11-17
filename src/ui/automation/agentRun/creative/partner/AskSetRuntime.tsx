import { useEffect, useLayoutEffect } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { useAskSetController } from './useAskSetController';
import type { AskSetRequest } from './useDeferredAskSet';
import { askSetProgress } from './askSetProgress';

type Controller = ReturnType<typeof useAskSetController>;

export function AskSetRuntime(props: {
  readonly request: AskSetRequest;
  readonly actions: CanvasActions | null;
  readonly visible: boolean;
  readonly engineCost: AskSetReviewSurfaceProps['engineCost'];
  readonly onReply: (reply: string, drafted: boolean) => void;
  readonly bind: (controller: Controller | null) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onStatusChange: (status: string) => void;
}) {
  const controller = useAskSetController({ actions: props.actions, onReply: props.onReply });
  const { startSetDraft } = controller;
  useEffect(() => { void startSetDraft(props.request.intent); }, [props.request, startSetDraft]);
  useLayoutEffect(() => { props.bind(controller); });
  useEffect(() => () => props.bind(null), [props.bind]);
  useEffect(() => { props.onOpenChange(controller.view.open); }, [controller.view.open, props.onOpenChange]);
  const status = askSetProgress(controller.view);
  useEffect(() => { props.onStatusChange(status); }, [status, props.onStatusChange]);
  if (!props.visible) return null;
  return <AskSetReviewSurface view={controller.view} engineCost={props.engineCost}
    onToggleChecked={controller.toggleChecked} onKeepTile={id => { void controller.keepTile(id); }}
    onKeepAll={() => { void controller.keepAll(); }} onToggleSkipTile={controller.toggleSkipTile}
    onUndoTile={id => { void controller.undoTile(id); }} onInspectTile100={id => { void controller.inspectTile100(id); }}
    onCloseInspection={controller.closeInspection} onChangeScope={controller.changeScope}
    onChangeFidelity={controller.setFidelity} onStop={controller.stop} onClose={controller.close} />;
}
