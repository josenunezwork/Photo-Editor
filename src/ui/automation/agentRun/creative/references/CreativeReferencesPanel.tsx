import { useEffect, useSyncExternalStore } from 'react';
import { ReferenceTray } from './ReferenceTray';
import { SeriesMemoryPanel } from './SeriesMemoryPanel';
import { CREATIVE_REFERENCE_HOST_COPY as copy, type CreativeReferenceHostV1 } from './creativeReferenceHost';

/** Mount beside the creative session; the caller alone routes inert proposals. */
export function CreativeReferencesPanel({ host, projectId }: {
  readonly host: CreativeReferenceHostV1;
  readonly projectId: string | null;
}) {
  const state = useSyncExternalStore(host.subscribe, host.getSnapshot, host.getSnapshot);
  useEffect(() => {
    void host.load(projectId);
    const refresh = () => { void host.load(projectId); };
    window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('focus', refresh); };
  }, [host, projectId]);
  return <div className="space-y-3" data-creative-references-panel="true">
    <ReferenceTray reference={state.local} provenance={state.local ? { kind: 'local-image', referenceId: state.local.id, digest: state.local.sha256 } : null}
      previewUrl={state.localPreviewUrl} busy={state.busy} onSelect={(file) => { void host.selectLocal(file); }} onRemove={host.removeLocal} />
    <p role="status" className="text-xs text-secondary">{copy[state.status]}</p>
    {projectId ? <>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={state.busy} className="focus-ring min-h-11 rounded border border-control px-3 text-xs text-primary hover:bg-hover disabled:opacity-50" onClick={() => { void host.saveCurrent(); }}>{copy.save}</button>
        <button type="button" disabled={state.busy} className="focus-ring min-h-11 rounded border border-control px-3 text-xs text-primary hover:bg-hover disabled:opacity-50" onClick={() => { void host.load(projectId); }}>{copy.refresh}</button>
      </div>
      <SeriesMemoryPanel projectId={projectId} examples={state.examples} projection={state.projection} previewUrls={state.previewUrls} busy={state.busy}
        onUse={(id) => { void host.use(id); }} onDelete={(id) => { void host.delete(id); }} />
    </> : <p className="text-xs text-secondary">{copy.projectRequired}</p>}
  </div>;
}
