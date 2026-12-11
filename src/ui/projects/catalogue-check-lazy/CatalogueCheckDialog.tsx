import { useEffect, useMemo, useRef, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { Dialog, ToggleGroup } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { checkCatalogue, createCatalogueWorker } from './catalogueAnalysis';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';
import type { CatalogueFindingKind } from './catalogueFindings';
import { readCatalogueLookResults, type CatalogueLookResult } from './catalogueLookResults';
import { CatalogueResultTile, CatalogueTile, type CataloguePreviewCache } from './CatalogueTile';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';

const CHIP = 'inline-flex h-6 items-center gap-1.5 rounded-full bg-input px-2 text-[12px] tabular-nums text-secondary';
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
  const [failed, setFailed] = useState(false);
  const [lookResultsFailed, setLookResultsFailed] = useState(false);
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
    setFailed(false);
    const { signal } = controller;
    void checkCatalogue(project, signal, (count, findings) => {
      setProgress(count);
      if (findings) setPartial(findings);
    }).then(value => {
      if (!signal.aborted) setCheck(value);
    }).catch(() => { if (!signal.aborted) setFailed(true); }).finally(() => {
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
    setLookResultsFailed(false);
    void readCatalogueLookResults(project, jobs, automationJobsDatabase, controller.signal).then(value => {
      if (!controller.signal.aborted) setLookResults({ results: value, previews: new Map() });
    }).catch(() => {
      if (!controller.signal.aborted) {
        setLookResults({ results: new Map(), previews: new Map() });
        setLookResultsFailed(true);
      }
    });
    return () => controller.abort();
  }, [jobs, project]);

  const changeView = (next: typeof view) => {
    body.current?.parentElement?.scrollTo(0, 0);
    setView(next);
  };
  const findings = (check ?? partial)?.findings ?? [];
  const standOut = useMemo(() => check ? [...new Set(check.findings.flatMap(group => group.ids))] : [], [check]);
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
    surfaceClassName="h-[min(820px,calc(100vh-96px))] [&>:nth-child(2)]:flex-1"
    footer={<>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.close}</button>
      {standOut.length > 0 ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => onSelect(standOut)} type="button">{COPY.selectAll(standOut.length)}</button> : null}
    </>}
    onOpenChange={open => { if (!open) onClose(); }}>
    <div className="grid gap-4 pb-3" ref={body}>
      <div className="sticky -top-4 z-10 -mx-1 -mt-1 grid gap-2 bg-panel p-1 outline-none" ref={initialFocus} tabIndex={-1}>
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-2" role="status">
              <p className="text-[15px] font-semibold text-primary tabular-nums" data-catalogue-check-failed={!running && !check && failed ? '' : undefined}>
                {running ? COPY.progress(progress, total) : check
                  ? check.different || check.checked < total ? COPY.headline(check.checked)
                    : COPY.match
                  : failed ? COPY.failed : COPY.stopped}
              </p>
              {!running && check && check.checked > check.different ? <span className={CHIP}>
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />{COPY.matchChip(check.checked - check.different)}
              </span> : null}
              {!running && check && check.different ? <span className={CHIP}>
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warn" />{COPY.standOutChip(check.different)}
              </span> : null}
            </div>
            {running ? <button className={SECONDARY} ref={progressButton} onClick={() => {
              checkController.current?.abort();
              initialFocus.current?.focus();
              setRunning(false);
            }} type="button">{COPY.cancel}</button>
              : !check ? <button className={SECONDARY} onClick={() => setAttempt(value => value + 1)} type="button">{failed ? COPY.tryAgain : COPY.resume}</button> : null}
          </div>
          <ToggleGroup items={[{ value: 'storefront', label: COPY.storefront }, { value: 'findings', label: COPY.findings }]}
            label={COPY.view} onValueChange={next => changeView(next === 'findings' ? 'findings' : 'storefront')} value={view} />
        </div>
        {check && check.checked < total ? <p className="text-xs text-secondary">{COPY.unavailable(total - check.checked)}</p> : null}
        {!showingFindings && lookResultsFailed ? <p className="text-xs text-secondary" data-catalogue-look-results-failed>{COPY.lookResultsFailed}</p> : null}
        {!showingFindings && results.size > 0 ? <div>
          <ToggleGroup items={[{ value: 'before', label: COPY.before }, { value: 'after', label: COPY.after }]}
            label={COPY.comparison} onValueChange={next => setAfter(next === 'after')} value={after ? 'after' : 'before'} />
        </div> : null}
      </div>
      {showingFindings ? <section className="grid gap-6" aria-label={COPY.findings}>
        {!check ? <p className="text-xs text-secondary">{failed && !running ? COPY.failedFindings(progress, total) : COPY.partialFindings}</p>
          : findings.length === 0 ? <p className="text-xs text-secondary">{COPY.noFindings}</p> : null}
        {findings.map(({ kind, ids }) => <section className="grid gap-2" key={kind} data-catalogue-finding={kind} aria-labelledby={`catalogue-${kind}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-primary" id={`catalogue-${kind}`}>{COPY.groups[kind]} · {ids.length}</h3>
            {check ? <div className="flex flex-wrap gap-1">
              <button className={SECONDARY} onClick={() => onSelect(ids)} type="button">{COPY.select}</button>
              {MAKE_CONSISTENT.has(kind) ? <button className={SECONDARY} onClick={() => onMakeConsistent(ids)} type="button">{COPY.makeConsistent}</button> : null}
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
