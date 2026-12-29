import { Suspense, useCallback, useRef, useState } from 'react';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type { AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import type { AskSetReplyHandler } from './askSetReplies';
import type { AskSetSampleView } from './askSetTypes';
import type { useAskSetController } from './useAskSetController';

const loadRuntime = () => import('./AskSetRuntime');
const AskSetRuntime = retryableSurface(async () => ({ default: (await loadRuntime()).AskSetRuntime }), 'Set Review', 'inline');
type Controller = ReturnType<typeof useAskSetController>;
/** A set from Ask's words (`intent`), or Ask's after-Keep repeat on a project's held photos (`repeat`). */
export type AskSetRequest = { readonly id: number; readonly onReply?: AskSetReplyHandler; readonly settle?: (started: boolean) => void }
  & ({ readonly intent: AskSetCompiledIntent; readonly firstOnly?: boolean; readonly repeat?: never } | { readonly repeat: AskProjectRepeatPlan; readonly intent?: never });

const takenRequests = new WeakSet<AskSetRequest>();
/**
 * The request to start, the first time it is taken; null after. A press makes one request and starts one set. The
 * mark is kept with the request, which the host made, not in the runtime that starts it: a runtime that runs its
 * start effect again (StrictMode's rehearsal, a hot reload) or mounts again with the same request (a Suspense retry,
 * an error boundary's reset) finds it taken and starts nothing without a new press.
 */
export function takeAskSetRequest(request: AskSetRequest): AskSetRequest | null {
  if (takenRequests.has(request)) return null;
  takenRequests.add(request);
  return request;
}

/** Ordinary Ask owns only an inert door; the controller and photo pipeline mount on a set request. */
export function useDeferredAskSet(options: {
  readonly actions: CanvasActions | null;
  readonly visible: boolean;
  readonly inline?: boolean;
  readonly onReply: AskSetReplyHandler;
  readonly onChangeWish?: (words: string) => void;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
  readonly engineCost: AskSetReviewSurfaceProps['engineCost'];
}) {
  const controllerRef = useRef<Controller | null>(null);
  const [request, setRequest] = useState<AskSetRequest | null>(null);
  // `open`: a set is live, and Ask's words go to it. `onGrid`: it paints on the project grid, so its panel review stands aside. `settled`: every draft was kept and no work remains.
  const [{ open, onGrid, settled }, setState] = useState({ open: false, onGrid: false, settled: false });
  const onOpenChange = useCallback((next: boolean, nextOnGrid: boolean, nextSettled = false) => {
    setState({ open: next, onGrid: next && nextOnGrid, settled: next && nextSettled });
  }, []);
  const [scopeLabel, setScopeLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ status: string; preparing: boolean } | null>(null);
  const onStatusChange = useCallback((status: string, preparing: boolean) => { setProgress({ status, preparing }); }, []);
  // Whether everything the live set has done ran on this device (`askSetRanOnDevice`); null with no set.
  const [ranOnDevice, setRanOnDevice] = useState<boolean | null>(null);
  const [sample, setSample] = useState<AskSetSampleView | null>(null);
  /** `firstOnly` drafts one photo of the set, which `finishSample` then carries to the rest. */
  const startSetDraft = useCallback((intent: AskSetCompiledIntent, onReply?: AskSetReplyHandler, firstOnly?: boolean) => {
    setState({ open: true, onGrid: false, settled: false });
    setProgress(null);
    setScopeLabel(null);
    setRequest(previous => ({ id: (previous?.id ?? 0) + 1, intent, onReply, ...(firstOnly ? { firstOnly } : {}) }));
  }, []);
  /**
   * The person pressed the repeat offer under a kept project photo; an engine plan still waits at the group card's
   * approval. Resolves false when the press started nothing (the set says why), so the offer can be pressed again.
   */
  const repeatKeptFix = useCallback((plan: AskProjectRepeatPlan, onReply?: AskSetReplyHandler) => new Promise<boolean>(settle => {
    setState({ open: true, onGrid: false, settled: false });
    setProgress(null);
    setScopeLabel(null);
    setRequest(previous => ({ id: (previous?.id ?? 0) + 1, repeat: plan, settle, ...(onReply ? { onReply } : {}) }));
    // Set code that cannot load starts nothing: the surface's boundary says so, and the offer comes back.
    loadRuntime().catch(() => { setState({ open: false, onGrid: false, settled: false }); settle(false); });
  }), []);
  const handleFollowUp = useCallback(async (text: string, onAccepted?: () => AskSetReplyHandler | void, singlePhotoOpen = false) =>
    controllerRef.current?.handleFollowUp(text, onAccepted, singlePhotoOpen) ?? false, []);
  const bind = useCallback((controller: Controller | null) => { controllerRef.current = controller; }, []);
  // Until a first request loads the controller nothing is remembered, so a plain request follows the selection.
  const rememberedScope = useCallback(() => controllerRef.current?.rememberedScope() ?? null, []);
  const forgetScope = useCallback(() => { controllerRef.current?.forgetScope(); }, []);
  const takesWords = useCallback((text: string, singlePhotoOpen = false) => controllerRef.current?.takesWords(text, singlePhotoOpen) ?? false, []);
  const draftCounts = useCallback(() => controllerRef.current?.draftCounts() ?? { drafts: 0, kept: 0 }, []);
  const finishSample = useCallback(() => { controllerRef.current?.finishSample(); }, []);
  return {
    askSet: { view: { open, onGrid, settled }, status: progress?.status ?? null, preparing: progress?.preparing ?? false, scopeLabel,
      sample, ranOnDevice, takesWords, draftCounts, startSetDraft, finishSample, rememberedScope, forgetScope, repeatKeptFix, handleFollowUp, close: () => controllerRef.current?.close() },
    surface: request ? <Suspense fallback={null}><AskSetRuntime {...options} request={request} bind={bind} onOpenChange={onOpenChange} onStatusChange={onStatusChange} onScopeLabelChange={setScopeLabel} onSampleChange={setSample} onRanOnDeviceChange={setRanOnDevice} /></Suspense> : null,
  };
}
