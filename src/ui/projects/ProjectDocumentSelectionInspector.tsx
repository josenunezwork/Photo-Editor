import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { DocumentSortOrder } from './browserModel';
import { projectDocumentSelectionPage } from './projectDocumentSelectionInspectorModel';
import { PROJECT_SELECTION_INSPECTOR_COPY as COPY } from './projectDocumentSelectionInspectorCopy';

/** Secondary recipe: 28px, 12px medium, lifted fill rather than the field inset. */
const BUTTON = 'focus-ring inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded bg-[var(--control-button-fill-on-panel)] px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-[var(--control-button-hover-on-panel)] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';

export function ProjectDocumentSelectionInspector({ id, documents, selected, shown, sort, busy, triggerRef, isCurrentView, onExclude }: {
  id: string; documents: readonly LibraryDocumentRef[]; selected: ReadonlySet<string>; shown: readonly LibraryDocumentRef[];
  sort: DocumentSortOrder; busy: boolean; triggerRef: RefObject<HTMLButtonElement>;
  isCurrentView: () => boolean; onExclude: (id: string) => boolean;
}) {
  const [requestedPage, setPage] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const projection = useMemo(() => projectDocumentSelectionPage(documents, selected, shown, sort, requestedPage),
    [documents, selected, shown, sort, requestedPage]);
  useLayoutEffect(() => { setPage(projection.page); }, [projection.page]);
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    // The floating trigger follows the grid in tab order, so forward Tab needs to start inside the inspector.
    if (section.ownerDocument.activeElement === triggerRef.current) section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'nearest' });
  }, [triggerRef]);
  return <section aria-label={COPY.title} className="mt-3 space-y-3 rounded-panel border border-border bg-panel p-3 text-[11px] text-secondary" id={id} ref={sectionRef} tabIndex={-1}>
    <p className="text-[13px] text-secondary">{COPY.description}</p>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button aria-disabled={projection.page === 0} className={BUTTON} onClick={() => {
        if (isCurrentView() && projection.page > 0) setPage(projection.page - 1);
      }} type="button">{COPY.previous}</button>
      <p aria-live="polite" aria-atomic="true" className="numeric">{COPY.page(projection.page + 1, projection.pages, projection.total)}</p>
      <button aria-disabled={projection.page + 1 === projection.pages} className={BUTTON} onClick={() => {
        if (isCurrentView() && projection.page + 1 < projection.pages) setPage(projection.page + 1);
      }} type="button">{COPY.next}</button>
    </div>
    {projection.rows.length === 0 ? <p>{COPY.empty}</p> : <ul className="max-h-72 space-y-1 overflow-y-auto" ref={list}>
      {projection.rows.map(row => <li className="flex flex-wrap items-center justify-between gap-3 rounded bg-panel-raised px-3 py-2" key={row.id}>
        <div className="min-w-0 flex-1">
          <p className="break-words text-[13px] font-medium text-primary">{row.title}</p>
          <p className="numeric">{row.shown ? COPY.shown : COPY.hidden} · {dimensionText(row.width, row.height)} · {COPY[row.source]}</p>
          <p>{row.rating === null ? COPY.unrated : COPY.rating(row.rating)} · {row.flag === null ? COPY.unflagged : COPY[row.flag]}</p>
        </div>
        <button aria-label={COPY.excludeLabel(row.title, row.position)} className={BUTTON} data-selection-exclude={row.id} disabled={busy}
          onClick={event => {
            const source = event.currentTarget;
            if (!isCurrentView() || !onExclude(row.id) || source.ownerDocument.activeElement !== source) return;
            const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[data-selection-exclude]') ?? [])];
            const index = buttons.indexOf(source);
            (buttons[index + 1] ?? buttons[index - 1] ?? triggerRef.current)?.focus();
          }} type="button">{COPY.exclude}</button>
      </li>)}
    </ul>}
  </section>;
}

export default ProjectDocumentSelectionInspector;
