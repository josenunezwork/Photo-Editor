import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Check, CloudOff, FolderOpen, TriangleAlert } from 'lucide-react';

import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { SearchInput } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SPLIT_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { DialogPreviewStrip, type DialogPreviewImage } from '@/ui/primitives/dialogChoiceParts';
import { PROJECT_COLLECTION_APPEND_COPY as COPY } from '@/ui/projects/projectCollectionAppendCopy';
import { readProjectGridView } from '@/ui/projects/projectGridViewState';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import type { ProjectCollectionAppendWorkflow } from '@/ui/projects/useProjectCollectionAppendWorkflow';

export interface ProjectCollectionAppendDialogProps {
  workflow: ProjectCollectionAppendWorkflow;
}

const PAGE_SIZE = 50;
const SEARCH_FROM_CHOICES = 6;

function shouldTakeInitialFocus(container: HTMLElement | null): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  const dialog = container?.closest('[role="dialog"]');
  if (!dialog) return false;
  if (active === dialog) return true;
  // Move initial focus off the host Dialog's header × close button onto the main field or primary button.
  const closeButton = dialog.querySelector('button[aria-label^="Close "]');
  return closeButton !== null && active === closeButton;
}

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

  const countText =
    hidden > 0
      ? `${countNoun(total, 'photo')} · ${countNoun(hidden, 'hidden photo')} included`
      : countNoun(total, 'photo');

  return (
    <div className="space-y-1.5" data-collection-append-preview="true">
      <div className="flex items-baseline justify-between gap-2">
        <span className={DIALOG_SECTION_LABEL_CLASS}>Selected photos</span>
        <span className="text-[11px] tabular-nums text-muted">{countText}</span>
      </div>
      {images.length > 0 ? (
        <DialogPreviewStrip images={images} label="Selected photos" max={5} total={total} />
      ) : null}
    </div>
  );
}

