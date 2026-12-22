import { useEffect, useState } from 'react';

import { CheckCircle2, ChevronDown, ChevronUp, CircleAlert, X } from 'lucide-react';

import {
  AI_TREATMENT_PROGRESS_EVENT,
  isAiTreatmentProgressEventDetail,
  type AiTreatmentProgressEventDetail,
} from '@/lib/automation/project/aiTreatmentEvents';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { energyView } from '@/ui/primitives/energy';
import { Tooltip } from '@/ui/primitives/Tooltip';

const SPIN_WORKING = energyView('working');

const TERMINAL_STAGES = new Set(['canary-ready', 'completed', 'failed']);
export const AI_TREATMENT_OVERLAY_CONTROL_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex min-h-11 min-w-11 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';

export interface AiTreatmentRunOverlayProps {
  /** Lets the global floating-control stack avoid covering live run feedback. */
  onVisibilityChange?: (visible: boolean) => void;
}

export function aiTreatmentProgressLabel(detail: AiTreatmentProgressEventDetail): string {
  return `${Math.min(detail.targetIndex, detail.targetCount).toString()} of ${detail.targetCount.toString()}`;
}

export function aiTreatmentCanDismiss(stage: AiTreatmentProgressEventDetail['stage']): boolean {
  return TERMINAL_STAGES.has(stage);
}

export function aiTreatmentPreviewLabel(label: 'Before' | 'Canary', targetName: string): string {
  return `${label} · ${targetName}`;
}

function statusTitle(stage: AiTreatmentProgressEventDetail['stage']): string {
  if (stage === 'canary-ready') return 'Canary Ready';
  if (stage === 'completed') return 'Treatment Complete';
  if (stage === 'failed') return 'Treatment Needs Attention';
  if (stage === 'rolling-out') return 'Rolling Out Treatment';
  if (stage === 'applying') return 'Applying Treatment';
  if (stage === 'planning') return 'Planning Treatment';
  return 'Preparing Treatment';
}

function preview(detail: AiTreatmentProgressEventDetail, label: 'Before' | 'Canary', src?: string) {
  const previewLabel = aiTreatmentPreviewLabel(label, detail.targetName);
  return (
    <figure className="min-w-0 rounded border border-border bg-input p-2">
      <figcaption className="mb-1.5 text-[11px] font-medium text-secondary">{previewLabel}</figcaption>
      {/* The unavailable branch carries no aria-label: a roleless div is role=generic,
          where ARIA 1.2 prohibits naming, and the sentence it tried to add is already
          read from the figcaption above plus this element's own text. */}
      {src ? <img alt={`${previewLabel} preview`} className="aspect-[4/3] w-full rounded bg-canvas object-contain" src={src} /> : <div className="flex aspect-[4/3] items-center justify-center rounded bg-canvas px-3 text-center text-[11px] text-on-canvas">Preview unavailable</div>}
    </figure>
  );
}

/** Browser-only run feedback. Image URLs are kept only in React memory and never persisted. */
export function AiTreatmentRunOverlay({ onVisibilityChange }: AiTreatmentRunOverlayProps) {
  const [detail, setDetail] = useState<AiTreatmentProgressEventDetail | null>(null);
  const [comparisonExpanded, setComparisonExpanded] = useState(true);

  useEffect(() => {
    const onProgress = (event: Event) => {
      if (event instanceof CustomEvent && isAiTreatmentProgressEventDetail(event.detail)) {
        setDetail(event.detail);
        if (event.detail.stage === 'canary-ready') setComparisonExpanded(true);
      }
    };
    window.addEventListener(AI_TREATMENT_PROGRESS_EVENT, onProgress);
    return () => window.removeEventListener(AI_TREATMENT_PROGRESS_EVENT, onProgress);
  }, []);

  useEffect(() => {
    onVisibilityChange?.(detail !== null);
  }, [detail, onVisibilityChange]);

  useEffect(() => () => onVisibilityChange?.(false), [onVisibilityChange]);

  if (!detail) return null;

  const canaryReady = detail.stage === 'canary-ready';
  const expanded = canaryReady && comparisonExpanded;
  const dismissable = aiTreatmentCanDismiss(detail.stage);
  const failed = detail.stage === 'failed';

  return (
    <section
      aria-atomic="true"
      aria-label="AI treatment run"
      aria-live={failed ? 'assertive' : 'polite'}
      className={`fixed bottom-3 left-3 z-cover w-[calc(100vw-1.5rem)] rounded-floating border border-hairline bg-panel-raised p-3 text-primary shadow-floating sm:bottom-4 sm:left-auto sm:right-4 sm:w-[23rem] ${expanded ? 'sm:w-[38rem]' : ''}`}
      data-ai-treatment-run={detail.runId}
    >
      <div className="flex items-start gap-2">
        {failed ? <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-danger" /> : detail.stage === 'completed' ? <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 animate-done text-accent" /> : <span aria-hidden="true" className="mt-0.5 inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={false} /></span>}
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold">{statusTitle(detail.stage)}</p>
          <p className="mt-0.5 truncate text-[11px] text-secondary">{detail.targetName} · {aiTreatmentProgressLabel(detail)}</p>
        </div>
        {canaryReady ? <Tooltip content={expanded ? 'Hide comparison' : 'Show comparison'} side="top"><button aria-expanded={expanded} aria-label={expanded ? 'Collapse canary comparison' : 'Expand canary comparison'} className={AI_TREATMENT_OVERLAY_CONTROL_CLASS} onClick={() => setComparisonExpanded((open) => !open)} type="button">{expanded ? <ChevronDown aria-hidden="true" className="h-4 w-4" /> : <ChevronUp aria-hidden="true" className="h-4 w-4" />}</button></Tooltip> : null}
        {dismissable ? <Tooltip content="Dismiss" side="top"><button aria-label="Dismiss AI treatment run" className={AI_TREATMENT_OVERLAY_CONTROL_CLASS} onClick={() => setDetail(null)} type="button"><X aria-hidden="true" className="h-4 w-4" /></button></Tooltip> : null}
      </div>
      <p className="mt-2 text-[12px] leading-5 text-secondary">{detail.message}</p>
      {expanded ? <>
        <p className="mt-2 text-[11px] leading-4 text-muted">Goal: {detail.goal}. Rollout is held until you explicitly approve it in the companion workflow.</p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {preview(detail, 'Before', detail.beforeDataUrl)}
          {preview(detail, 'Canary', detail.afterDataUrl)}
        </div>
      </> : null}
    </section>
  );
}
