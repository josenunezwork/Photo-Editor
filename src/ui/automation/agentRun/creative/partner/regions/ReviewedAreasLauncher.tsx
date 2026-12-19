import { useCallback, useId, useLayoutEffect, useRef, useState, type ComponentType, type MutableRefObject } from 'react';
import type { CreativeAssignmentDispatchResultV1, CreativeAssignmentReviewedRegionsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativeAssignmentScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AcceptedRegionInspectionV1 } from '@/ui/canvas/agent/creativePartnerReviewedRegionInspection';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_MENU_ROW_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { reviewedAreasMatchV1, type ReviewedAreaInspectionResultV1 } from './reviewedAreasTypes';
import { REVIEWED_AREAS_COPY as COPY } from './reviewedAreasCopy';

export interface ReviewedAreasReviewProps {
  readonly snapshot: CreativeAssignmentReviewedRegionsV1;
  readonly retired: boolean;
  readonly onInspect: (acceptanceId: string, clearPreview: () => void) => ReviewedAreaInspectionResultV1;
  readonly canUse: (acceptanceId: string) => boolean;
  readonly onUse: (acceptanceId: string) => void;
}
interface Props {
  readonly session: CreativePartnerCanvasSessionV1;
  readonly view: CreativeAssignmentViewV1;
  readonly foreground: boolean;
  readonly presentation: string;
  readonly observer: MutableRefObject<(() => void) | null>;
  readonly onInput: (input: CreativeAssignmentInputV1, scopeSettled?: () => boolean,
    expectedSession?: CreativePartnerCanvasSessionV1) => CreativeAssignmentDispatchResultV1 | void;
}
interface Visit {
  readonly session: WeakRef<CreativePartnerCanvasSessionV1>;
  snapshot: CreativeAssignmentReviewedRegionsV1;
  retired: boolean;
  dispatching: CreativeAssignmentScopeV1 | null;
  inspection: AcceptedRegionInspectionV1 | null;
  acceptanceId: string | null;
  disposeDeparture: (() => void) | null;
}
interface Loaded {
  readonly visit: Visit;
  readonly body: ComponentType<ReviewedAreasReviewProps> | null;
  readonly failed: boolean;
}
interface Latest extends Props {
  readonly deliver?: (visit: Visit, body: ComponentType<ReviewedAreasReviewProps> | null) => void;
}

function loadReview(owner: WeakRef<MutableRefObject<Latest>>, pending: WeakRef<Visit>) {
  void import('./reviewed-areas-lazy/ReviewedAreasReview').then(module => {
    const visit = pending.deref();
    if (visit) owner.deref()?.current.deliver?.(visit, module.ReviewedAreasReview);
  }, () => {
    const visit = pending.deref();
    if (visit) owner.deref()?.current.deliver?.(visit, null);
  });
}

