import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { CheckCircle2, ScanSearch } from 'lucide-react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { Dialog, ToggleGroup } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { GHOST, TINTED } from '@/ui/projects/projectButtonStyles';
import { checkCatalogue, createCatalogueWorker } from './catalogueAnalysis';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';
import type { CatalogueFindingKind } from './catalogueFindings';
import { readCatalogueLookResults, type CatalogueLookResult } from './catalogueLookResults';
import { CatalogueResultTile, CatalogueTile, type CataloguePreviewCache } from './CatalogueTile';

const CHIP_BASE = 'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium tabular-nums text-primary';
const MATCH_CHIP = `${CHIP_BASE} bg-success-surface`;
const STAND_OUT_CHIP = `${CHIP_BASE} bg-warn-surface`;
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
  const headerBar = useRef<HTMLDivElement>(null);
  const viewSwitchWrap = useRef<HTMLDivElement>(null);
  // Resolves live during commit so Radix onOpenAutoFocus lands on the active view radio, never header ×.
  const initialFocus = useMemo<RefObject<HTMLElement>>(
    () => ({
      get current() {
        return viewSwitchWrap.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? headerBar.current;
      },
    }),
    [],
  );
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
  }, [attempt, initialFocus, project]);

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
  const projectLabel = project.name.trim();
  const subtitle = projectLabel ? `${projectLabel} · ${countNoun(total, 'photo')}` : countNoun(total, 'photo');
  const closeIsPrimary = !running && Boolean(check) && standOut.length === 0;
  const storefront = useMemo(() => project.documents.length === 0
    ? <DialogEmptyState icon={ScanSearch} message={COPY.noFindings} />
    : <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5" data-catalogue-storefront>
      {project.documents.map(photo => {
        const result = results.get(photo.id);
        return result && previewWorker ? <CatalogueResultTile key={photo.id} after={after} cache={previews} photo={photo} result={result} worker={previewWorker} />
          : <CatalogueTile key={photo.id} photo={photo} />;
      })}
    </ul>, [after, previewWorker, previews, project.documents, results]);
  return <Dialog open icon={ScanSearch} tone="tool" title={COPY.title} subtitle={subtitle} initialFocusRef={initialFocus}
    surfaceWidthClass="w-[min(1040px,calc(100vw-32px))]"
    surfaceClassName="max-h-[min(820px,calc(100vh-96px))]"
    footer={<>
      <button className={closeIsPrimary ? DIALOG_SUBMIT_BUTTON_CLASS : DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.close}</button>
      {standOut.length > 0 ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => onSelect(standOut)} type="button">{COPY.selectAll(standOut.length)}</button> : null}
    </>}
    onOpenChange={open => { if (!open) onClose(); }}>
    <div className="grid gap-4" ref={body}>
      <div className="sticky -top-4 z-10 -mx-4 -mt-4 grid gap-2 border-b border-hairline bg-elevated px-4 pb-3 pt-1 outline-none" ref={headerBar} tabIndex={-1}>
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-2" role="status">
              <p className="text-[13px] font-semibold leading-5 text-primary tabular-nums" data-catalogue-check-failed={!running && !check && failed ? '' : undefined}>
                {running ? COPY.progress(progress, total) : check
                  ? check.different || check.checked < total ? COPY.headline(check.checked)
                    : COPY.match
                  : failed ? COPY.failed : COPY.stopped}
              </p>
              {!running && check && check.checked > check.different ? <span className={MATCH_CHIP}>
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />{COPY.matchChip(check.checked - check.different)}
              </span> : null}
              {!running && check && check.different ? <span className={STAND_OUT_CHIP}>
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warn" />{COPY.standOutChip(check.different)}
              </span> : null}
            </div>
            {running ? <button className={GHOST} ref={progressButton} onClick={() => {
              checkController.current?.abort();
              initialFocus.current?.focus();
              setRunning(false);
            }} type="button">{COPY.cancel}</button>
              : !check ? <button className={TINTED} onClick={() => setAttempt(value => value + 1)} type="button">{failed ? COPY.tryAgain : COPY.resume}</button> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!showingFindings && results.size > 0 ? (
              <ToggleGroup items={[{ value: 'before', label: COPY.before }, { value: 'after', label: COPY.after }]}
                label={COPY.comparison} onValueChange={next => setAfter(next === 'after')} value={after ? 'after' : 'before'} />
            ) : null}
            <div className="inline-flex" ref={viewSwitchWrap}>
              <ToggleGroup items={[{ value: 'storefront', label: COPY.storefront }, { value: 'findings', label: COPY.findings }]}
                label={COPY.view} onValueChange={next => changeView(next === 'findings' ? 'findings' : 'storefront')} value={view} />
            </div>
          </div>
        </div>
        {check && check.checked < total ? <p className="text-[12px] text-secondary">{COPY.unavailable(total - check.checked)}</p> : null}
        {!showingFindings && lookResultsFailed ? <p className="text-[12px] text-secondary" data-catalogue-look-results-failed>{COPY.lookResultsFailed}</p> : null}
      </div>
      {showingFindings ? <section className="grid gap-3" aria-label={COPY.findings}>
        {!check ? <p className="text-[12px] text-secondary">{failed && !running ? COPY.failedFindings(progress, total) : COPY.partialFindings}</p>
          : findings.length === 0 ? <DialogEmptyState icon={CheckCircle2} message={COPY.noFindings} /> : null}
        {findings.map(({ kind, ids }) => <section
          className="grid gap-3 rounded-floating bg-control-fill p-3.5 shadow-[inset_0_0_0_1px_var(--hairline)]"
          key={kind}
          data-catalogue-finding={kind}
          aria-labelledby={`catalogue-${kind}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-primary" id={`catalogue-${kind}`}>
              <span>{COPY.groups[kind]}</span>
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-elevated px-1.5 text-[11px] font-medium tabular-nums text-secondary">
                {ids.length}
              </span>
            </h3>
            {check ? <div className="flex flex-wrap items-center gap-1.5">
              <button className={GHOST} onClick={() => onSelect(ids)} type="button">{COPY.select}</button>
              {MAKE_CONSISTENT.has(kind) ? <button className={TINTED} onClick={() => onMakeConsistent(ids)} type="button">{COPY.makeConsistent}</button> : null}
            </div> : null}
          </div>
          <ul className="flex flex-wrap gap-2.5">
            {ids.map(id => { const photo = photos.get(id); return photo && <CatalogueTile compact key={id} photo={photo} />; })}
          </ul>
        </section>)}
      </section> : <section aria-label={COPY.storefront}>{storefront}</section>}
    </div>
  </Dialog>;
}
