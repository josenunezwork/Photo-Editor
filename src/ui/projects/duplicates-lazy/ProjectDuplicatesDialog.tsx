import { useEffect, useRef, useState } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { ProjectDocumentTarget } from '@/ui/projects/projectDocumentBatch';
import { duplicateExtras, type DuplicatePhoto } from './duplicateGroups';
import { duplicateRemovalTarget } from './duplicateRemoval';
import { PROJECT_DUPLICATE_COPY as COPY } from './projectDuplicateCopy';
import { scanProjectDuplicates } from './projectDuplicateScan';

interface Choices {
  keeper: string;
  excluded: ReadonlySet<string>;
  selected: ReadonlyMap<string, boolean>;
}

const EMPTY_CHOICES = { excluded: new Set<string>(), selected: new Map<string, boolean>() };

function reviewGroup(group: readonly DuplicatePhoto[], choices?: Choices) {
  const keeper = group.find(photo => photo.ref.id === choices?.keeper) ?? group[0];
  const { selected, excluded } = choices ?? EMPTY_CHOICES;
  const cards = group.map(photo => {
    const keeperCard = photo === keeper;
    const isExcluded = excluded.has(photo.ref.id);
    const extras = duplicateExtras(photo, keeper);
    const warnings = (Object.keys(extras) as (keyof typeof extras)[]).filter(key => extras[key]).map(key => COPY[key]);
    const bytes = photo.fileBytes ?? photo.ref.storageBytes;
    return {
      photo, keeperCard, isExcluded, warnings,
      size: !isExcluded && bytes !== undefined ? COPY.fileSize(bytes) : null,
      remove: !keeperCard && !isExcluded && (selected.get(photo.ref.id) ?? warnings.length === 0),
    };
  });
  const sizes = new Set(cards.flatMap(card => card.size ?? []));
  return { keeper, cards, showSize: sizes.size > 1 };
}

