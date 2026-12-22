import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CreativePartnerSeriesRuntimeV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import { peekCreativePartnerSeriesRuntimeV1 } from '@/ui/automation/agentRun/creative/partner/creativePartnerSeriesHost';
import { peekSeriesReviewController } from '@/ui/automation/agentRun/creative/partner/series/seriesReviewControllers';
import type { SeriesReviewController } from '@/ui/automation/agentRun/creative/partner/series/seriesReviewController';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ActivityPanel } from './ActivityPanel';
import { ACTIVITY_COPY as COPY, type ActivitySavedReadState } from './activityCopy';
import { projectSeriesActivities, type ActivityCardView, type ActivityReviewTarget, type SavedSeriesReviewView } from './activityProjection';

const noSubscription = () => () => undefined;
const noView = () => null;

/**
 * Visible Ask Activity observes retained work without creating it. Each gesture uses
 * its displayed card's provenance and rechecks the retained binding before live routing.
 * Saved metadata cannot become a live action; see ADR 0084 for runtime ownership.
 */
export function AskActivityBridge({ assignment, pausedEngine = null, savedSeries, savedReadState, onOpenAssignment, onStopAssignment,
  onOpenSavedSeries, onOpenLiveSeries, onOpenPausedEngine }: {
  readonly assignment: ActivityCardView | null;
  /** The paused engine request's card (`projectPausedEngineActivity`), or null when no request is paused. */
  readonly pausedEngine?: ActivityCardView | null;
  /** Shows the paused request where it waits; it neither resumes nor sends anything. */
  readonly onOpenPausedEngine?: () => void;
  readonly savedSeries: readonly SavedSeriesReviewView[];
  readonly savedReadState: ActivitySavedReadState;
  readonly onOpenAssignment: (id: string) => void;
  readonly onStopAssignment: (id: string) => void;
  readonly onOpenSavedSeries: (id: string) => void;
  readonly onOpenLiveSeries: (runtime: CreativePartnerSeriesRuntimeV1, controller: SeriesReviewController, id: string) => boolean;
}) {
  const runtime = peekCreativePartnerSeriesRuntimeV1();
  const controller = runtime ? peekSeriesReviewController(runtime) : null;
  const view = useSyncExternalStore(controller?.subscribe ?? noSubscription, controller?.getView ?? noView, noView);
  const mounted = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const projection = projectSeriesActivities(view, savedSeries);
  const cards = [...(pausedEngine ? [pausedEngine] : []), ...(assignment ? [assignment] : []), ...projection.cards];
  const bindingIsCurrent = () => mounted.current && runtime !== null && controller !== null
    && peekCreativePartnerSeriesRuntimeV1() === runtime && peekSeriesReviewController(runtime) === controller;
  const openReview = (target: ActivityReviewTarget) => {
    if (!mounted.current) return;
    // The card reference binds the origin rendered for this gesture, including stale callbacks.
    const card = cards.find(entry => entry.review === target);
    if (!card) return;
    setRefusal(null);
    if (target.kind === 'assignment') { onOpenAssignment(target.id); return; }
    if (target.kind === 'engine') { onOpenPausedEngine?.(); return; }
    if (target.kind !== 'series') return;
    if (card.origin === 'metadata') { onOpenSavedSeries(target.id); return; }
    if (card.origin !== 'live' || !bindingIsCurrent() || !runtime || !controller) {
      setRefusal(COPY.liveReviewUnavailable); return;
    }
    try {
      const result = controller.showLiveReview(target.id);
      if (!mounted.current) return;
      if (result !== 'opened') {
        setRefusal(result === 'busy' ? ASK_REFUSAL_COPY.busy : COPY.liveReviewUnavailable); return;
      }
      if (!bindingIsCurrent() || !onOpenLiveSeries(runtime, controller, target.id)) setRefusal(COPY.liveReviewUnavailable);
    } catch {
      if (mounted.current) setRefusal(COPY.liveReviewUnavailable);
    }
  };
  const stop = (target: ActivityReviewTarget) => {
    if (!mounted.current) return;
    const card = cards.find(entry => entry.review === target);
    if (!card?.canStop || card.origin !== 'live') return;
    if (target.kind === 'assignment') { onStopAssignment(target.id); return; }
    if (target.kind !== 'series') return;
    if (!bindingIsCurrent() || !controller) { setRefusal(COPY.liveStopUnavailable); return; }
    const current = controller.getView();
    const snapshot = [current.snapshot, ...current.otherSeries].find(entry => entry.preparation?.scope.seriesId === target.id);
    if (!snapshot?.busy || snapshot.stopRequested) { setRefusal(COPY.liveStopUnavailable); return; }
    setRefusal(null); controller.stop(target.id);
  };
  return <>
    <ActivityPanel embedded cards={cards} savedReadState={savedReadState}
      reviewUnavailableReasonsByKey={projection.reviewUnavailableReasonsByKey} onOpenReview={openReview} onStop={stop} />
    {refusal ? <p role="status" className="text-[12px] leading-5 text-secondary">{refusal}</p> : null}
  </>;
}
