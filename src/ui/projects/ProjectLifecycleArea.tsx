import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { projectsInView, type ProjectLifecycleView } from '@/lib/library/projectLifecycle';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { Archive, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/ui/primitives';
import { HubEmptyState } from '@/ui/hub/HubEmptyState';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';

const BUTTON = 'focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-50';

export function ProjectDeletionNotice() {
  const id = useLibraryStore(state => state.lastDeletedProjectId);
  const project = useLibraryStore(state => state.projects.find(item => item.id === id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const undo = async () => {
    if (!id || busy) return;
    setBusy(true); setError(false);
    try { await useLibraryStore.getState().restoreDeletedProject(id); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== 'z'
        || project?.deletedAt === undefined || !useEditorStore.getState().hubOpen
        || (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, [role="dialog"], [role="alertdialog"]')))) return;
      event.preventDefault(); event.stopPropagation(); void undo();
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });
  if (!project || project.deletedAt === undefined) return null;
  return <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel-raised px-4 py-2" data-project-deleted-notice>
    <p className="text-[12px] text-primary" role="status">{COPY.deletedNotice} ·</p>
    <button className={BUTTON} disabled={busy} onClick={() => void undo()} type="button">{COPY.undo}</button>
    {error ? <p className="text-[12px] text-primary" role="alert">{COPY.failure}</p> : null}
  </div>;
}

const SEGMENT = 'focus-ring inline-flex h-6 items-center rounded px-3 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:text-primary aria-[current=page]:bg-[var(--control-fill)] aria-[current=page]:text-primary [@media(pointer:coarse)]:h-9';

/** The scope switch: one segmented control, the current view marked with `aria-current`. */
export function ProjectLifecycleNavigation({ view, onChange }: { view: ProjectLifecycleView; onChange: (view: ProjectLifecycleView) => void }) {
  return <nav aria-label={COPY.views} className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border bg-input p-0.5" data-project-scope>
    {(['active', 'archived', 'deleted'] as const).map(value => <button aria-current={value === view ? 'page' : undefined}
      className={SEGMENT} key={value}
      onClick={() => onChange(value)} type="button">{COPY[value]}</button>)}
  </nav>;
}

export function ProjectLifecycleList({ view, searchHitId }: { view: Exclude<ProjectLifecycleView, 'active'>; searchHitId?: string }) {
  const projects = useLibraryStore(state => state.projects);
  const [target, setTarget] = useState<LibraryProject | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const shown = projectsInView(projects, view);
  const searchHit = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    searchHit.current?.focus({ preventScroll: true });
    searchHit.current?.scrollIntoView?.({ block: 'nearest' });
  }, [searchHitId]);
  const restore = async (id: string) => {
    if (busy) return;
    setBusy(true); setError(false);
    try {
      if (view === 'deleted') await useLibraryStore.getState().restoreDeletedProject(id);
      else await useLibraryStore.getState().archiveProject(id, false);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <section className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-2" aria-label={COPY[view]}>
    {shown.length > 0 ? <p className="max-w-2xl text-[12px] text-secondary">{view === 'deleted' ? COPY.retained : COPY.archivedDescription}</p> : null}
    {error ? <p role="alert" className="mt-3 text-[12px] text-primary">{COPY.failure}</p> : null}
    {shown.length === 0 ? <HubEmptyState description={view === 'deleted' ? COPY.emptyDeletedDescription : COPY.emptyArchivedDescription}
      icon={view === 'deleted' ? Trash2 : Archive} title={view === 'deleted' ? COPY.emptyDeleted : COPY.emptyArchived}
      wrapperProps={{ 'data-lifecycle-empty': view }} /> :
      <ul className="mt-5 max-w-3xl space-y-3">{shown.map(project => <li className="focus-ring flex flex-wrap items-center gap-3 rounded border border-border bg-panel-raised p-3"
        data-project-archive-search-hit={project.id === searchHitId ? true : undefined}
        key={project.id} ref={project.id === searchHitId ? searchHit : undefined} tabIndex={project.id === searchHitId ? -1 : undefined}>
        <div className="min-w-0 flex-1"><p className="break-words text-[13px] font-medium text-primary">{project.name}</p>
          <p className="text-[12px] text-secondary">{COPY.photos(project.documents.length)}</p></div>
        <button className={BUTTON} disabled={busy} onClick={() => void restore(project.id)} type="button">{view === 'deleted' ? COPY.restore : COPY.unarchive}</button>
        {view === 'deleted' ? <button className={BUTTON} disabled={busy} onClick={() => setTarget(project)} type="button">{COPY.permanent}</button> : null}
      </li>)}</ul>}
    <ConfirmDialog body={target ? COPY.permanentBody(target.name) : ''} confirmLabel={COPY.permanentConfirm}
      onConfirm={async () => { if (target) { await useLibraryStore.getState().permanentlyDeleteProject(target.id, target.deletedAt); setTarget(null); } }}
      onOpenChange={open => { if (!open) setTarget(null); }} open={target !== null} title={COPY.permanentTitle} />
  </section>;
}