/** The resident dialog owns focus restoration while this first-use body supplies destination review. */
export function ProjectCollectionAppendDialog({ workflow }: ProjectCollectionAppendDialogProps) {
  const groupId = useId();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const composing = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const didInitialFocusRef = useRef(false);
  const submittedWithPrimaryFocus = useRef(false);
  const refreshFocus = useRef<WeakRef<HTMLButtonElement> | null>(null);
  const destinationFocus = useRef<{ target: WeakRef<HTMLInputElement>; id: string } | null>(null);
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
    const destination = destinationFocus.current;
    if (destination && shown?.phase !== 'checking') {
      destinationFocus.current = null;
      const target = destination.target.deref();
      if (
        shown?.phase === 'draft' &&
        shown.destination?.id === destination.id &&
        target?.isConnected &&
        (target.ownerDocument.activeElement === target ||
          target.ownerDocument.activeElement === target.ownerDocument.body)
      ) {
        target.focus();
      }
    }
    if (shown?.phase !== 'settled') return;
    if (refreshFocus.current) {
      const button = refreshFocus.current.deref();
      refreshFocus.current = null;
      if (
        button?.isConnected &&
        (button.ownerDocument.activeElement === button ||
          button.ownerDocument.activeElement === button.ownerDocument.body)
      ) {
        button.focus();
      }
    }
    if (!submittedWithPrimaryFocus.current) return;
    submittedWithPrimaryFocus.current = false;
    const button = primary.current;
    if (
      button &&
      (button.ownerDocument.activeElement === button ||
        button.ownerDocument.activeElement === button.ownerDocument.body)
    ) {
      button.focus();
    }
  }, [shown]);

  // Move initial focus off the host Dialog's header × onto the search field, destination choice, or primary action.
  useEffect(() => {
    if (!shown || didInitialFocusRef.current) return;
    const target =
      shown.phase === 'draft' && shown.choices.length >= SEARCH_FROM_CHOICES
        ? searchRef.current
        : shown.phase === 'draft' && shown.destination
          ? primary.current
          : shown.phase === 'draft'
            ? formRef.current?.querySelector<HTMLInputElement>('input[type="radio"]:not(:disabled)') ?? null
            : shown.phase === 'settled'
              ? primary.current
              : null;
    if (!target) return;
    didInitialFocusRef.current = true;
    if (shouldTakeInitialFocus(formRef.current)) {
      target.focus();
    }
  }, [shown]);

  if (!shown) return null;

  const drafting = shown.phase === 'draft';
  const selecting = drafting || shown.phase === 'checking';
  const needle = query.trim().toLocaleLowerCase();
  const matches = shown.choices.filter(
    (choice) =>
      !needle ||
      choice.name.toLocaleLowerCase().includes(needle) ||
      choice.id.toLocaleLowerCase().includes(needle),
  );
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = matches.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pending =
    shown.phase === 'pending' ||
    shown.phase === 'opening' ||
    shown.phase === 'refreshing' ||
    shown.phase === 'checking';

  const primaryLabel =
    shown.outcome?.status === 'added'
      ? COPY.open
      : shown.phase === 'settled'
        ? COPY.return
        : shown.count > 0
          ? `Add ${countNoun(shown.count, 'Photo')}`
          : COPY.add;

  const detailDestination = shown.destination ?? shown.target;

  return (
    <form
      aria-busy={pending}
      className="mt-3 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (composing.current || !drafting) return;
        submittedWithPrimaryFocus.current =
          primary.current?.ownerDocument.activeElement === primary.current;
        void workflow.submit(shown);
      }}
      ref={formRef}
    >
      <SelectedPhotosStrip docs={selectedDocs} hidden={shown.hidden} total={shown.count} />

      {selecting ? (
        shown.choices.length === 0 ? (
          <DialogEmptyState spot="projectFolder" message={COPY.noProjects} />
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.destinations}</div>
              {shown.choices.length >= SEARCH_FROM_CHOICES ? (
                <SearchInput
                  className="h-8 w-full"
                  inputRef={searchRef}
                  label={COPY.search}
                  onChange={(value) => {
                    if (!drafting) return;
                    setQuery(value.slice(0, 512));
                    setPage(0);
                  }}
                  onClear={
                    drafting && query
                      ? () => {
                          setQuery('');
                          setPage(0);
                        }
                      : undefined
                  }
                  onCompositionEnd={() => {
                    composing.current = false;
                  }}
                  onCompositionStart={() => {
                    composing.current = true;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.preventDefault();
                  }}
                  placeholder={COPY.searchPlaceholder}
                  value={query}
                />
              ) : null}
            </div>

            {matches.length === 0 ? (
              <DialogEmptyState spot="searchMiss" message={COPY.noMatches} />
            ) : (
              <fieldset className="space-y-2" disabled={!drafting}>
                <legend className="sr-only">{COPY.destinations}</legend>
                <div className="max-h-60 space-y-2 overflow-y-auto overscroll-contain p-0.5 pb-2">
                  {visible.map((choice) => {
                    const selected = shown.destination?.id === choice.id;
                    const projectedTotal = choice.count + shown.count;
                    return (
                      <label
                        className={
                          'relative flex items-start gap-3 rounded-floating p-3 text-[12px] text-primary ' +
                          (choice.eligible ? 'cursor-pointer ' : 'cursor-default ') +
                          (selected || choice.eligible ? choiceCardLabel(selected) : 'choice-card bg-control-fill')
                        }
                        data-collection-destination={choice.id}
                        data-selected={selected ? 'true' : undefined}
                        key={choice.id}
                      >
                        <input
                          checked={selected}
                          className="peer sr-only"
                          disabled={!choice.eligible}
                          name={groupId}
                          onChange={(event) => {
                            if (composing.current || !drafting) return;
                            if (event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
                              destinationFocus.current = {
                                target: new WeakRef(event.currentTarget),
                                id: choice.id,
                              };
                            }
                            void workflow.choose(shown, choice);
                          }}
                          type="radio"
                          value={choice.id}
                        />
                        <span
                          aria-hidden="true"
                          className={
                            'flex h-8 w-8 shrink-0 items-center justify-center rounded ' +
                            (selected
                              ? 'bg-action text-on-action'
                              : choice.eligible
                                ? 'bg-control-fill-hover text-secondary'
                                : 'bg-control-fill text-muted')
                          }
                        >
                          {choice.eligible ? (
                            <FolderOpen className="h-4 w-4" strokeWidth={2} />
                          ) : (
                            <CloudOff className="h-4 w-4" strokeWidth={2} />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 space-y-0.5 [overflow-wrap:anywhere]">
                          <span
                            className={`block text-[13px] font-medium leading-5 ${choice.eligible ? 'text-primary' : 'text-muted'}`}
                          >
                            {choice.name}
                          </span>
                          <span
                            className={`block tabular-nums text-[12px] ${choice.eligible ? 'text-secondary' : 'text-muted'}`}
                          >
                            {selected
                              ? `${COPY.documents(choice.count)} → ${COPY.documents(projectedTotal)} · ${COPY.local}`
                              : `${COPY.documents(choice.count)}${choice.eligible ? ` · ${COPY.local}` : ''}`}
                          </span>
                          {choice.eligible ? null : (
                            <span className="mt-0.5 flex items-start gap-1.5 text-[11px] leading-4 text-primary">
                              <TriangleAlert
                                aria-hidden="true"
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn"
                                strokeWidth={2}
                              />
                              {COPY.cloud}
                            </span>
                          )}
                        </span>
                        {selected ? (
                          <span
                            aria-hidden="true"
                            className="flex h-4 w-4 shrink-0 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"
                          >
                            <Check className="h-2.5 w-2.5" strokeWidth={3} />
                          </span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {!shown.choices.some((choice) => choice.eligible) ? (
              <div className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2.5 text-[12px] leading-5 text-primary">
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                <span>{COPY.noEligible}</span>
              </div>
            ) : null}

            {pages > 1 ? (
              <div className="flex items-center justify-between gap-2">
                <button
                  className={DIALOG_CANCEL_BUTTON_CLASS}
                  disabled={!drafting || currentPage === 0}
                  onClick={() => setPage(currentPage - 1)}
                  type="button"
                >
                  {COPY.previous}
                </button>
                <span aria-live="polite" className="tabular-nums text-[12px] text-secondary">
                  {COPY.page(currentPage + 1, pages)}
                </span>
                <button
                  className={DIALOG_CANCEL_BUTTON_CLASS}
                  disabled={!drafting || currentPage === pages - 1}
                  onClick={() => setPage(currentPage + 1)}
                  type="button"
                >
                  {COPY.next}
                </button>
              </div>
            ) : null}
          </div>
        )
      ) : shown.target ? (
        <div className="flex items-center gap-3 rounded-floating bg-control-fill px-3 py-2.5">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-control-fill-hover text-secondary"
          >
            <FolderOpen className="h-4 w-4" strokeWidth={2} />
          </span>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <p className="text-[13px] font-medium leading-5 text-primary">{shown.target.name}</p>
            <p className="text-[12px] leading-4 text-secondary">
              {COPY.reviewedDestination(shown.target.name)}
            </p>
          </div>
        </div>
      ) : null}

      {detailDestination || drafting || shown.phase === 'pending' ? (
        <DialogDetails summary={COPY.details}>
          <div className="space-y-1.5 rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5 text-secondary">
            {shown.destination ? (
              <p className="text-primary">
                {COPY.review(shown.destination.name, shown.count, shown.destination.count)}
              </p>
            ) : null}
            <p>{COPY.metadata}</p>
            {detailDestination ? (
              <p className="break-all font-mono text-[11px] text-muted">
                {COPY.identity(detailDestination.id)}
              </p>
            ) : null}
          </div>
        </DialogDetails>
      ) : null}

      <div
        className={`${DIALOG_SPLIT_FOOTER_CLASS} items-center`}
        data-collection-append-actions="true"
      >
        <div>
          {shown.outcome?.status === 'added' ? (
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              disabled={pending}
              onClick={(event) => {
                if (composing.current) {
                  event.preventDefault();
                  return;
                }
                refreshFocus.current =
                  event.currentTarget.ownerDocument.activeElement === event.currentTarget
                    ? new WeakRef(event.currentTarget)
                    : null;
                void workflow.refreshLibrary(shown);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)
                ) {
                  event.preventDefault();
                }
              }}
              type="button"
            >
              {COPY.refresh}
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
        {shown.phase !== 'settled' ? (
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            disabled={pending}
            onClick={() => workflow.close(shown)}
            type="button"
          >
            {COPY.cancel}
          </button>
        ) : null}
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          disabled={pending || shown.phase === 'loading' || (drafting && !shown.destination)}
          onClick={(event) => {
            if (composing.current) {
              event.preventDefault();
              return;
            }
            if (shown.phase !== 'settled') return;
            if (shown.outcome?.status === 'added') void workflow.openProject(shown);
            else workflow.close(shown);
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)
            ) {
              event.preventDefault();
            }
          }}
          ref={primary}
          type={drafting ? 'submit' : 'button'}
        >
          {primaryLabel}
        </button>
        </div>
      </div>
    </form>
  );
}
