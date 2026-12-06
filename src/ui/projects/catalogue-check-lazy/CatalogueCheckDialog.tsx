import { useEffect, useMemo, useRef, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { Dialog } from '@/ui/primitives/Dialog';
import { checkCatalogue, createCatalogueWorker } from './catalogueAnalysis';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';
import type { CatalogueFindingKind } from './catalogueFindings';
import { readCatalogueLookResults, type CatalogueLookResult } from './catalogueLookResults';
import { CatalogueResultTile, CatalogueTile, type CataloguePreviewCache } from './CatalogueTile';

const BUTTON = 'focus-ring rounded border border-border bg-input px-3 py-1.5 text-xs font-medium text-primary hover:bg-hover aria-pressed:bg-hover';
const MAKE_CONSISTENT = new Set<CatalogueFindingKind>(['background', 'small-product', 'edge-to-edge', 'off-centre', 'shape', 'corner-logo']);

export default function CatalogueCheckDialog({ project, onClose, onSelect, onMakeConsistent }: {
  readonly project: LibraryProject;
  readonly onClose: () => void;
  readonly onSelect: (ids: readonly string[]) => void;
  readonly onMakeConsistent: (ids: readonly string[]) => void;
}) {
  const [view, setView] = useState<'storefront' | 'findings'>('storefront');
  const [after, setAfter] = useState(false);
  const [check, setCheck] = useState<Awaited<ReturnType<typeof checkCatalogue>> | null>(null);
  const [partial, setPartial] = useState<Awaited<ReturnType<typeof checkCatalogue>> | null>(null);
  const [progress, setProgress] = useState(0);
  const [running, setRunning] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [{ results, previews }, setLookResults] = useState<{
    results: ReadonlyMap<string, CatalogueLookResult>;
    previews: CataloguePreviewCache;
  }>(() => ({ results: new Map(), previews: new Map() }));
  const checkController = useRef<AbortController | null>(null);
  const progressButton = useRef<HTMLButtonElement>(null);
  const initialFocus = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const jobs = useAutomationJobsStore(state => state.jobs);
  const [previewWorker, setPreviewWorker] = useState<ReturnType<typeof createCatalogueWorker> | null>(null);
  const photos = useMemo(() => new Map(project.documents.map(photo => [photo.id, photo])), [project.documents]);

  useEffect(() => {
    const worker = createCatalogueWorker();
    setPreviewWorker(worker);
    return worker.close;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    checkController.current = controller;
    setCheck(null);
    setPartial(null);
    setProgress(0);
    setRunning(true);
    const { signal } = controller;
    void checkCatalogue(project, signal, (count, findings) => {
      setProgress(count);
      if (findings) setPartial(findings);
    }).then(value => {
      if (!signal.aborted) setCheck(value);
    }).catch(() => undefined).finally(() => {
      if (!signal.aborted) {
        if (document.activeElement === progressButton.current) initialFocus.current?.focus();
        setRunning(false);
      }
    });
    return () => controller.abort();
  }, [attempt, project]);

  useEffect(() => {
    // Store updates refresh newly prepared results while the dialog remains open.
    const controller = new AbortController();
    void readCatalogueLookResults(project, jobs, automationJobsDatabase, controller.signal).then(value => {
      if (!controller.signal.aborted) setLookResults({ results: value, previews: new Map() });
    }).catch(() => {
      if (!controller.signal.aborted) setLookResults({ results: new Map(), previews: new Map() });
    });
    return () => controller.abort();
  }, [jobs, project]);

  const changeView = (next: typeof view) => {
    body.current?.parentElement?.scrollTo(0, 0);
    setView(next);
  };
  const findings = (check ?? partial)?.findings ?? [];
  const showingFindings = view === 'findings';
  const total = project.documents.length;
  const storefront = useMemo(() => <ul className="grid grid-cols-3 gap-1 rounded bg-border p-1 sm:grid-cols-4 lg:grid-cols-6" data-catalogue-storefront>
    {project.documents.map(photo => {
      const result = results.get(photo.id);
      return result && previewWorker ? <CatalogueResultTile key={photo.id} after={after} cache={previews} photo={photo} result={result} worker={previewWorker} />
        : <CatalogueTile key={photo.id} photo={photo} />;
    })}
  </ul>, [after, previewWorker, previews, project.documents, results]);
  return <Dialog open title={COPY.title} initialFocusRef={initialFocus}
    surfaceWidthClass="w-[min(1180px,calc(100vw-32px))]"
    onOpenChange={open => { if (!open) onClose(); }}>
    <div className="grid gap-4 pb-3" ref={body}>
      <div className="sticky -top-4 z-10 -mx-1 -mt-1 grid gap-2 bg-panel p-1 outline-none" ref={initialFocus} tabIndex={-1}>
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-primary tabular-nums" role="status">
              {running ? COPY.progress(progress, total) : check
                ? check.different ? COPY.summary(check.checked - check.different, check.checked, check.different)
                  : check.checked === total ? COPY.match : null
                : COPY.stopped}
            </p>
            {running ? <button className={BUTTON} ref={progressButton} onClick={() => {
              checkController.current?.abort();
              initialFocus.current?.focus();
              setRunning(false);
            }} type="button">{COPY.cancel}</button>
              : !check ? <button className={BUTTON} onClick={() => setAttempt(value => value + 1)} type="button">{COPY.resume}</button> : null}
          </div>
          <div aria-label={COPY.view} className="flex gap-1" role="group">
            <button aria-pressed={!showingFindings} className={BUTTON} onClick={() => changeView('storefront')} type="button">{COPY.storefront}</button>
            <button aria-pressed={showingFindings} className={BUTTON} onClick={() => changeView('findings')} type="button">{COPY.findings}</button>
          </div>
        </div>
        {check && check.checked < total ? <p className="text-xs text-secondary">{COPY.unavailable(total - check.checked)}</p> : null}
        {!showingFindings && results.size > 0 ? <div className="flex gap-1" aria-label={COPY.comparison} role="group">
          <button aria-pressed={!after} className={BUTTON} onClick={() => setAfter(false)} type="button">{COPY.before}</button>
          <button aria-pressed={after} className={BUTTON} onClick={() => setAfter(true)} type="button">{COPY.after}</button>
        </div> : null}
      </div>
      {showingFindings ? <section className="grid gap-6" aria-label={COPY.findings}>
        {!check ? <p className="text-xs text-secondary">{COPY.partialFindings}</p>
          : findings.length === 0 ? <p className="text-xs text-secondary">{COPY.noFindings}</p> : null}
        {findings.map(({ kind, ids }) => <section className="grid gap-2" key={kind} data-catalogue-finding={kind} aria-labelledby={`catalogue-${kind}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-primary" id={`catalogue-${kind}`}>{COPY.groups[kind]} · {ids.length}</h3>
            {check ? <div className="flex flex-wrap gap-1">
              <button className={BUTTON} onClick={() => onSelect(ids)} type="button">{COPY.select}</button>
              {MAKE_CONSISTENT.has(kind) ? <button className={BUTTON} onClick={() => onMakeConsistent(ids)} type="button">{COPY.makeConsistent}</button> : null}
            </div> : null}
          </div>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1 rounded bg-border p-1">
            {ids.map(id => { const photo = photos.get(id); return photo && <CatalogueTile key={id} photo={photo} />; })}
          </ul>
        </section>)}
      </section> : <section aria-label={COPY.storefront}>{storefront}</section>}
    </div>
  </Dialog>;
}
