/**
 * The project's destinations on its page: one quiet line with what each still needs, and the window behind it. The
 * line appears once the project has a destination; before that the window opens from the ⋯ menu.
 */
import { useEffect, useMemo, useState } from 'react';
import { Check, CircleAlert, Send } from 'lucide-react';

import { photosToDeliver } from '@/lib/library/deliverables/deliveryState';
import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryProject } from '@/lib/library/types';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { BUTTON_CHIP_GHOST, BUTTON_CHIP_TOGGLE, BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { ProjectDocumentBatchOperation } from '@/ui/projects/projectDocumentBatch';
import type { ConfirmedBatchExportReview } from '@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog';
import { DELIVERABLES_COPY as COPY } from './deliverablesCopy';
import { useDeliveryReport } from './deliveryReports';
import { useProjectDeliveries } from './useProjectDeliveries';

const DestinationsWindow = retryableSurface(async () => ({ default: (await import('./window/DestinationsWindow')).DestinationsWindow }),
  COPY.title, 'dialog', { widthClass: 'w-[min(960px,calc(100vw-24px))]', rows: 8 });

export interface ProjectDeliverablesProps {
  readonly project: LibraryProject;
  readonly decisions: PhotoDecisions;
  /** False until the page knows which photos hold a result nobody has kept yet; no export starts before that. */
  readonly lookReady: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Whether the grid still shows the photos last passed to `onShow`. */
  readonly showing: boolean;
  readonly onShow: (photoIds: ReadonlySet<string> | null) => void;
  readonly selectedIds: ReadonlySet<string>;
  readonly unsavedIds: () => ReadonlySet<string>;
  /** Why an export cannot start now, or null. */
  readonly refusal: string | null;
  /** Starts the project's own export with this review; false when it could not. */
  readonly onExport: (review: ConfirmedBatchExportReview, operation: ProjectDocumentBatchOperation) => boolean;
}

/** Where the window opens: every destination, one of them, the starting points, or the last run's report. */
export type DestinationsPlace = { readonly at: 'all' | 'add' | 'report' } | { readonly at: 'one'; readonly id: string };

export function ProjectDeliverables(props: ProjectDeliverablesProps) {
  const { project, open, onOpenChange, showing, onShow } = props;
  const view = useProjectDeliveries(project, props.decisions);
  const report = useDeliveryReport(project);
  const [place, setPlace] = useState<DestinationsPlace>({ at: 'all' });
  const [shownId, setShownId] = useState<string | null>(null);
  const { destinations } = view;
  const waiting = useMemo(() => new Map(destinations.map(delivery =>
    [delivery.destination.id, new Set(photosToDeliver(delivery).map(ref => ref.id))])), [destinations]);
  const shown = shownId === null ? null : waiting.get(shownId) ?? null;
  // The narrowed grid follows its destination: photos leave it as they are exported, and an empty set ends it.
  useEffect(() => {
    if (shownId === null) return;
    if (!shown || shown.size === 0) { setShownId(null); onShow(null); } else onShow(shown);
    // `onShow` only hands the set to the page; a new function identity is no new set.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onShow` changes on every page render and would set the filter in a loop
  }, [shown, shownId]);
  useEffect(() => { if (!showing) setShownId(null); }, [showing]);
  useEffect(() => { if (!open) setPlace({ at: 'all' }); }, [open]);

  const openAt = (next: DestinationsPlace, opener: HTMLElement) => {
    rememberDialogOpener(opener);
    setPlace(next);
    onOpenChange(true);
  };
  const files = [...waiting.values()].reduce((sum, ids) => sum + ids.size, 0);
  const single = destinations.length === 1 ? destinations[0]! : null;
  return <>
    {view.status === 'failed' ? <section className="mt-2 flex min-h-9 items-center gap-2 rounded-panel bg-control-fill px-3 py-1 text-[12px] text-secondary" data-project-destinations="failed">
      <p role="alert" className="min-w-0 flex-1">{COPY.strip.failed}</p>
      <button type="button" className={BUTTON_GHOST} onClick={view.retry}>{COPY.strip.tryAgain}</button>
    </section> : null}
    {destinations.length > 0 ? <section aria-label={COPY.strip.label} data-project-destinations="true"
      className="mt-2 flex min-h-9 items-center gap-3 rounded-panel bg-control-fill py-1 pl-3 pr-1.5 text-[12px]">
      <span className="flex shrink-0 items-center gap-1.5 font-medium text-secondary"><Send aria-hidden="true" className="h-3.5 w-3.5" />{COPY.strip.label}</span>
      <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        {destinations.map(({ destination, counts, overCap }) => {
          const count = waiting.get(destination.id)?.size ?? 0;
          const capKb = destination.recipe.format !== 'png' ? destination.recipe.maxFileKb : null;
          return <li key={destination.id} className="flex min-w-0 items-center gap-0.5" data-destination={destination.id}>
            <button type="button" className={BUTTON_CHIP_GHOST + ' !text-primary'} aria-label={COPY.strip.open(destination.name)}
              onClick={event => openAt({ at: 'one', id: destination.id }, event.currentTarget)}>
              <span className="max-w-40 truncate">{destination.name}</span></button>
            {count > 0 ? <button type="button" className={BUTTON_CHIP_TOGGLE + ' tabular-nums'} aria-pressed={shownId === destination.id}
              aria-label={COPY.strip.waitingName(destination.name, count)} title={[COPY.split(counts.changed, counts.never), counts.held > 0 ? COPY.strip.held(counts.held) : ''].filter(Boolean).join(', ')}
              onClick={() => { if (shownId === destination.id) { setShownId(null); onShow(null); } else setShownId(destination.id); }}>
              {COPY.strip.waiting(count)}</button>
              : counts.held > 0 ? <span className="px-1 text-[11px] text-muted">{COPY.strip.held(counts.held)}</span>
              : counts.current > 0 && overCap > 0 && capKb !== null ? <button type="button" className={BUTTON_CHIP_GHOST + ' gap-1 tabular-nums text-primary'}
                onClick={event => openAt({ at: 'one', id: destination.id }, event.currentTarget)}>
                <CircleAlert aria-hidden="true" className="h-3 w-3 text-warn" />{COPY.strip.overCap(overCap, capKb)}</button>
              : <span className="flex items-center gap-1 px-1 text-[11px] text-muted">
                {counts.current > 0 ? <Check aria-hidden="true" className="h-3 w-3 text-success" /> : null}{counts.current > 0 ? COPY.strip.upToDate : COPY.strip.none}</span>}
          </li>;
        })}
      </ul>
      {report ? <button type="button" className={BUTTON_GHOST} data-destinations-report="true"
        onClick={event => openAt({ at: 'report' }, event.currentTarget)}>{COPY.strip.report}</button> : null}
      <button type="button" className={files > 0 ? BUTTON_SECONDARY : BUTTON_GHOST} data-destinations-export="true"
        onClick={event => openAt(single ? { at: 'one', id: single.destination.id } : { at: 'all' }, event.currentTarget)}>
        {files === 0 ? COPY.strip.manage : single ? COPY.strip.exportOne : COPY.strip.exportAll}</button>
    </section> : null}
    {open && view.status !== 'loading' ? <DestinationsWindow {...props} deliveries={destinations} report={report} place={place} onPlace={setPlace}
      onShowPhotos={ids => { setShownId(null); onOpenChange(false); onShow(ids); }} onClose={() => onOpenChange(false)} /> : null}
  </>;
}
