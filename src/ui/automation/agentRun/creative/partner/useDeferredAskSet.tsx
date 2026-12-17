import { Suspense, useCallback, useRef, useState } from 'react';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import type { AskSetReplyHandler } from './askSetReplies';
import type { useAskSetController } from './useAskSetController';

const AskSetRuntime = retryableSurface(async () => ({ default: (await import('./AskSetRuntime')).AskSetRuntime }), 'Set Review', 'inline');
type Controller = ReturnType<typeof useAskSetController>;
export interface AskSetRequest { readonly id: number; readonly intent: AskSetCompiledIntent; readonly onReply?: AskSetReplyHandler }

/** Ordinary Ask owns only an inert door; the controller and photo pipeline mount on a set request. */
export function useDeferredAskSet(options: {
  readonly actions: CanvasActions | null;
  readonly visible: boolean;
  readonly inline?: boolean;
  readonly onReply: AskSetReplyHandler;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
  readonly engineCost: AskSetReviewSurfaceProps['engineCost'];
}) {
  const controllerRef = useRef<Controller | null>(null);
  const [request, setRequest] = useState<AskSetRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [scopeLabel, setScopeLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ status: string; preparing: boolean } | null>(null);
  const onStatusChange = useCallback((status: string, preparing: boolean) => { setProgress({ status, preparing }); }, []);
  const startSetDraft = useCallback((intent: AskSetCompiledIntent, onReply?: AskSetReplyHandler) => {
    setOpen(true);
    setProgress(null);
    setScopeLabel(null);
    setRequest(previous => ({ id: (previous?.id ?? 0) + 1, intent, onReply }));
  }, []);
  const handleFollowUp = useCallback(async (text: string, onAccepted?: () => AskSetReplyHandler | void) =>
    controllerRef.current?.handleFollowUp(text, onAccepted) ?? false, []);
  const bind = useCallback((controller: Controller | null) => { controllerRef.current = controller; }, []);
  return {
    askSet: { view: { open }, status: progress?.status ?? null, preparing: progress?.preparing ?? false, scopeLabel,
      startSetDraft, handleFollowUp, close: () => controllerRef.current?.close() },
    surface: request ? <Suspense fallback={null}><AskSetRuntime {...options} request={request} bind={bind} onOpenChange={setOpen} onStatusChange={onStatusChange} onScopeLabelChange={setScopeLabel} /></Suspense> : null,
  };
}
