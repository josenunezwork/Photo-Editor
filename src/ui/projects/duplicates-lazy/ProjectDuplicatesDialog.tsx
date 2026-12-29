import { useEffect, useRef, useState } from 'react';
import { CopyCheck, Crown, TriangleAlert } from 'lucide-react';
import type { LibraryProject } from '@/lib/library/types';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { Checkbox, Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { ProjectDocumentTarget } from '@/ui/projects/projectDocumentBatch';
import { duplicateExtras, type DuplicatePhoto } from './duplicateGroups';
import { duplicateRemovalTarget } from './duplicateRemoval';
import { PROJECT_DUPLICATE_COPY as COPY } from './projectDuplicateCopy';
import { scanProjectDuplicates } from './projectDuplicateScan';
import { SpokenProgress } from '@/ui/projects/ProgressStatus';

interface Choices {
  keeper: string;
  excluded: ReadonlySet<string>;
  selected: ReadonlyMap<string, boolean>;
}

/** One sentence while checking or when nothing matched; room for photo rows only when there are rows. */
export const DUPLICATES_NARROW_WIDTH_CLASS = 'w-[min(440px,calc(100vw-2rem))]';
export const DUPLICATES_WIDE_WIDTH_CLASS = 'w-[min(880px,calc(100vw-2rem))]';
const DANGER_PRIMARY_CLASS = DIALOG_SUBMIT_BUTTON_CLASS.replace('border-action-border bg-action', 'border-danger bg-danger-action')
  .replace('hover:bg-action-hover', 'hover:bg-danger-action-hover').replace('hover:ring-action-border', 'hover:ring-danger').replace('focus-ring ', 'focus-ring-danger ')
  .replaceAll('text-on-action', 'text-white');

const EMPTY_CHOICES = { excluded: new Set<string>(), selected: new Map<string, boolean>() };

function reviewGroup(group: readonly DuplicatePhoto[], choices?: Choices) {
  const keeper = group.find(photo => photo.ref.id === choices?.keeper) ?? group[0];
  const { selected, excluded } = choices ?? EMPTY_CHOICES;
  const cards = group.map(photo => {
    const keeperCard = photo === keeper;
    const isExcluded = excluded.has(photo.ref.id);
    const { onlyAlike, ...extras } = duplicateExtras(photo, keeper);
    const warnings = (Object.keys(extras) as (keyof typeof extras)[]).filter(key => extras[key]).map(key => COPY[key]);
    const bytes = photo.fileBytes ?? photo.ref.storageBytes;
    return {
      photo, keeperCard, isExcluded, onlyAlike, warnings,
      size: !isExcluded && bytes !== undefined ? COPY.fileSize(bytes) : null,
      remove: !keeperCard && !isExcluded && (selected.get(photo.ref.id) ?? (!onlyAlike && warnings.length === 0)),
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
    icon={CopyCheck} subtitle={COPY.subtitle(project.name, project.documents.length)}
    surfaceWidthClass={rows.length ? DUPLICATES_WIDE_WIDTH_CLASS : DUPLICATES_NARROW_WIDTH_CLASS}
    footer={rows.length ? <div className="flex items-center justify-end gap-2">
      <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose}>{COPY.cancel}</button>
      <button type="button"
        className={DANGER_PRIMARY_CLASS}
        disabled={busy || removalCount === 0} onClick={() => {
          const targets = rows.flatMap(row => row.cards.filter(card => card.remove)
            .map(card => duplicateRemovalTarget(project.createdAt, card.photo.ref, row.keeper.ref)));
          if (onRemove(targets)) onClose();
        }}>{COPY.remove(removalCount)}</button>
    </div> : undefined}>
    {failed ? <div className="flex items-center gap-3 rounded-floating bg-warn-surface px-3 py-2.5">
      <TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0 text-warn" />
      <p role="alert" className="min-w-0 flex-1 text-[13px] text-primary">{COPY.failed}</p>
      <button type="button" onClick={retry} className={DIALOG_CANCEL_BUTTON_CLASS + ' text-primary'}>{COPY.tryAgain}</button>
    </div> : !results
      ? <div className="space-y-2 py-2" data-duplicates-checking>
        <p ref={statusRef} tabIndex={-1} className="text-[13px] tabular-nums text-secondary outline-none">{COPY.checking(progress.done, progress.total)}</p>
        {/* The line above takes focus after Try Again, so it stays readable; only this one is announced. */}
        <SpokenProgress phase="checking" text={COPY.checking(progress.done, progress.total)} done={progress.done} total={progress.total} />
        <PhotoArches done={progress.done} total={progress.total} />
      </div> : <>
        {results.unavailable ? <p role="status" className="mb-3 flex items-center gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] text-primary">
          <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" />{COPY.unavailable(results.unavailable)}</p> : null}
        {!results.unavailable && !rows.length ? <div role="status"><DialogEmptyState spot="setDone" message={COPY.empty} /></div> : null}
        {rows.length ? <p className="mb-3 text-[12px] text-secondary">{COPY.review(rows.length)}</p> : null}
        {rows.map(({ id, keeper, cards, showSize }, index) => (
          <section key={id} aria-label={COPY.group(index + 1)} data-duplicate-group
            className="mb-3 flex items-stretch gap-2 overflow-x-auto rounded-floating bg-control-fill p-2 last:mb-0">
            {cards.map(({ photo, keeperCard, isExcluded, onlyAlike, warnings, remove, size }) => {
              const { ref } = photo;
              return <article key={ref.id} data-duplicate-photo={ref.id}
                className={'flex w-44 shrink-0 flex-col gap-2 rounded p-2 transition-colors duration-150 ease-pro '
                  + (keeperCard ? 'bg-accent-surface-strong' : isExcluded ? 'bg-control-fill opacity-60' : 'bg-elevated')}>
                <button type="button" aria-pressed={keeperCard} aria-label={COPY.chooseKeeper(ref.title)}
                  disabled={isExcluded} className="focus-ring block rounded text-start disabled:cursor-default"
                  onClick={() => {
                    if (keeperCard) return;
                    update(id, keeper.ref.id, current => ({
                      ...current, keeper: ref.id, selected: new Map([...current.selected].filter(([, checked]) => !checked)),
                    }));
                  }}>
                  <LibraryThumbnailImage value={ref.thumbnail} className="h-full w-full object-contain"
                    wrapperClassName="flex h-28 items-center justify-center overflow-hidden rounded bg-inset"
                    fallback={<span className="text-[11px] text-secondary">{COPY.noPreview}</span>} />
                  <span className={'mt-2 flex items-center justify-between gap-1 text-[12px] font-semibold ' + (keeperCard ? 'text-primary' : 'text-primary')}>
                    <span className="flex items-center gap-1">{keeperCard ? <Crown aria-hidden="true" className="h-3.5 w-3.5" /> : null}
                      {keeperCard ? COPY.keep : isExcluded ? COPY.notDuplicate : onlyAlike ? COPY.alike : COPY.duplicate}</span>
                    {!keeperCard && !isExcluded ? <span className="shrink-0 whitespace-nowrap rounded-full bg-control-fill px-2 py-0.5 text-[11px] font-medium text-secondary">{COPY.keepInstead}</span> : null}
                  </span>
                  <span className="mt-0.5 line-clamp-2 min-h-8 break-all text-[12px] leading-4 text-primary" title={ref.title}>{ref.title}</span>
                </button>
                <p className="text-[11px] leading-4 tabular-nums text-muted">{COPY.dimensions(ref.width, ref.height)}
                  {showSize && size ? <><br />{size}</> : null}
                </p>
                {!keeperCard && !isExcluded && onlyAlike ? <p className="text-[11px] leading-4 text-primary">{COPY.compare}</p> : null}
                {!keeperCard && !isExcluded && warnings.length ? <p className="flex gap-1 text-[11px] leading-4 text-primary"><TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />{COPY.hasExtras(warnings)}</p> : null}
                {!keeperCard ? <div className="mt-auto space-y-1.5 pt-1">
                  {!isExcluded ? <Checkbox aria-label={COPY.select(ref.title)} checked={remove} label={COPY.removeOne}
                      onChange={event => {
                        const checked = event.currentTarget.checked;
                        update(id, keeper.ref.id, current => ({ ...current, selected: new Map(current.selected).set(ref.id, checked) }));
                      }} /> : null}
                  <button type="button" className="focus-ring block rounded text-[11px] text-muted transition-colors duration-150 ease-pro hover:text-primary"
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
