import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImagePerformance } from './generalImagePerformanceSummary';
import { GENERAL_IMAGE_PERFORMANCE_COPY as COPY } from './generalImagePerformanceCopy';

export function GeneralImagePerformance({ view, now }: Readonly<{ view: GeneralImageTaskView; now: number }>) {
  const metrics = generalImagePerformance(view, now);
  return <details className="border-t border-border text-[11px] leading-4 text-secondary">
    <summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-[12px] text-primary">{COPY.title}</summary>
    <div className="grid gap-2 pb-2">
      <p className="tabular-nums text-primary">{COPY.elapsed(metrics.elapsedMs)}</p>
      <p>{COPY.elapsedMeaning}</p>
      {metrics.completedHolds > 0 ? <p>{COPY.held(metrics.heldMs, metrics.completedHolds)}</p> : null}
      {metrics.openHold ? <p>{COPY.openHold}</p> : null}
      <p>{COPY.stagesMeaning}</p>
      {metrics.stages.length ? <ul className="grid gap-1">{metrics.stages.map(stage => <li key={stage.stage}>{COPY.stage(stage.stage, stage.count)}</li>)}</ul> : <p>{COPY.noStages}</p>}
      <p>{COPY.receiptMeaning}</p>
      {metrics.routes.length ? <ul className="grid gap-2">{metrics.routes.map(route => <li key={route.route} className="grid gap-0.5 border-l-2 border-border pl-2"><span className="text-primary">{COPY.route(route.route)} · {COPY.receipts(route.count)}</span>{route.observedCount > 0 ? <span>{COPY.observed(route.estimatedMicros, route.observedCount)}</span> : null}{route.unknownCount > 0 ? <span>{COPY.unknown(route.unknownReservedMicros, route.unknownCount)}</span> : null}</li>)}</ul> : <p>{COPY.noReceipts}</p>}
    </div>
  </details>;
}
