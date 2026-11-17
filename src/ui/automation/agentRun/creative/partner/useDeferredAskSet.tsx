import { Suspense, useCallback, useRef, useState } from 'react';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import type { useAskSetController } from './useAskSetController';

const AskSetRuntime = retryableSurface(async () => ({ default: (await import('./AskSetRuntime')).AskSetRuntime }), 'Set Review', 'inline');
type Controller = ReturnType<typeof useAskSetController>;
export interface AskSetRequest { readonly id: number; readonly intent: AskSetCompiledIntent }

/** Ordinary Ask owns only an inert door; the controller and photo pipeline mount on a set request. */
export function useDeferredAskSet(options: {
  readonly actions: CanvasActions | null;
  readonly visible: boolean;
  readonly onReply: (reply: string, drafted: boolean) => void;
  readonly engineCost: AskSetReviewSurfaceProps['engineCost'];
}) {
  const controllerRef = useRef<Controller | null>(null);
  const [request, setRequest] = useState<AskSetRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const startSetDraft = useCallback((intent: AskSetCompiledIntent) => {
    setOpen(true);
    setRequest(previous => ({ id: (previous?.id ?? 0) + 1, intent }));
  }, []);
  const handleFollowUp = useCallback(async (text: string, onAccepted?: () => void) =>
    controllerRef.current?.handleFollowUp(text, onAccepted) ?? false, []);
  const bind = useCallback((controller: Controller | null) => { controllerRef.current = controller; }, []);
  return {
    askSet: { view: { open }, status, startSetDraft, handleFollowUp },
    surface: request ? <Suspense fallback={null}><AskSetRuntime {...options} request={request} bind={bind} onOpenChange={setOpen} onStatusChange={setStatus} /></Suspense> : null,
  };
}
