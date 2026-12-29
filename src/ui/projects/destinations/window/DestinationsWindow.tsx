/** The project's destinations: what each still needs, the checks before an export, the export, and its report. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Plus, Send } from 'lucide-react';

import { batchExportConflictPolicy, INDIVIDUAL_BATCH_EXPORT_LIMIT, type BatchExportConflictPolicy, type BatchExportDestination } from '@/lib/library/batchExportSettings';
import {
  DESTINATION_STARTERS, MAX_PROJECT_DESTINATIONS, cleanDestinationName, destinationProjectKey, freeDestinationName,
  type DestinationStarterId, type ProjectDestination,
} from '@/lib/library/deliverables/destination';
import { destinationExportSettings, destinationNameClashes } from '@/lib/library/deliverables/destinationSettings';
import type { DestinationDelivery } from '@/lib/library/deliverables/deliveryState';
import { projectDeliveryStore } from '@/lib/library/deliverables/deliveryStore';
import { canvasPaddingSides, isTooSmall, photoAccess, preflight, type PhotoAccess } from '@/lib/library/deliverables/preflight';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { BUTTON_GHOST, BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { Select } from '@/ui/primitives/Select';
import { plannedBatchExportOutput } from '@/ui/projects/batch-export-review-lazy/batchExportDimensions';
import { BATCH_EXPORT_REVIEW_COPY as EXPORT_COPY } from '@/ui/projects/batch-export-review-lazy/batchExportReviewCopy';
import { useReplaceFilesQuestion } from '@/ui/projects/batch-export-review-lazy/ReplaceFilesQuestion';
import { DELIVERABLES_COPY as COPY, recipeSummary } from '@/ui/projects/destinations/deliverablesCopy';
import { setDeliveryReport, type ShownDeliveryReport } from '@/ui/projects/destinations/deliveryReports';
import type { DestinationsPlace, ProjectDeliverablesProps } from '@/ui/projects/destinations/ProjectDeliverables';
import { DeliveryReportView } from './DeliveryReportView';
import { deliveryRun, type PlannedDelivery } from './deliveryRun';
import { DestinationEditor, draftProblems, type DestinationDraft } from './DestinationEditor';
import { CheckLines, DestinationPane } from './DestinationPane';
import { hasVisibleEdgeBand, sampleThumbnailEdges, type BorderEdgeColors } from './edgeBackgroundCheck';

const STARTER_IDS = Object.keys(DESTINATION_STARTERS) as DestinationStarterId[];
const NO_ACCESS: ReadonlyMap<string, PhotoAccess> = new Map();
const NO_EDGES: ReadonlyMap<string, BorderEdgeColors> = new Map();
type Editing = { readonly id: string | null; readonly from?: ProjectDestination; readonly draft: DestinationDraft };

export interface DestinationsWindowProps extends ProjectDeliverablesProps {
  readonly deliveries: readonly DestinationDelivery[];
  readonly report: ShownDeliveryReport | null;
  readonly place: DestinationsPlace;
  readonly onPlace: (place: DestinationsPlace) => void;
  readonly onShowPhotos: (ids: ReadonlySet<string>) => void;
  readonly onClose: () => void;
}

export function DestinationsWindow({
  project, decisions, lookReady, selectedIds, unsavedIds, refusal, onExport, deliveries, report, place, onPlace, onShowPhotos, onClose,
}: DestinationsWindowProps) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<ProjectDestination | null>(null);
  const [skipSmall, setSkipSmall] = useState<ReadonlySet<string>>(new Set());
  const [again, setAgain] = useState<string | null>(null);
  const [toChoice, setTo] = useState<BatchExportDestination['kind'] | null>(null);
  const [conflict, setConflict] = useState<BatchExportConflictPolicy>('keep-both');
  const [runError, setRunError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const replaceFiles = useReplaceFilesQuestion();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const key = destinationProjectKey(project);
  const universe = useMemo(() => project.documents.filter(ref => ref.source.kind !== 'placeholder'), [project.documents]);
  const elsewhere = useMemo(() => project.documents.filter(ref => ref.source.kind === 'placeholder'), [project.documents]);
  const [unsaved] = useState(unsavedIds);

  // Which linked files open, read once per window and project: a question to the browser, never a permission request.
  const [access, setAccess] = useState<ReadonlyMap<string, PhotoAccess> | null>(null);
  const [edgeColors, setEdgeColors] = useState<ReadonlyMap<string, BorderEdgeColors>>(NO_EDGES);
  useEffect(() => {
    const controller = new AbortController();
    void photoAccess(universe, controller.signal).then(found => { if (!controller.signal.aborted) setAccess(found); });
    void sampleThumbnailEdges(universe, controller.signal).then(found => { if (!controller.signal.aborted) setEdgeColors(found); });
    return () => controller.abort();
  }, [universe]);
  const checking = access === null || !lookReady;

  const planned = useMemo(() => deliveries.map((delivery): PlannedDelivery => {
    const { destination } = delivery;
    // Held photos are asked for too, so the checks and the report name them; the checks keep them out.
    const wanted = delivery.photos.filter(({ state }) => state !== 'left-out' && (state !== 'current' || again === destination.id)).map(photo => photo.ref);
    const bg = destination.recipe.background ?? (destination.recipe.format === 'jpeg' ? '#ffffff' : null);
    const edgeBandIds = destination.recipe.shape === 'canvas' && bg !== null && edgeColors.size > 0
      ? new Set(wanted.filter(ref => {
        const edges = edgeColors.get(ref.id);
        return edges !== undefined && hasVisibleEdgeBand(edges, canvasPaddingSides(ref, destination.recipe), bg);
      }).map(ref => ref.id))
      : undefined;
    const checked = preflight({ recipe: destination.recipe, wanted, elsewhere, decisions, unsavedIds: unsaved, access: access ?? NO_ACCESS, edgeBandIds });
    const skipped = skipSmall.has(destination.id) ? checked.ready.filter(ref => isTooSmall(ref, destination.recipe)) : [];
    const skippedIds = new Set(skipped.map(ref => ref.id));
    return { delivery, preflight: checked, skippedIds, photos: checked.ready.filter(ref => !skippedIds.has(ref.id)) };
  }), [access, again, decisions, deliveries, edgeColors, elsewhere, skipSmall, unsaved]);

  // A destination deleted in another tab falls back to the overview.
  const one = place.at === 'one' ? planned.find(entry => entry.delivery.destination.id === place.id) ?? null : null;
  const at = place.at === 'one' && !one ? 'all' : place.at === 'report' && !report ? 'all' : place.at;
  const view = editing ? 'edit' : at === 'all' && deliveries.length === 0 ? 'add' : at;
  const going = (view === 'one' && one ? [one] : planned).filter(entry => entry.photos.length > 0);
  const files = going.reduce((sum, entry) => sum + entry.photos.length, 0);

  const canPickFolder = typeof window.showDirectoryPicker === 'function';
  const downloadsAllowed = going.length <= 1 && files <= INDIVIDUAL_BATCH_EXPORT_LIMIT;
  const preferred = toChoice ?? (canPickFolder ? 'folder' : 'zip');
  const to = preferred === 'downloads' && !downloadsAllowed ? 'zip' : preferred;

  const start = async () => {
    if (picking || files === 0 || checking || refusal !== null) return;
    setRunError(null);
    let destination: BatchExportDestination = to === 'downloads' ? { kind: 'downloads' } : { kind: 'zip' };
    if (to === 'folder') {
      if (!window.showDirectoryPicker) return;
      setPicking(true);
      try {
        destination = { kind: 'folder', directory: await window.showDirectoryPicker({ mode: 'readwrite' }) };
      } catch (error) {
        if (mounted.current && !(error instanceof DOMException && error.name === 'AbortError')) setRunError(EXPORT_COPY.folderError);
        return;
      } finally {
        if (mounted.current) setPicking(false);
      }
      if (!mounted.current) return;
    }
    const run = deliveryRun({
      project, universe, planned: view === 'one' && one ? [one] : planned, to: destination, conflictPolicy: to === 'folder' ? conflict : 'keep-both',
      now: new Date(), store: projectDeliveryStore(), onReport: next => setDeliveryReport(project, next),
    });
    if (run && destination.kind === 'folder') {
      setPicking(true);
      const agreed = await replaceFiles.ask(destination.directory, run.review);
      if (!mounted.current) return;
      setPicking(false);
      if (!agreed) return;
      if (agreed.size > 0) run.review = { ...run.review, destination: { ...destination, agreed } };
    }
    if (run && onExport(run.review, run.operation)) onClose();
    else setRunError(COPY.run.couldNotStart);
  };

  // Without product codes a name by product would only repeat the title with a number after it.
  const hasProducts = universe.some(ref => ref.product?.sku ?? ref.product?.handle);
  const begin = (id: DestinationStarterId) => setEditing({
    id: null, draft: {
      name: freeDestinationName(COPY.starters.names[id], deliveries.map(entry => entry.destination.name)),
      recipe: hasProducts ? DESTINATION_STARTERS[id] : { ...DESTINATION_STARTERS[id], nameTemplate: '{title}' },
    },
  });
  const takenNames = deliveries.filter(entry => entry.destination.id !== editing?.id).map(entry => entry.destination.name);
  const problems = editing ? draftProblems(editing.draft, takenNames) : null;
  const save = async () => {
    if (!editing || saving || problems?.name || problems?.template) return;
    const before = deliveries.find(entry => entry.destination.id === editing.id)?.destination;
    const now = Date.now();
    const destination: ProjectDestination = {
      v: 1, ...key, id: before?.id ?? crypto.randomUUID(), name: cleanDestinationName(editing.draft.name),
      recipe: { ...editing.draft.recipe, nameTemplate: editing.draft.recipe.nameTemplate.trim() }, createdAt: before?.createdAt ?? now, updatedAt: now,
    };
    setSaving(true);
    const saved = await projectDeliveryStore().saveDestination(destination, editing.from).catch(() => false);
    if (!mounted.current) return;
    setSaving(false);
    setSaveError(!saved);
    if (saved) { setEditing(null); onPlace({ at: 'one', id: destination.id }); }
  };
  const leaveEditor = () => { setEditing(null); setSaveError(false); };

  const clash = useMemo(() => {
    if (view !== 'one' || !one) return null;
    const settings = destinationExportSettings(one.delivery.destination.recipe, new Date());
    const clashes = destinationNameClashes(universe, project.name, settings, plannedBatchExportOutput);
    return clashes[0] ? { count: clashes.reduce((sum, entry) => sum + entry.photoIds.length, 0), name: clashes[0].name, photoIds: clashes.flatMap(entry => entry.photoIds) } : null;
  }, [one, project.name, universe, view]);

  const unionLines = useMemo(() => {
    const union = new Map<string, Set<string>>();
    let edgeBandAllWhite = true;
    for (const entry of planned) for (const check of entry.preflight.checks) {
      if (check.id === 'padded') continue;
      if (check.id === 'edge-band') {
        const bg = entry.delivery.destination.recipe.background ?? (entry.delivery.destination.recipe.format === 'jpeg' ? '#ffffff' : null);
        if (bg !== '#ffffff') edgeBandAllWhite = false;
      }
      const ids = union.get(check.id) ?? new Set<string>();
      for (const id of check.photoIds) ids.add(id);
      union.set(check.id, ids);
    }
    return [...union].map(([id, ids]) => ({
      key: id, photoIds: [...ids], warn: id === 'draft' || id === 'elsewhere' || id === 'unreadable' || id === 'edge-band',
      text: id === 'small' ? COPY.checks.smallAny(ids.size)
        : id === 'edge-band' ? COPY.checks.edgeBandAny(ids.size, edgeBandAllWhite)
        : COPY.checks.line(id as 'draft', ids.size, DESTINATION_STARTERS.full),
    }));
  }, [planned]);

  const exportLabel = files === 0 ? COPY.run.nothing : view === 'one' && one
    ? COPY.run.export(files, one.delivery.counts.changed > 0 && again !== one.delivery.destination.id) : COPY.run.exportAll(files);
  const footer = view === 'edit' && editing ? <div className="flex items-center justify-end gap-2">
    {saveError ? <p role="alert" className="min-w-0 flex-1 text-[12px] text-primary">{COPY.editor.saveFailed}</p> : null}
    <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={leaveEditor}>{COPY.editor.cancel}</button>
    <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} data-dialog-form-submit="" aria-disabled={saving || Boolean(problems?.name ?? problems?.template) || undefined} onClick={() => void save()}>
      {editing.id === null ? COPY.editor.add : COPY.editor.save}</button>
  </div> : view === 'one' || view === 'all' ? <div className="flex w-full flex-wrap items-center gap-2" data-destinations-run="true">
    <Select className="w-[210px]" label={COPY.run.where} value={to} onChange={value => { setTo(value as BatchExportDestination['kind']); setRunError(null); }} options={[
      { value: 'folder', label: canPickFolder ? EXPORT_COPY.whereOptions.folder : EXPORT_COPY.whereFolderRefused, disabled: !canPickFolder },
      { value: 'zip', label: EXPORT_COPY.whereOptions.zip },
      { value: 'downloads', label: downloadsAllowed ? EXPORT_COPY.whereOptions.downloads : EXPORT_COPY.whereDownloadsRefused(INDIVIDUAL_BATCH_EXPORT_LIMIT), disabled: !downloadsAllowed },
    ]} />
    {to === 'folder' ? <Select className="w-[210px]" label={EXPORT_COPY.conflictLabel} value={conflict}
      onChange={value => setConflict(batchExportConflictPolicy({ conflictPolicy: value }))}
      options={(Object.keys(EXPORT_COPY.conflictPolicies) as BatchExportConflictPolicy[]).map(value => ({ value, label: EXPORT_COPY.conflictPolicies[value] }))} /> : null}
    <p role={runError ? 'alert' : undefined} className={'min-w-0 flex-1 text-[11px] leading-4 ' + (runError ? 'text-primary' : 'text-muted')}>
      {runError ?? refusal ?? (to === 'folder' && conflict === 'replace' ? EXPORT_COPY.conflictReplaceWarning
        : going.length > 1 ? COPY.run.foldersEach : to === 'folder' ? COPY.run.folderSelf : '')}</p>
    <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose}>{EXPORT_COPY.close}</button>
    <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} data-destinations-start="true" aria-disabled={files === 0 || checking || picking || refusal !== null || undefined}
      onClick={() => void start()}>{exportLabel}</button>
  </div> : <div className="flex justify-end"><button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose}>{EXPORT_COPY.close}</button></div>;

  const back = view === 'edit' ? leaveEditor : view === 'report' || (view === 'add' && deliveries.length > 0) ? () => onPlace({ at: 'all' }) : null;
  const title = view === 'report' ? COPY.report.title : view === 'edit' ? editing?.id === null ? COPY.editor.newTitle : `${COPY.edit} ${editing?.draft.name ?? ''}` : COPY.title;
  return <>
    <Dialog open title={title} icon={Send} subtitle={view === 'report' ? project.name : COPY.subtitle(project.name)} surfaceWidthClass={DIALOG_WIDTH_XL}
      titleLeading={back ? <button type="button" className={BUTTON_ICON} aria-label={COPY.back} title={COPY.back} onClick={back}><ArrowLeft aria-hidden="true" className="h-4 w-4" /></button> : undefined}
      onOpenChange={open => { if (!open) onClose(); }} footer={footer}>
      <div className="h-[min(520px,calc(100vh-216px))]">
        {view === 'edit' && editing ? <DestinationEditor draft={editing.draft} onChange={draft => setEditing({ ...editing, draft })} takenNames={takenNames}
          universe={universe} projectName={project.name}
          onDelete={editing.id === null ? undefined : () => setDeleting(deliveries.find(entry => entry.destination.id === editing.id)?.destination ?? null)} />
          : view === 'report' && report ? <DeliveryReportView report={report} documents={project.documents} />
            : view === 'add' ? <div className="h-full overflow-y-auto">
              <h3 className="text-[13px] font-semibold text-primary">{COPY.starters.heading}</h3>
              <p className="mt-0.5 text-[12px] leading-5 text-secondary">{COPY.starters.intro}</p>
              <ul className="mt-3 grid grid-cols-3 gap-2.5">
                {STARTER_IDS.map(id => <li key={id}><button type="button" data-destination-starter={id} onClick={() => begin(id)}
                  className="btn btn-secondary focus-ring mo-press flex h-full w-full flex-col items-start gap-1 rounded-panel bg-control-fill p-3 text-left hover:bg-control-fill-hover">
                  <StarterShape id={id} />
                  <span className="mt-1 text-[13px] font-medium text-primary">{COPY.starters.names[id]}</span>
                  <span className="text-[12px] leading-4 text-secondary">{COPY.starters.help[id]}</span>
                  <span className="mt-auto pt-1 text-[11px] leading-4 text-muted">{recipeSummary(DESTINATION_STARTERS[id])}</span>
                </button></li>)}
              </ul>
            </div> : <div className="grid h-full min-h-0 grid-cols-[196px_minmax(0,1fr)] gap-5">
              <nav aria-label={COPY.title} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto border-r border-hairline pr-3">
                <NavRow label={COPY.nav.all} count={planned.reduce((sum, entry) => sum + entry.photos.length, 0)} current={view === 'all'} onClick={() => onPlace({ at: 'all' })} />
                {planned.map(({ delivery, photos }) => <NavRow key={delivery.destination.id} label={delivery.destination.name} count={photos.length}
                  current={one?.delivery === delivery} onClick={() => onPlace({ at: 'one', id: delivery.destination.id })} />)}
                <button type="button" className={BUTTON_GHOST + ' mt-1 !justify-start'} disabled={deliveries.length >= MAX_PROJECT_DESTINATIONS}
                  title={deliveries.length >= MAX_PROJECT_DESTINATIONS ? COPY.nav.limit(MAX_PROJECT_DESTINATIONS) : undefined}
                  onClick={() => onPlace({ at: 'add' })}><Plus aria-hidden="true" className="h-3.5 w-3.5" />{COPY.nav.add}</button>
              </nav>
              {view === 'one' && one ? <DestinationPane key={one.delivery.destination.id} delivery={one.delivery} checks={one.preflight.checks} clash={clash} checking={checking}
                skipSmall={skipSmall.has(one.delivery.destination.id)}
                onSkipSmall={skip => setSkipSmall(current => { const next = new Set(current); if (skip) next.add(one.delivery.destination.id); else next.delete(one.delivery.destination.id); return next; })}
                again={again === one.delivery.destination.id} onAgain={on => setAgain(on ? one.delivery.destination.id : null)}
                selectedIds={selectedIds} onChoose={(ids, choice) => { projectDeliveryStore().choose(key, one.delivery.destination.id, ids, choice).catch(() => setRunError(COPY.choiceFailed)); }}
                onShow={onShowPhotos} onEdit={() => setEditing({ id: one.delivery.destination.id, from: one.delivery.destination, draft: { name: one.delivery.destination.name, recipe: one.delivery.destination.recipe } })} />
                : <div className="min-h-0 overflow-y-auto pr-1" data-destinations-overview="true">
                  <table className="w-full text-left text-[12px]">
                    <thead><tr className="text-[11px] text-muted">
                      <th scope="col" className="pb-1.5 font-medium">{COPY.table.destination}</th>
                      {[COPY.table.waiting, COPY.table.current, COPY.table.leftOut].map(label => <th key={label} scope="col" className="w-[92px] pb-1.5 text-right font-medium">{label}</th>)}
                      <th scope="col" className="w-[112px] pb-1.5 text-right font-medium">{COPY.table.last}</th>
                    </tr></thead>
                    <tbody>{planned.map(({ delivery }) => <OverviewRow key={delivery.destination.id} delivery={delivery} onOpen={() => onPlace({ at: 'one', id: delivery.destination.id })} />)}</tbody>
                  </table>
                  {files > 0 || unionLines.length > 0 ? <section className="mt-4 rounded-panel bg-control-fill px-3 py-2" data-delivery-checks="true">
                    <h4 className="text-[12px] font-medium text-primary">{checking ? COPY.checks.reading : unionLines.length > 0 ? COPY.checks.heading : COPY.checks.clear}</h4>
                    {unionLines.length > 0 ? <CheckLines lines={unionLines} onShow={onShowPhotos} /> : null}
                  </section> : null}
                </div>}
            </div>}
      </div>
      {replaceFiles.question}
    </Dialog>
    <ConfirmDialog open={deleting !== null} title={deleting ? COPY.editor.deleteTitle(deleting.name) : ''} body={COPY.editor.deleteBody}
      confirmLabel={COPY.editor.deleteConfirm} onOpenChange={open => { if (!open) setDeleting(null); }}
      onConfirm={async () => {
        if (!deleting) return;
        await projectDeliveryStore().removeDestination(key, deleting.id);
        leaveEditor();
        onPlace({ at: 'all' });
      }} />
  </>;
}

function NavRow({ label, count, current, onClick }: { label: string; count: number; current: boolean; onClick: () => void }) {
  return <button type="button" aria-current={current ? 'true' : undefined} onClick={onClick}
    className={BUTTON_GHOST + ' !justify-start text-left ' + (current ? 'bg-control-fill-hover !text-primary' : '')}>
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {count > 0 ? <span className="tabular-nums text-[11px] text-muted">{count.toLocaleString('en-US')}</span> : <Check aria-hidden="true" className="h-3 w-3 text-muted" />}
  </button>;
}

function OverviewRow({ delivery, onOpen }: { delivery: DestinationDelivery; onOpen: () => void }) {
  const { destination, counts, lastAt } = delivery;
  const waiting = counts.changed + counts.never;
  const number = 'py-2 text-right align-top tabular-nums';
  return <tr className="border-t border-hairline">
    <th scope="row" className="py-2 pr-3 font-normal">
      <button type="button" className="focus-ring max-w-full truncate rounded text-left text-[13px] font-medium text-primary hover:underline" onClick={onOpen}>{destination.name}</button>
      <p className="truncate text-[11px] leading-4 text-muted">{recipeSummary(destination.recipe)}</p>
    </th>
    <td className={number}><span className={waiting > 0 ? 'font-semibold text-primary' : 'text-muted'}>{waiting.toLocaleString('en-US')}</span>
      {counts.changed > 0 ? <p className="text-[11px] leading-4 text-muted">{COPY.split(counts.changed, counts.never)}</p> : null}</td>
    <td className={number + ' text-secondary'}>{counts.current.toLocaleString('en-US')}
      {delivery.overCap > 0 && destination.recipe.maxFileKb !== null && destination.recipe.format !== 'png'
        ? <p className="text-[11px] leading-4 text-primary">{COPY.strip.overCap(delivery.overCap, destination.recipe.maxFileKb)}</p> : null}</td>
    <td className={number + ' text-secondary'}>{counts['left-out'].toLocaleString('en-US')}</td>
    <td className={number + ' text-secondary'}>{lastAt === null ? COPY.table.neverLast : formatRecentRelativeTime(lastAt, Date.now())}</td>
  </tr>;
}

/** The recipe's shape at a glance: the canvas, with the photo's place in it. */
function StarterShape({ id }: { id: DestinationStarterId }) {
  const { shape, width, height } = DESTINATION_STARTERS[id];
  const ratio = shape === 'canvas' ? width / height : 1.5;
  return <span aria-hidden="true" className="grid h-9 w-9 place-items-center">
    <span className={'grid place-items-center rounded-[3px] ' + (shape === 'canvas' ? 'border border-strong' : '')} style={{ height: ratio > 1 ? 36 / ratio : 36, width: ratio > 1 ? 36 : 36 * ratio }}>
      <span className={'block w-full bg-control-track ' + (shape === 'canvas' ? 'aspect-[3/2]' : 'h-full rounded-[3px]')} /></span>
  </span>;
}
