import { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';

import { CheckCircle2, FolderPlus, TriangleAlert } from 'lucide-react';

import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { MAX_PROJECT_NAME_CHARS, projectNameLimitNote } from '@/lib/library/projectNames';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, type DialogFact, type DialogTone } from '@/ui/primitives/dialogParts';
import { DialogPreviewStrip, type DialogPreviewImage } from '@/ui/primitives/dialogChoiceParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { readProjectGridView } from '@/ui/projects/projectGridViewState';
import { PROJECT_SUBSET_COPY as COPY } from '@/ui/projects/projectSubsetCopy';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import type { ProjectSubsetWorkflow } from '@/ui/projects/useProjectSubsetWorkflow';

export interface ProjectSubsetDialogProps {
  workflow: ProjectSubsetWorkflow;
}

const SUBSET_FACTS: readonly DialogFact[] = [
  { label: COPY.factShared, tone: 'success' },
  { label: COPY.factNotCopied, tone: 'muted' },
  { label: COPY.factNotBackup, tone: 'warn' },
];

function SelectedPhotosStrip({
  docs,
  total,
  hidden,
}: {
  docs: readonly LibraryDocumentRef[];
  total: number;
  hidden: number;
}) {
  const src0 = useLibraryThumbnailSource(docs[0]?.thumbnail);
  const src1 = useLibraryThumbnailSource(docs[1]?.thumbnail);
  const src2 = useLibraryThumbnailSource(docs[2]?.thumbnail);
  const src3 = useLibraryThumbnailSource(docs[3]?.thumbnail);
  const src4 = useLibraryThumbnailSource(docs[4]?.thumbnail);

  const sources = [src0, src1, src2, src3, src4];
  const images: DialogPreviewImage[] = [];
  for (let i = 0; i < Math.min(docs.length, 5); i += 1) {
    const src = sources[i];
    const doc = docs[i];
    if (src && doc) {
      images.push({ src, alt: doc.title });
    }
  }

  return (
    <div className="space-y-1.5" data-project-subset-preview="true">
      <div className="flex items-baseline justify-between gap-2">
        <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.selectedPhotos}</span>
        <span className="text-[11px] tabular-nums text-muted">{COPY.scope(total, hidden)}</span>
      </div>
      {images.length > 0 ? (
        <DialogPreviewStrip images={images} label={COPY.selectedPhotos} max={5} total={total} />
      ) : null}
    </div>
  );
}

