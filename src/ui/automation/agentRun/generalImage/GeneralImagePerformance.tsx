import type { ReactNode } from 'react';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImagePerformance } from './generalImagePerformanceSummary';
import { GENERAL_IMAGE_PERFORMANCE_COPY as COPY } from './generalImagePerformanceCopy';

/** A closed row that keeps the long explanation of some numbers one step away from them (UX10 B4). */
export function GeneralImageAboutNumbers({ children }: Readonly<{ children: ReactNode }>) {
  return <details className="text-[11px] leading-4 text-secondary">
    <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center text-[11px] text-secondary">{COPY.aboutNumbers}</summary>
    <div className="grid gap-1 pb-2">{children}</div>
  </details>;
}

export function GeneralImagePerformance({ view, now }: Readonly<{ view: GeneralImageTaskView; now: number }>) {
  const metrics = generalImagePerformance(view, now);
  return <details className="border-t border-border text-[11px] leading-4 text-secondary">
    <summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-[12px] text-primary">{COPY.title}</summary>
    <div className="grid gap-2 pb-2">
      <p className="tabular-nums text-primary">{COPY.elapsed(metrics.elapsedMs)}</p>
      {metrics.completedHolds > 0 ? <p>{COPY.held(metrics.heldMs, metrics.completedHolds)}</p> : null}
      {metrics.openHold ? <p>{COPY.openHold}</p> : null}
      {metrics.stages.length ? <ul className="grid gap-1">{metrics.stages.map(stage => <li key={stage.stage}>{COPY.stage(stage.stage, stage.count)}</li>)}</ul> : <p>{COPY.noStages}</p>}
      {metrics.routes.length ? <ul className="grid gap-2">{metrics.routes.map(route => <li key={route.route} className="grid gap-0.5 border-l-2 border-border pl-2"><span className="text-primary">{COPY.route(route.route)} · {COPY.receipts(route.count)}</span>{route.observedCount > 0 ? <span>{COPY.observed(route.estimatedMicros, route.observedCount)}</span> : null}{route.unknownCount > 0 ? <span>{COPY.unknown(route.unknownReservedMicros, route.unknownCount)}</span> : null}</li>)}</ul> : <p>{COPY.noReceipts}</p>}
      <GeneralImageAboutNumbers><p>{COPY.elapsedMeaning}</p><p>{COPY.stagesMeaning}</p><p>{COPY.receiptMeaning}</p></GeneralImageAboutNumbers>
    </div>
  </details>;
}
