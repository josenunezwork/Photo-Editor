import { useMemo, useRef } from 'react';
import { ArrowRight, Copy, FolderOpen } from 'lucide-react';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_PRIMARY_LIFT_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, type DialogFact } from '@/ui/primitives/dialogParts';
import { pickCoverThumbnails } from './browserModel';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { useLibraryThumbnailSource } from './useLibraryThumbnailSource';
import type { ProjectDuplicateView } from './useProjectDuplicateWorkflow';

/**
 * What the copy takes and what stays behind, one row each. `COPY.duplicateSemantics`
 * stays the dialog's description (read to screen readers); these rows show it.
 */
export const DUPLICATE_FACTS_COPY = {
  label: 'What the copy gets',
  photos: 'Photos and saved versions',
  photosValue: 'shared',
  notes: 'Your notes',
  notesValue: 'copied',
  looks: 'Looks and photos waiting for review',
  looksValue: 'stay here',
  cloud: 'Cloud backup',
  cloudValue: 'off',
  covers: 'Original and copy',
  copyPlaceholder: 'New copy',
} as const;

export function duplicateFacts(): DialogFact[] {
  const F = DUPLICATE_FACTS_COPY;
  return [
    { label: F.photos, value: F.photosValue, tone: 'success' },
    { label: F.notes, value: F.notesValue, tone: 'success' },
    { label: F.looks, value: F.looksValue, tone: 'muted' },
    { label: F.cloud, value: F.cloudValue, tone: 'muted' },
    { label: COPY.duplicateSourceTiming, tone: 'warn' },
  ];
}

function ProjectCoverTile({ projectId, name }: { projectId: string | null; name: string }) {
  const documents = useLibraryStore(state => (projectId ? state.projects.find(project => project.id === projectId)?.documents : undefined));
  const cover = useMemo(() => (documents ? pickCoverThumbnails(documents)[0] : undefined), [documents]);
  const source = useLibraryThumbnailSource(cover?.thumbnail);
  return <figure className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
    <div className="flex h-[72px] w-full max-w-[120px] items-center justify-center overflow-hidden rounded-floating bg-control-fill shadow-[inset_0_0_0_1px_var(--hairline)]">
      {source ? <img alt="" className="h-full w-full object-cover" decoding="async" src={source} />
        : <FolderOpen aria-hidden="true" className="h-6 w-6 text-muted" strokeWidth={2} />}
    </div>
    <figcaption className="max-w-full truncate text-[12px] text-secondary">{name}</figcaption>
  </figure>;
}

export function ProjectDuplicateDialog({ view, close, openCopy }: {
  view: ProjectDuplicateView;
  close: (view: ProjectDuplicateView, focused: Element | null) => void;
  openCopy: (view: ProjectDuplicateView) => void;
}) {
  const status = useRef<HTMLParagraphElement>(null);
  const pending = view.phase === 'pending';
  const text = pending ? COPY.duplicatePending(view.source.name)
    : view.phase === 'created' ? COPY.duplicateCreated(view.source.name, view.copy.name, view.copy.count)
    : view.phase === 'unavailable' ? COPY.duplicateUnavailable(view.source.name) : COPY.duplicateUnconfirmed;
  const copyTarget = view.phase === 'created' ? view.copy : null;
  return <Dialog description={COPY.duplicateSemantics} descriptionClassName="sr-only" dismissable={false} icon={Copy} initialFocusRef={status}
    onOpenChange={() => {}} open role="alertdialog" showCloseButton={false} subtitle={view.source.name} title={COPY.duplicateTitle} tone="tool">
    <div aria-label={DUPLICATE_FACTS_COPY.covers} className="mt-1 flex items-center gap-3" data-project-duplicate-covers="" role="group">
      <ProjectCoverTile name={view.source.name} projectId={view.source.id} />
      <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
      <ProjectCoverTile name={copyTarget?.name ?? DUPLICATE_FACTS_COPY.copyPlaceholder} projectId={copyTarget ? view.source.id : null} />
    </div>
    <div className="mt-4">
      <DialogChecklist facts={duplicateFacts()} label={DUPLICATE_FACTS_COPY.label} />
    </div>
    <p aria-live="polite" aria-atomic="true" className="focus-ring mt-3 rounded text-[13px] leading-5 text-primary" ref={status} tabIndex={-1}>{text}</p>
    {pending ? <p className="mt-1 text-[11px] leading-4 text-muted">{COPY.duplicatePendingNotice}</p> : null}
    {view.phase === 'unconfirmed' && view.reason ? <p className="mt-2 break-words rounded bg-danger-surface p-2 text-[12px] text-primary" role="alert">{view.reason}</p> : null}
    {view.phase === 'created' ? <div data-project-duplicate-copy={view.copy.id}>
      {view.openUnavailable ? <p className="mt-2 text-[12px] text-secondary" role="alert">{COPY.duplicateCopyUnavailable}</p> : null}
    </div> : null}
    <div aria-busy={pending} className={DIALOG_FOOTER_CLASS + ' mt-4'}>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={pending} onClick={event => close(view, event.currentTarget)} type="button">{COPY.duplicateClose}</button>
      {!pending ? <button className={`focus-ring rounded border border-action-border bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover active:scale-[.98] ${DIALOG_PRIMARY_LIFT_CLASS} ${DIALOG_ACTION_HEIGHT_CLASS}`}
        onClick={event => { if (view.phase === 'created') openCopy(view); else close(view, event.currentTarget); }} type="button">
        {view.phase === 'created' ? COPY.duplicateOpen : COPY.duplicateViewProjects}
      </button> : null}
    </div>
  </Dialog>;
}
