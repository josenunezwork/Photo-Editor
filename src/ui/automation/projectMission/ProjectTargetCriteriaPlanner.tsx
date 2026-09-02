import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  PROJECT_TARGET_CRITERIA_PLANNING_MAX_TEXT_CHARS,
  type ProjectTargetCriteriaPlanningResult,
} from '@/lib/automation/project/projectTargetCriteriaPlanningContract';
import type {
  ProjectTargetCriteriaV1,
} from '@/lib/automation/project/projectTargetCriteria';
import { formatProjectTargetCriteriaReview } from './projectTargetCriteriaReview';
export { formatProjectTargetCriteriaReview } from './projectTargetCriteriaReview';

export type ProjectTargetCriteriaPlannerPhase =
  | 'draft'
  | 'requesting'
  | 'review-criteria'
  | 'visual'
  | 'unsupported'
  | 'failed'
  | 'cancelled';

export interface ProjectTargetCriteriaPlannerProps {
  /** Changing this invalidates and aborts any detached interpretation attempt. */
  readonly invalidationKey: string;
  /** Receives only locally revalidated criteria after the user explicitly replaces the local rules. */
  readonly onApply: (criteria: ProjectTargetCriteriaV1) => void;
  readonly onApplied?: () => void;
  readonly onPlanningChange?: (busy: boolean) => void;
  /** Test seam; production uses the dynamically imported development companion. */
  readonly requestCriteria?: ProjectTargetCriteriaPlannerRequest;
}

export type ProjectTargetCriteriaPlannerRequest = (
  request: Readonly<{ allowRemoteContent: true; criteriaText: string }>,
  options: Readonly<{ signal: AbortSignal }>,
) => Promise<ProjectTargetCriteriaPlanningResult>;

/**
 * The small, testable interpretation-attempt boundary. The callback is deliberately
 * synchronous so the caller consumes consent before the request promise starts.
 */
export async function requestProjectTargetCriteriaPlannerProposal({
  criteriaText,
  onConsentConsumed,
  request,
  signal,
}: Readonly<{
  criteriaText: string;
  onConsentConsumed: () => void;
  request: ProjectTargetCriteriaPlannerRequest;
  signal: AbortSignal;
}>): Promise<ProjectTargetCriteriaPlanningResult> {
  onConsentConsumed();
  return request({ allowRemoteContent: true, criteriaText }, { signal });
}

function resultPhase(result: ProjectTargetCriteriaPlanningResult): ProjectTargetCriteriaPlannerPhase {
  return result.kind === 'criteria'
    ? 'review-criteria'
    : result.kind === 'requires-visual-review'
      ? 'visual'
      : 'unsupported';
}

const FAILURE_COPY = 'We couldn’t interpret the rule. The criteria sentence may have been sent in up to two bounded requests for this one interpretation attempt if a correction was needed; no project metadata was attached automatically, but details typed into that sentence may have been sent. Review and try again.';

/**
 * A development-only helper for a *single*, user-reviewed criteria sentence.
 * It never receives project membership or thumbnails and cannot replace local
 * rules until the compiled local AST is reviewed and explicitly accepted.
 */
