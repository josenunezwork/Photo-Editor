import { useEffect, useSyncExternalStore } from 'react';
import type { CreativeMemoryEventV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { ReferenceTray } from './ReferenceTray';
import { SeriesMemoryPanel } from './SeriesMemoryPanel';
import { CREATIVE_REFERENCE_HOST_COPY as copy, type CreativeReferenceHostV1 } from './creativeReferenceHost';

/** Mount beside the creative session; the caller alone routes inert proposals. */
export function CreativeReferencesPanel({ host, projectId, borrowChoices = [], preferenceChoices = [] }: {
  readonly host: CreativeReferenceHostV1;
  readonly projectId: string | null;
  readonly borrowChoices?: readonly { readonly candidateId: string; readonly label: string }[];
  /** The canvas host supplies only choices witnessed by the current comparison. */
  readonly preferenceChoices?: readonly { readonly label: string; readonly event: CreativeMemoryEventV1 }[];
}) {
  const state = useSyncExternalStore(host.subscribe, host.getSnapshot, host.getSnapshot);
  const availablePreferenceChoices = preferenceChoices.filter((choice) => choice.event.verdict !== 'revoked'
    && state.examples.some((example) => example.projectId === projectId && example.id === choice.event.exampleId));
  useEffect(() => {
    void host.load(projectId);
    const refresh = () => { void host.load(projectId); };
    window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('focus', refresh); };
  }, [host, projectId]);
  return <div className="space-y-3" data-creative-references-panel="true">
    <ReferenceTray reference={state.local} provenance={state.local ? { kind: 'local-image', referenceId: state.local.id, digest: state.local.sha256 } : null}
      previewUrl={state.localPreviewUrl} busy={state.busy} onSelect={(file) => { void host.selectLocal(file); }} onRemove={host.removeLocal} />
    {borrowChoices.length > 0 && <section aria-label={copy.borrowTitle} className="space-y-2 rounded border border-control p-3">
      <h3 className="text-[12px] font-semibold text-primary">{copy.borrowTitle}</h3>
      <p className="text-[12px] text-secondary">{copy.borrowDescription}</p>
      <div className="flex flex-wrap gap-2">{borrowChoices.map((choice) => <button key={choice.candidateId} type="button" disabled={state.busy}
        className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
        onClick={() => { void host.borrow(choice.candidateId); }}>{copy.borrowAction(choice.label)}</button>)}</div>
    </section>}
    <p role="status" className="text-[12px] text-secondary">{copy[state.status]}</p>
    {state.withdrawalFailed && state.status !== 'withdrawalFailed' && <p role="alert" className="rounded border border-danger bg-danger-surface p-2 text-[12px] text-primary">{copy.withdrawalFailed}</p>}
    {state.memoryPaused && state.status !== 'memoryPaused' && <p role="status" className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary">{copy.memoryPaused}</p>}
    {projectId ? <>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={state.busy} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover" onClick={() => { void host.saveCurrent(); }}>{copy.save}</button>
        <button type="button" disabled={state.busy} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover" onClick={() => { void host.load(projectId); }}>{copy.refresh}</button>
      </div>
      {availablePreferenceChoices.length > 0 && <section aria-label={copy.preferenceTitle} className="space-y-2 rounded border border-control p-3">
        <h3 className="text-[12px] font-semibold text-primary">{copy.preferenceTitle}</h3>
        <p className="text-[12px] text-secondary">{copy.preferenceDescription}</p>
        {availablePreferenceChoices.map((choice) => <div key={`${choice.event.eventId}:${choice.event.verdict}`} className="space-y-1">
          <p className="text-[12px] text-secondary">{copy.preferenceProvenance(choice.event.exampleId, choice.event.verdict)}</p>
          <button type="button" disabled={state.busy || state.memoryPaused} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
            onClick={() => { void host.savePreference(choice.event); }}>{copy.preferenceAction(choice.label)}</button>
        </div>)}
      </section>}
      <SeriesMemoryPanel projectId={projectId} examples={state.examples} projection={state.projection} previewUrls={state.previewUrls} busy={state.busy}
        onUse={(id) => { void host.use(id); }} onDelete={(id) => { void host.delete(id); }} />
    </> : <p className="text-[12px] text-secondary">{copy.projectRequired}</p>}
  </div>;
}