/** A visit holds metadata and a native inspection only; the composer never moves or remounts. */
export function ReviewedAreasLauncher(props: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const visitRef = useRef<Visit | null>(null);
  const latest = useRef<Latest>(props);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const root = useRef<HTMLElement | null>(null);
  const id = useId();

  const foreground = useCallback((visit?: Visit): boolean => {
    const live = latest.current;
    const shell = useAgentWorkspaceStore.getState();
    return live.foreground && document.visibilityState === 'visible' && shell.open && shell.surface === 'ask' && !shell.editorPanelsVisible
      && !!root.current?.isConnected && root.current.getClientRects().length > 0
      && (!visit || !visit.retired && visitRef.current === visit && visit.session.deref() === live.session);
  }, []);
  const releaseInspection = useCallback((visit: Visit) => {
    const inspection = visit.inspection; visit.inspection = null; visit.acceptanceId = null;
    inspection?.release();
  }, []);
  const retire = useCallback((visit: Visit) => {
    visit.retired = true;
    const dispose = visit.disposeDeparture; visit.disposeDeparture = null; dispose?.();
    releaseInspection(visit);
  }, [releaseInspection]);
  const observe = useCallback(() => {
    const visit = visitRef.current;
    if (!visit || visit.retired) return;
    const session = visit.session.deref();
    const current = session?.reviewedAreas.getSnapshot() ?? null;
    if (foreground(visit) && (visit.dispatching
      ? reviewedAreasMatchV1(visit.snapshot, current, 1, visit.dispatching)
      : reviewedAreasMatchV1(visit.snapshot, current))) return;
    retire(visit); setOutcome(COPY.stale);
  }, [foreground, retire]);
  useLayoutEffect(() => {
    const previous = latest.current;
    latest.current = { ...props, deliver(visit, body) {
      if (visitRef.current !== visit || visit.retired) return;
      if (!foreground(visit)) { retire(visit); setOutcome(COPY.stale); return; }
      if (!visit.session.deref()?.reviewedAreas.isCurrent(visit.snapshot)) { retire(visit); setOutcome(COPY.stale); return; }
      setLoaded({ visit, body, failed: body === null });
    } };
    const visit = visitRef.current;
    if (visit && !visit.retired && (previous.session !== props.session || previous.presentation !== props.presentation || !props.foreground)) {
      retire(visit); setOutcome(COPY.stale);
    }
    props.observer.current = observe;
  }, [props, foreground, observe, retire]);
  useLayoutEffect(() => () => {
    const visit = visitRef.current; visitRef.current = null;
    if (visit) retire(visit);
    props.observer.current = null;
  // The observer belongs to this mount; renders replace its callback in the layout above.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Mount cleanup retires the visit ref and the stable host observer ref.
  }, []);

  function close(owner: Element | null) {
    const visit = visitRef.current; visitRef.current = null;
    if (visit) retire(visit);
    setLoaded(null); setOutcome(null);
    if (owner && document.activeElement === owner && foreground()) trigger.current?.focus({ preventScroll: true });
  }
  function open() {
    if (!foreground()) return;
    const snapshot = latest.current.session.reviewedAreas.getSnapshot();
    if (!snapshot) { setOutcome(COPY.unavailable); return; }
    const prior = visitRef.current; if (prior) retire(prior);
    const visit: Visit = { session: new WeakRef(latest.current.session), snapshot, retired: false,
      dispatching: null, inspection: null, acceptanceId: null, disposeDeparture: null };
    visitRef.current = visit; setOutcome(null); setLoaded({ visit, body: null, failed: false });
    const depart = () => {
      if (visitRef.current !== visit || visit.retired) return;
      retire(visit); setOutcome(COPY.stale);
    };
    const visibilityChanged = () => { if (document.visibilityState !== 'visible') depart(); };
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', depart);
    visit.disposeDeparture = () => {
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('pagehide', depart);
    };
    loadReview(new WeakRef(latest), new WeakRef(visit));
  }
  function inspect(acceptanceId: string, clearPreview: () => void): ReviewedAreaInspectionResultV1 {
    const visit = visitRef.current;
    if (!visit || !foreground(visit)) return { code: 'unavailable' };
    if (visit.dispatching) return { code: 'busy' };
    releaseInspection(visit);
    const result = visit.session.deref()?.reviewedAreas.inspect(visit.snapshot, acceptanceId, clearPreview) ?? { code: 'unavailable' as const };
    if (result.code !== 'inspected') {
      setOutcome(result.code === 'busy' ? COPY.inspectionBusy : result.code === 'stale-binding' ? COPY.bindingStale : COPY.nativeUnavailable);
      return result;
    }
    visit.inspection = result.inspection; visit.acceptanceId = acceptanceId; setOutcome(null);
    return result;
  }
  function canUse(acceptanceId: string): boolean {
    const visit = visitRef.current;
    return !!visit && foreground(visit) && !visit.dispatching && visit.acceptanceId === acceptanceId
      && visit.snapshot.regions.some(region => region.acceptanceId === acceptanceId && region.polarity === 'edit-inside')
      && !!visit.inspection?.isCurrent() && !!visit.session.deref()?.reviewedAreas.isCurrent(visit.snapshot);
  }
  function useRegion(acceptanceId: string) {
    const visit = visitRef.current;
    if (!visit || !canUse(acceptanceId)) { setOutcome(COPY.stale); return; }
    const session = visit.session.deref(), inspection = visit.inspection, before = visit.snapshot;
    const region = before.regions.find(value => value.acceptanceId === acceptanceId);
    if (!session || !inspection || !region || !before.context) return;
    const scope: CreativeAssignmentScopeV1 = { kind: 'region', regionId: region.regionId };
    const noChange = before.scope.kind === 'region' && before.scope.regionId === region.regionId;
    // Consume before notification reentry; preview storage is gone before dispatch.
    visit.dispatching = scope;
    session.reviewedAreas.releasePreview();
    const settled = () => foreground(visit) && inspection.isCurrent()
      && reviewedAreasMatchV1(before, session.reviewedAreas.getSnapshot(), noChange ? 0 : 1, scope);
    let confirmed = false;
    try {
      if (!foreground(visit) || !inspection.isCurrent() || !session.reviewedAreas.isCurrent(before)) confirmed = false;
      else if (noChange) confirmed = settled();
      else {
        const result = latest.current.onInput({ type: 'set-scope', context: before.context, scope }, settled, session);
        confirmed = result?.code === 'accepted' && settled();
      }
    } catch { confirmed = false; }
    finally { visit.dispatching = null; releaseInspection(visit); }
    if (visitRef.current !== visit) return;
    if (confirmed) {
      const after = session.reviewedAreas.getSnapshot();
      if (after) visit.snapshot = after;
      setLoaded(current => current?.visit === visit ? { ...current } : current);
      setOutcome(noChange ? COPY.alreadyActive : COPY.used);
    } else { retire(visit); setOutcome(COPY.unconfirmed); }
  }
  const Body = loaded?.body;
  const currentScope = props.view.scope;
  return <section ref={root} className="grid min-w-0 gap-2" aria-label={COPY.title} onKeyDown={event => {
    if (!loaded || event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault(); event.stopPropagation(); close(event.target instanceof Element ? event.target : null);
  }}>
    <button ref={trigger} type="button" className={ASK_MENU_ROW_CLASS} aria-expanded={loaded !== null}
      aria-controls={loaded ? id : undefined} onClick={event => { if (loaded) close(event.currentTarget); else open(); }}>{loaded ? COPY.close : COPY.open}</button>
    {loaded ? <div id={id} className="grid min-w-0 gap-2 rounded bg-panel-raised p-2.5">
      {Body ? <Body snapshot={loaded.visit.snapshot} retired={loaded.visit.retired} onInspect={inspect} canUse={canUse} onUse={useRegion} />
        : <p className={!loaded.visit.retired && !loaded.failed ? 'p-6 text-center text-[12px] text-secondary' : 'text-[12px] text-secondary'}>{loaded.visit.retired ? COPY.stale : loaded.failed ? COPY.loadFailed : COPY.loading}</p>}
      <p className="break-words text-[11px] text-secondary">{currentScope.kind === 'whole-photo' ? COPY.whole : COPY.target(currentScope.regionId)}</p>
    </div> : null}
    <p role="status" aria-live="polite" className="text-[12px] text-secondary">{outcome}</p>
  </section>;
}
