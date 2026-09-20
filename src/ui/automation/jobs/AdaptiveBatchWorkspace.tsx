import { useEffect, useMemo, useRef, useState } from 'react';
import { countNoun } from '@/lib/shell/copyFormat';

import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import { automationRecipeStats } from '@/lib/automation/recipe/recipeStats';
import { type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import {
  createAdaptiveOpacityEnvelope,
  inspectAdaptiveCanary,
  runAdaptiveCanary,
  type AdaptiveCanaryResult,
} from '@/lib/automation/project/jobs/adaptiveCanary';
import type { AdaptiveGoalEnvelopeV1 } from '@/lib/automation/project/jobs/goalEnvelope';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectAutomationPlan, ProjectAutomationSubmission } from '@/ui/automation/projectMission/projectAutomationModel';
import { projectAutomationAdaptiveSubmission, projectAutomationInvocationId } from '@/ui/automation/projectMission/projectAutomationModel';

type Stage = 'scope' | 'configure' | 'inspecting' | 'proposal' | 'canary-running' | 'review';

/** Maintains the reviewed project order regardless of checkbox click order. */
export function adaptiveOrderedTargetSubset(eligibleIds: readonly string[], currentIds: readonly string[], changedId: string, selected: boolean): readonly string[] {
  const wanted = new Set(currentIds);
  if (selected) wanted.add(changedId); else wanted.delete(changedId);
  return eligibleIds.filter((id) => wanted.has(id)).slice(0, 1000);
}

export interface AdaptiveBatchWorkspaceProps {
  readonly project: LibraryProject;
  readonly plan: ProjectAutomationPlan | null;
  /** No runtime means static/unsupported builds fail closed with an explanation. */
  readonly runtime?: AutomationRuntime;
  readonly onApprove: (submission: ProjectAutomationSubmission) => Promise<void>;
  /** Reserves the parent close fence before WebCrypto seals the one-use canary. */
  readonly onApprovalStart?: () => boolean;
  readonly onApprovalCancelled?: () => void;
  readonly onBusyChange?: (busy: boolean) => void;
}

/** Reader-first Project L entry point. Its only operation is bounded active
 * layer opacity; it neither requests a provider nor writes to Library. */