export function ProjectTargetCriteriaPlanner({ invalidationKey, onApply, onApplied, onPlanningChange, requestCriteria }: ProjectTargetCriteriaPlannerProps) {
  const [criteriaText, setCriteriaText] = useState('');
  const [consented, setConsented] = useState(false);
  const [phase, setPhase] = useState<ProjectTargetCriteriaPlannerPhase>('draft');
  // Invalidation samples the live phase but must not subscribe to phase
  // transitions: only a changed key aborts and resets the planning attempt.
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const [result, setResult] = useState<ProjectTargetCriteriaPlanningResult | null>(null);
  const [sentCriteriaText, setSentCriteriaText] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const operationRef = useRef(0);
  const mountedRef = useRef(true);
  const onPlanningChangeRef = useRef(onPlanningChange);
  const latestInvalidationRef = useRef(invalidationKey);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const outcomeRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    onPlanningChangeRef.current = onPlanningChange;
  }, [onPlanningChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      operationRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      onPlanningChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    onPlanningChangeRef.current?.(phase === 'requesting');
    return () => onPlanningChangeRef.current?.(false);
  }, [phase]);

  useEffect(() => {
    if (latestInvalidationRef.current === invalidationKey) return;
    latestInvalidationRef.current = invalidationKey;
    operationRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    onPlanningChangeRef.current?.(false);
    setConsented(false);
    setResult(null);
    if (phaseRef.current === 'requesting') {
      setPhase('cancelled');
    } else {
      setSentCriteriaText(null);
      setPhase('draft');
    }
  }, [invalidationKey]);

  useEffect(() => {
    if (phase === 'review-criteria') reviewRef.current?.focus({ preventScroll: true });
    if (phase === 'visual' || phase === 'unsupported' || phase === 'failed' || phase === 'cancelled') outcomeRef.current?.focus({ preventScroll: true });
  }, [phase]);

  const discard = () => {
    operationRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    onPlanningChangeRef.current?.(false);
    setResult(null);
    setSentCriteriaText(null);
    setConsented(false);
    setPhase('draft');
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const cancelActiveRequest = () => {
    if (phase !== 'requesting') return;
    operationRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    onPlanningChangeRef.current?.(false);
    setConsented(false);
    setResult(null);
    setPhase('cancelled');
  };

  const acknowledgeCancelledRequest = () => {
    setSentCriteriaText(null);
    setPhase('draft');
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const normalizedCriteriaText = criteriaText.normalize('NFC').trim();

  const requestPlanning = async () => {
    if (phase === 'requesting' || !consented || normalizedCriteriaText.length === 0) return;
    const operation = operationRef.current + 1;
    operationRef.current = operation;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const request: ProjectTargetCriteriaPlannerRequest = requestCriteria
        ?? ((requestInput, options) => import('@/lib/automation/provider/projectTargetCriteriaCompanion')
          .then(({ requestProjectTargetCriteriaCompanion }) => requestProjectTargetCriteriaCompanion(requestInput, options)));
      const next = await requestProjectTargetCriteriaPlannerProposal({
        criteriaText: normalizedCriteriaText,
        onConsentConsumed: () => {
          // Consent is single-use: clear it before the request promise starts.
          setConsented(false);
          setResult(null);
          setSentCriteriaText(normalizedCriteriaText);
          setPhase('requesting');
          onPlanningChangeRef.current?.(true);
        },
        request,
        signal: controller.signal,
      });
      if (!mountedRef.current || operationRef.current !== operation || controller.signal.aborted) return;
      setResult(next);
      setPhase(resultPhase(next));
    } catch {
      if (!mountedRef.current || operationRef.current !== operation || controller.signal.aborted) return;
      setResult(null);
      setPhase('failed');
    } finally {
      if (operationRef.current === operation) {
        controllerRef.current = null;
        onPlanningChangeRef.current?.(false);
      }
    }
  };

  const criteria = result?.kind === 'criteria' ? result.criteria : null;
  const inputError = normalizedCriteriaText.length === 0 ? 'Describe one local matching rule before requesting help.' : null;
  const canRequest = phase === 'draft' && consented && !inputError;
  const updateText = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setCriteriaText(event.target.value);
    // A checkbox authorizes only the exact sentence reviewed above.
    setConsented(false);
    if (phase !== 'draft') discard();
  };

  return <section aria-labelledby="project-target-criteria-helper-heading" className="grid min-w-0 gap-3 rounded border border-border bg-input p-3" data-project-target-criteria-planner>
    <header className="min-w-0"><h2 className="text-[12px] font-medium text-primary" id="project-target-criteria-helper-heading">Gemini Rule Helper</h2><p className="mt-1 text-[11px] leading-4 text-secondary">Development only. Review one short matching sentence before one interpretation attempt. The sentence may be sent in up to two bounded requests if one correction is needed. No project metadata is attached automatically; any details typed into the sentence itself are sent with that sentence.</p></header>
    {phase === 'draft' || phase === 'requesting' ? <>
      <label className="grid min-w-0 gap-1 text-[11px] text-secondary"><span>Describe local match rules</span><textarea aria-describedby="project-target-criteria-helper-boundary" aria-invalid={Boolean(inputError && criteriaText.length > 0)} className="focus-ring min-h-24 w-full min-w-0 resize-y rounded border border-border bg-panel p-2 text-[12px] text-primary" disabled={phase === 'requesting'} maxLength={PROJECT_TARGET_CRITERIA_PLANNING_MAX_TEXT_CHARS} onChange={updateText} placeholder="For example: picked landscape photos rated at least 4 stars" ref={inputRef} value={criteriaText} /></label>
      <p className="text-[11px] leading-4 text-secondary" id="project-target-criteria-helper-boundary">This helper can only propose local metadata rules. Visual or subject criteria stop for local review; this request never selects or edits images.</p>
      {normalizedCriteriaText ? <section aria-label="Exact sentence for remote interpretation" className="rounded border border-border bg-panel p-2"><p className="text-[11px] text-secondary">Exact normalized sentence for this interpretation attempt:</p><output className="mt-1 block break-words text-[12px] text-primary">{normalizedCriteriaText}</output></section> : null}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[12px] text-primary"><input checked={consented} disabled={phase === 'requesting'} onChange={(event) => setConsented(event.target.checked)} type="checkbox" />I approve this interpretation attempt, including up to two bounded remote requests if one correction is needed.</label>
      {inputError && criteriaText.length > 0 ? <p className="rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary" role="alert">{inputError}</p> : null}
      <div className="flex flex-wrap gap-2"><button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={!canRequest} onClick={() => { void requestPlanning(); }} type="button">{phase === 'requesting' ? 'Interpreting Rule…' : 'Interpret Local Rule'}</button>{phase === 'requesting' ? <button className="focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={cancelActiveRequest} type="button">Cancel Rule Request</button> : null}</div>
    </> : null}
    {phase === 'review-criteria' && criteria ? <section aria-labelledby="project-target-criteria-review-heading" className="grid gap-3 rounded border border-accent-muted bg-accent-surface p-3"><h3 className="text-[12px] font-medium text-primary" id="project-target-criteria-review-heading" ref={reviewRef} tabIndex={-1}>Review Proposed Local Rules</h3><p className="text-[11px] leading-4 text-secondary">Sent sentence: <output className="break-words text-primary">{sentCriteriaText}</output></p><ul className="grid gap-1 text-[11px] leading-4 text-secondary">{formatProjectTargetCriteriaReview(criteria).map((line) => <li key={line}>{line}</li>)}</ul><p className="text-[11px] leading-4 text-secondary">Replacing rules updates only the local match form. It does not select targets or start treatment.</p><div className="flex flex-wrap gap-2"><button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover" onClick={() => { onApply(criteria); onApplied?.(); discard(); }} type="button">Replace Local Match Rules</button><button className="focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={discard} type="button">Discard</button></div></section> : null}
    {phase === 'visual' ? <section className="grid gap-3 rounded border border-border bg-panel p-3"><p className="text-[11px] leading-4 text-secondary">Sent sentence: <output className="break-words text-primary">{sentCriteriaText}</output></p><p className="text-[12px] leading-5 text-primary" ref={outcomeRef} tabIndex={-1}>This sentence depends on visual image content. No images were sent and Gemini did not preselect anything. Use the manual metadata filters above, or use Back to AI Treatment below to choose photos directly.</p><button className="focus-ring min-h-11 w-fit rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={discard} type="button">Discard</button></section> : null}
    {phase === 'unsupported' ? <section className="grid gap-3 rounded border border-border bg-panel p-3"><p className="text-[11px] leading-4 text-secondary">Sent sentence: <output className="break-words text-primary">{sentCriteriaText}</output></p><p className="text-[12px] leading-5 text-primary" ref={outcomeRef} tabIndex={-1}>This sentence could not be represented as supported local match rules. No local rule was created.</p><button className="focus-ring min-h-11 w-fit rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={discard} type="button">Discard</button></section> : null}
    {phase === 'failed' ? <section className="grid gap-3 rounded border border-danger bg-danger-surface p-3"><p className="text-[11px] leading-4 text-secondary">Sent sentence: <output className="break-words text-primary">{sentCriteriaText}</output></p><p className="text-[12px] leading-5 text-primary" ref={outcomeRef} role="alert" tabIndex={-1}>{FAILURE_COPY}</p><button className="focus-ring min-h-11 w-fit rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={discard} type="button">Try Another Rule</button></section> : null}
    {phase === 'cancelled' ? <section className="grid gap-3 rounded border border-border bg-panel p-3"><p className="text-[11px] leading-4 text-secondary">Sent sentence: <output className="break-words text-primary">{sentCriteriaText}</output></p><p className="text-[12px] leading-5 text-primary" ref={outcomeRef} tabIndex={-1}>The interpretation attempt was canceled locally. Sent content cannot be retracted. No rules were applied and there is no automatic retry; fresh consent is required.</p><button className="focus-ring min-h-11 w-fit rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={acknowledgeCancelledRequest} type="button">Acknowledge and Edit Rule</button></section> : null}
  </section>;
}