export function ProjectDuplicatesDialog({ project, busy, onClose, onRemove }: {
  project: LibraryProject;
  busy: boolean;
  onClose: () => void;
  onRemove: (targets: ProjectDocumentTarget[]) => boolean;
}) {
  const [progress, setProgress] = useState({ done: 0, total: project.documents.length });
  const [results, setResults] = useState<Awaited<ReturnType<typeof scanProjectDuplicates>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [choices, setChoices] = useState<ReadonlyMap<string, Choices>>(() => new Map());
  const [attempt, setAttempt] = useState(0);
  const statusRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void scanProjectDuplicates(project, controller.signal, (done, total) => setProgress({ done, total })).then(
      result => { if (!controller.signal.aborted) setResults(result); },
      () => { if (!controller.signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, [project, attempt]);
  // The Try Again button unmounts on click; keep focus inside the dialog on the checking line.
  useEffect(() => { if (attempt) statusRef.current?.focus(); }, [attempt]);
  const retry = () => {
    setFailed(false);
    setResults(null);
    setProgress({ done: 0, total: project.documents.length });
    setAttempt(count => count + 1);
  };

  const rows = results?.groups.map(group => {
    const id = group[0].ref.id;
    return { id, ...reviewGroup(group, choices.get(id)) };
  }) ?? [];
  const removalCount = rows.reduce((sum, row) => sum + row.cards.filter(card => card.remove).length, 0);
  const update = (id: string, keeper: string, change: (previous: Choices) => Choices) =>
    setChoices(current => new Map(current).set(id, change(current.get(id) ?? { ...EMPTY_CHOICES, keeper })));

  return <Dialog open title={COPY.title} onOpenChange={open => { if (!open) onClose(); }}
    surfaceWidthClass="w-[min(1040px,calc(100vw-2rem))]"
    footer={rows.length ? <div className="flex justify-end">
      <button type="button"
        className={'focus-ring-danger rounded border border-danger bg-danger-action px-3 text-[12px] text-white hover:bg-danger-action-hover disabled:opacity-50 ' + DIALOG_ACTION_HEIGHT_CLASS}
        disabled={busy || removalCount === 0} onClick={() => {
          const targets = rows.flatMap(row => row.cards.filter(card => card.remove)
            .map(card => duplicateRemovalTarget(project.createdAt, card.photo.ref, row.keeper.ref)));
          if (onRemove(targets)) onClose();
        }}>{COPY.remove(removalCount)}</button>
    </div> : undefined}>
    {failed ? <div className="flex items-center gap-3">
      <p role="alert" className="text-[13px] text-primary">{COPY.failed}</p>
      <button type="button" onClick={retry}
        className={'focus-ring rounded border border-border bg-panel-raised px-3 text-[12px] text-primary hover:bg-hover ' + DIALOG_ACTION_HEIGHT_CLASS}>{COPY.tryAgain}</button>
    </div> : !results
      ? <p ref={statusRef} tabIndex={-1} role="status" className="text-[13px] tabular-nums text-secondary outline-none">{COPY.checking(progress.done, progress.total)}</p> : <>
        {results.unavailable ? <p role="status" className="text-[13px] text-secondary">{COPY.unavailable(results.unavailable)}</p> : null}
        {!results.unavailable && !rows.length ? <p role="status" className="text-[13px] text-primary">{COPY.empty}</p> : null}
        {rows.length ? <p className="mb-3 text-[13px] text-secondary">{COPY.review}</p> : null}
        {rows.map(({ id, keeper, cards, showSize }, index) => (
          <section key={id} aria-label={COPY.group(index + 1)} data-duplicate-group
            className="mb-3 flex items-stretch gap-2 overflow-x-auto rounded border border-border bg-input p-2 last:mb-0">
            {cards.map(({ photo, keeperCard, isExcluded, warnings, remove, size }) => {
              const { ref } = photo;
              return <article key={ref.id} data-duplicate-photo={ref.id}
                className={'flex w-40 shrink-0 flex-col gap-2 rounded border p-2 ' + (keeperCard ? 'border-accent bg-panel-raised' : 'border-border bg-panel')}>
                <button type="button" aria-pressed={keeperCard} aria-label={COPY.chooseKeeper(ref.title)}
                  disabled={isExcluded} className="focus-ring block rounded text-start disabled:cursor-default"
                  onClick={() => {
                    if (keeperCard) return;
                    update(id, keeper.ref.id, current => ({
                      ...current, keeper: ref.id, selected: new Map([...current.selected].filter(([, checked]) => !checked)),
                    }));
                  }}>
                  <LibraryThumbnailImage value={ref.thumbnail} className="h-full w-full object-contain"
                    wrapperClassName="flex h-28 items-center justify-center overflow-hidden rounded bg-input"
                    fallback={<span className="text-[11px] text-secondary">{COPY.noPreview}</span>} />
                  <span className={'mt-2 flex items-baseline justify-between gap-1 text-[12px] font-semibold ' + (keeperCard ? 'text-accent' : 'text-primary')}>
                    {keeperCard ? COPY.keep : isExcluded ? COPY.notDuplicate : COPY.duplicate}
                    {!keeperCard && !isExcluded ? <span className="text-[11px] font-normal text-accent underline">{COPY.keepInstead}</span> : null}
                  </span>
                  <span className="mt-0.5 line-clamp-2 min-h-8 break-all text-[12px] leading-4 text-primary" title={ref.title}>{ref.title}</span>
                </button>
                <p className="text-[11px] leading-4 text-secondary">{COPY.dimensions(ref.width, ref.height)}
                  {showSize && size ? <><br />{size}</> : null}
                </p>
                {!keeperCard && !isExcluded && warnings.length ? <p className="text-[11px] leading-4 text-primary">{COPY.hasExtras(warnings)}</p> : null}
                {!keeperCard ? <div className="mt-auto space-y-1.5 pt-1">
                  {!isExcluded ? <label className="flex items-center gap-1.5 text-[12px] text-primary">
                    <input type="checkbox" className="focus-ring" aria-label={COPY.select(ref.title)} checked={remove}
                      onChange={event => {
                        const checked = event.currentTarget.checked;
                        update(id, keeper.ref.id, current => ({ ...current, selected: new Map(current.selected).set(ref.id, checked) }));
                      }} />
                    {COPY.removeOne}
                  </label> : null}
                  <button type="button" className="focus-ring rounded text-[11px] text-secondary underline hover:text-primary"
                    aria-label={isExcluded ? COPY.includeAgain(ref.title) : COPY.exclude(ref.title)}
                    onClick={() => update(id, keeper.ref.id, current => {
                      const excluded = new Set(current.excluded);
                      if (excluded.has(ref.id)) excluded.delete(ref.id); else excluded.add(ref.id);
                      return { ...current, excluded };
                    })}>{isExcluded ? COPY.include : COPY.notDuplicate}</button>
                </div> : null}
              </article>;
            })}
          </section>
        ))}
      </>}
  </Dialog>;
}