export function AdaptiveBatchWorkspace({ project, plan, runtime, onApprove, onApprovalStart, onApprovalCancelled, onBusyChange }: AdaptiveBatchWorkspaceProps) {
  const [stage, setStage] = useState<Stage>('scope');
  const eligibleDocuments = (plan?.documentRefIds ?? []).map((id) => project.documents.find((document) => document.id === id)).filter((document): document is NonNullable<typeof document> => Boolean(document));
  const [targetIds, setTargetIds] = useState<readonly string[]>(() => eligibleDocuments.slice(0, 1000).map((document) => document.id));
  const [selectedId, setSelectedId] = useState(() => targetIds[0] ?? '');
  const [result, setResult] = useState<AdaptiveCanaryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const inspectRef = useRef<HTMLButtonElement>(null);
  const runRef = useRef<HTMLButtonElement>(null);
  const approveRef = useRef<HTMLButtonElement>(null);
  const [envelope, setEnvelope] = useState<AdaptiveGoalEnvelopeV1 | null>(null);
  useEffect(() => { let active = true; void createAdaptiveOpacityEnvelope(targetIds.length).then((next) => { if (active) setEnvelope(next); }); return () => { active = false; }; }, [targetIds.length]);
  const selectedTargets = eligibleDocuments.filter((document) => targetIds.includes(document.id));
  const scopedProject = useMemo(() => ({ ...project, documents: project.documents.filter((document) => targetIds.includes(document.id)) }), [project, targetIds]);
  useEffect(() => { onBusyChange?.(stage === 'inspecting' || stage === 'canary-running'); }, [onBusyChange, stage]);
  useEffect(() => { if (stage === 'configure') inspectRef.current?.focus(); if (stage === 'proposal') runRef.current?.focus(); if (stage === 'review') approveRef.current?.focus(); }, [stage]);
  const selected = selectedTargets.find((document) => document.id === selectedId) ?? null;
  const adaptivePlan = plan ? {
    ...plan, documentRefIds: [...targetIds],
    recipe: {
      id: 'adaptive-opacity-export-v1', name: 'Adaptive Opacity Export', loop: 'proofing-handoff' as const,
      description: 'Local adaptive opacity treatment with a transparent PNG export.',
      tags: ['adaptive', 'local-only', 'export'], steps: [{ type: 'export' as const, export: { fileSuffix: 'adaptive', format: 'png' as const, scale: 1, background: 'transparent' as const } }],
    } satisfies AutomationRecipe,
    reviewedSteps: [{ index: 1, label: 'Export transparent PNG at 1× with “-adaptive” suffix', detail: null, type: 'export' as const }],
    stats: automationRecipeStats({ steps: [{ type: 'export' as const, export: { fileSuffix: 'adaptive', format: 'png' as const, scale: 1, background: 'transparent' as const } }] }),
  } : null;
  const invalid = () => { setResult(null); setError(null); };
  const inspect = async () => {
    if (!runtime || !selected || !envelope) return;
    setStage('inspecting'); setError(null); invalid();
    try { const next = await inspectAdaptiveCanary({ project: scopedProject, documentRefId: selected.id, envelope, runtime }); setResult(next); setStage('proposal'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Local inspection failed.'); setStage('configure'); }
  };
  const run = async () => {
    if (!runtime || !selected || !result || !envelope) return;
    setStage('canary-running'); setError(null);
    try { setResult(await runAdaptiveCanary({ project: scopedProject, documentRefId: selected.id, envelope, runtime }, result)); setStage('review'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Disposable test failed.'); setStage('proposal'); }
  };
  const approve = async () => {
    if (!adaptivePlan || !result || !envelope || approving || onApprovalStart?.() === false) return;
    setApproving(true);
    let submitted = false;
    try { await onApprove(await projectAutomationAdaptiveSubmission(adaptivePlan, projectAutomationInvocationId(), result, scopedProject, envelope)); submitted = true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Adaptive Batch Treatment could not be queued.'); }
    finally { setApproving(false); if (!submitted) onApprovalCancelled?.(); }
  };
  const targetLimit = envelope?.maxTargets ?? Math.min(targetIds.length, 1000);
  return <section className="mt-6 rounded border border-accent-muted bg-accent-surface p-4" aria-labelledby="adaptive-batch-title">
    <h2 className="text-sm font-semibold" id="adaptive-batch-title">Adaptive Batch Treatment</h2>
    <p className="mt-1 text-[12px] leading-5 text-secondary">Local-only, provider-free active-layer opacity treatment. Originals are preserved; batch outputs are new browser downloads. No pixels, project files, Library records, or raw goals leave this device.</p>
    <dl className="mt-3 grid gap-2 text-[11px] text-secondary sm:grid-cols-2"><div><dt className="text-muted">Targets</dt><dd>{countNoun(targetIds.length, 'reviewed target')} · maximum {targetLimit}</dd></div><div><dt className="text-muted">Limits</dt><dd>1 local mutation per target · 1 local sample</dd></div><div><dt className="text-muted">Operation</dt><dd>Active-layer opacity only (1–9,999 basis points)</dd></div><div><dt className="text-muted">Output</dt><dd>Transparent PNG, 1×, “-adaptive” suffix</dd></div>{result ? <div className="sm:col-span-2"><dt className="text-muted">Envelope fingerprint</dt><dd className="break-all font-mono">{result.fingerprint.slice(0, 12)}…</dd></div> : null}</dl>
    {/* Every control below is min-h-11 (44px), the house floor. These were h-10
        and the target rows were min-h-6; each one gates a batch that mutates
        every selected photo, and a 24px checkbox in a scroller is the target a
        tremor misses long before a 40px button is. */}
    {stage === 'scope' ? <div className="mt-4"><button className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover" disabled={approving} onClick={() => setStage('configure')} type="button">Configure Local Envelope</button></div> : null}
    {stage !== 'scope' ? <div className="mt-4 space-y-3">{eligibleDocuments.length > 1 ? <fieldset className="rounded border border-border p-3"><legend className="px-1 text-[12px] text-secondary">Bounded target subset ({targetIds.length}/1,000)</legend><p className="mb-2 text-[11px] text-muted" id="adaptive-target-required">Keep at least one target selected.</p><div className="max-h-40 space-y-1 overflow-y-auto">{eligibleDocuments.map((document) => <label className="flex min-h-11 items-center gap-2 py-1 text-[12px]" key={document.id}>{/* The constraint binds on exactly one row — the last remaining checked
              target, which is the row the `disabled` guard already names. The
              condition used to be its complement: announced on every checked row,
              where it does not yet apply, and suppressed on unchecked ones. */}<input aria-describedby={targetIds.length === 1 && targetIds.includes(document.id) ? 'adaptive-target-required' : undefined} checked={targetIds.includes(document.id)} disabled={approving || (targetIds.length === 1 && targetIds.includes(document.id))} onChange={(event) => { const next = adaptiveOrderedTargetSubset(eligibleDocuments.map((candidate) => candidate.id), targetIds, document.id, event.target.checked); setTargetIds(next); setSelectedId(next[0] ?? ''); invalid(); setStage('configure'); }} type="checkbox" />{document.title}</label>)}</div></fieldset> : null}<label className="block text-[12px] text-secondary" htmlFor="adaptive-canary-source">Disposable canary source<select className="mt-1 min-h-11 w-full rounded border border-border bg-input px-2 text-primary" disabled={approving} id="adaptive-canary-source" onChange={(event) => { setSelectedId(event.target.value); invalid(); setStage('configure'); }} value={selectedId}>{selectedTargets.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}</select></label>
      {stage === 'configure' ? <button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white disabled:opacity-45" disabled={approving || !runtime || !selected || !envelope} onClick={() => void inspect()} ref={inspectRef} type="button">Inspect Test Photo Locally</button> : null}
      {stage === 'inspecting' ? <p className="text-[12px] text-secondary">Inspecting the disposable local photo…</p> : null}
      {stage === 'proposal' && result ? <div className="rounded border border-border bg-input p-3 text-[12px]"><p>Measured opacity: {result.before['opacity-basis-points']} basis points. Proposed opacity: {result.decision.operations[0]?.params.opacityBps ?? 'unavailable'} basis points.</p><p className="mt-1 text-muted">This test is transient: it has no export and restores the source tab.</p><button className="focus-ring mt-3 min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-white" disabled={approving} onClick={() => void run()} ref={runRef} type="button">Run Disposable Test</button></div> : null}
      {stage === 'canary-running' ? <p className="text-[12px] text-secondary">Running the isolated local canary…</p> : null}
      {stage === 'review' && result ? <div className="rounded border border-success-border bg-success-surface p-3 text-[12px]"><p className="font-medium">Exact Local Canary Review</p><p className="mt-1">Before: {result.before['opacity-basis-points']} · After: {result.after['opacity-basis-points']} basis points. Native revision and reviewed postcondition passed.</p><div className="mt-3 grid grid-cols-2 gap-2"><figure><img alt="Local canary before preview" className="w-full rounded border border-border" src={result.beforePreviewDataUrl} /><figcaption className="mt-1 text-[11px] text-muted">Before · local memory only</figcaption></figure><figure><img alt="Local canary after preview" className="w-full rounded border border-border" src={result.afterPreviewDataUrl} /><figcaption className="mt-1 text-[11px] text-muted">After · local memory only</figcaption></figure></div><p className="mt-1 text-muted">Preview digest: {result.previewDigest}. Queue uses only the fixed transparent 1× PNG “-adaptive” export; generic recipe mutations are not included. Per target: measure, resolve, record decision before mutation, verify before export.</p><button className="focus-ring mt-3 min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-white disabled:opacity-45" disabled={!adaptivePlan || approving} onClick={() => void approve()} ref={approveRef} type="button">{approving ? 'Sealing Approval…' : 'Approve & Queue'}</button></div> : null}
    </div> : null}
    {!runtime ? <p className="mt-3 text-[12px] text-primary">Local disposable canary is unavailable in this editor context.</p> : null}
    {error ? <p className="mt-3 rounded border border-danger bg-danger-surface p-2 text-[12px] leading-4 text-primary" role="alert">{error}</p> : null}
    <p aria-live="polite" className="sr-only">{approving ? 'Sealing the approved local canary before queueing.' : stage === 'inspecting' ? 'Inspecting local canary.' : stage === 'canary-running' ? 'Running disposable local canary.' : ''}</p>
  </section>;
}