export function ProjectSubsetDialog({ workflow }: ProjectSubsetDialogProps) {
  const nameId = useId();
  const limitId = useId();
  const formId = useId();
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const primary = useRef<HTMLButtonElement>(null);
  const submittedWithPrimaryFocus = useRef(false);
  const shown = workflow.view;

  const sourceProject = useLibraryStore((state) => {
    if (!state.hubProjectId) return null;
    return state.projects.find((project) => project.id === state.hubProjectId) ?? null;
  });

  const selectedDocs = useMemo(() => {
    if (!sourceProject || !shown) return [];
    const memoryIds = projectPhotoSelection(sourceProject.id);
    const ids = memoryIds.length > 0 ? memoryIds : readProjectGridView(sourceProject.id).selected;
    if (ids.length === 0) return [];
    const byId = new Map(sourceProject.documents.map((doc) => [doc.id, doc]));
    const picked: LibraryDocumentRef[] = [];
    for (const id of ids) {
      const doc = byId.get(id);
      if (doc) picked.push(doc);
      if (picked.length >= 5) break;
    }
    return picked;
  }, [sourceProject, shown]);

  useLayoutEffect(() => {
    if (shown?.phase !== 'settled' || !submittedWithPrimaryFocus.current) return;
    submittedWithPrimaryFocus.current = false;
    const button = primary.current;
    if (
      button &&
      (button.ownerDocument.activeElement === button ||
        button.ownerDocument.activeElement === button.ownerDocument.body)
    ) {
      button.focus();
    }
  }, [shown?.phase]);

  // The suggested name is a real value, so Create is enabled at once; it is selected on focus for quick replacement.
  const suggestedName = COPY.namePlaceholder(sourceProject?.name ?? null);
  const prefilled = useRef(false);
  useEffect(() => {
    if (!shown || prefilled.current || shown.phase !== 'draft') return;
    prefilled.current = true;
    if (!shown.name) workflow.changeName(shown, suggestedName);
  }, [shown, suggestedName, workflow]);

  if (!shown) return null;

  const limit = shown.phase === 'draft' ? projectNameLimitNote(shown.name) : undefined;
  const pending = shown.phase === 'pending';
  const createdOutcome = shown.outcome?.status === 'created' ? shown.outcome : null;
  const created = createdOutcome !== null;
  const settledError = shown.phase === 'settled' && !created;

  const tone: DialogTone = created ? 'success' : settledError ? 'warn' : 'tool';
  const HeaderIcon = created ? CheckCircle2 : settledError ? TriangleAlert : FolderPlus;
  const title = created ? COPY.title : COPY.dialogTitle(shown.count);
  const subtitle = COPY.subtitle(sourceProject?.name ?? null);
  const hasMessage = Boolean(shown.message) || Boolean(createdOutcome && !createdOutcome.cached);

  const footer = (
    <>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        disabled={pending}
        onClick={() => workflow.close(shown)}
        type="button"
      >
        {shown.phase === 'settled' ? COPY.close : COPY.cancel}
      </button>
      <button
        className={DIALOG_SUBMIT_BUTTON_CLASS}
        disabled={pending || shown.phase === 'loading' || (shown.phase === 'draft' && !shown.name.trim())}
        form={shown.phase === 'draft' ? formId : undefined}
        onClick={() => {
          if (shown.phase !== 'settled') return;
          if (created) workflow.openProject(shown);
          else workflow.close(shown);
        }}
        ref={primary}
        type={shown.phase === 'draft' ? 'submit' : 'button'}
      >
        {created ? COPY.open : shown.phase === 'settled' ? COPY.return : COPY.createWithCount(shown.count)}
      </button>
    </>
  );

  return (
    <Dialog
      dismissable={!pending}
      footer={footer}
      icon={HeaderIcon}
      initialFocusRef={input}
      onOpenChange={(open) => {
        if (!open) workflow.close(shown);
      }}
      open
      showCloseButton={!pending}
      subtitle={subtitle}
      surfaceWidthClass="w-[min(460px,calc(100vw-24px))]"
      title={title}
      tone={tone}
    >
      <form
        aria-busy={pending}
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing.current && shown.phase === 'draft') {
            submittedWithPrimaryFocus.current =
              primary.current?.ownerDocument.activeElement === primary.current;
            void workflow.submit(shown);
          }
        }}
      >
        <SelectedPhotosStrip docs={selectedDocs} hidden={shown.hidden} total={shown.count} />

        <div className="space-y-1.5">
          <label className={`${DIALOG_SECTION_LABEL_CLASS} block`} htmlFor={nameId}>
            {COPY.name}
          </label>
          <input
            className={TEXT_FIELD_CLASS.dialog}
            id={nameId}
            maxLength={MAX_PROJECT_NAME_CHARS}
            onChange={(event) => workflow.changeName(shown, event.currentTarget.value)}
            onFocus={(event) => event.currentTarget.select()}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)
              ) {
                event.preventDefault();
              }
            }}
            placeholder={suggestedName}
            readOnly={shown.phase !== 'draft'}
            ref={input}
            value={shown.name}
            aria-describedby={limit ? limitId : undefined}
          />
          {limit ? <p className="text-[11px] leading-4 text-muted" id={limitId}>{limit}</p> : null}
        </div>

        <div
          aria-atomic="true"
          aria-live="polite"
          className={
            hasMessage
              ? `flex items-start gap-2.5 rounded-floating px-3 py-2.5 [overflow-wrap:anywhere] text-[12px] leading-5 text-primary ${
                  created ? 'bg-success-surface' : settledError ? 'bg-warn-surface' : 'bg-control-fill'
                }`
              : 'sr-only'
          }
          role="status"
        >
          {hasMessage && created ? (
            <CheckCircle2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />
          ) : hasMessage && settledError ? (
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
          ) : null}
          <div className="min-w-0 flex-1 space-y-1">
            {shown.message ? <p>{shown.message}</p> : null}
            {createdOutcome && !createdOutcome.cached ? <p className="text-secondary">{COPY.cacheFailed}</p> : null}
          </div>
        </div>

        <DialogDetails summary={COPY.detailsSummary}>
          <DialogChecklist facts={SUBSET_FACTS} label={COPY.detailsSummary} />
        </DialogDetails>
      </form>
    </Dialog>
  );
}
