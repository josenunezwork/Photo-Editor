import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, X } from 'lucide-react';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import {
  diffProjectDeliveryState,
  readProjectDeliveryHeads,
  subscribeProjectDeliveryLedger,
} from '@/lib/library/projectDeliveryLedger';
import {
  projectExportReceiptStatus,
  readProjectExportActivity,
  subscribeProjectExportActivity,
  type ProjectExportReceipt,
  type ProjectExportReceiptStatus,
} from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { Tooltip } from '@/ui/primitives';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { GHOST, PRIMARY, TINTED } from '@/ui/projects/projectButtonStyles';
import { refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { projectDeliveryDiffDocuments } from '@/ui/projects/projectDeliverableDocuments';
import { ProjectWaitingReviewMenu } from '@/ui/projects/ProjectWaitingNotice';
import type { ProjectWaitingDestination } from '@/ui/projects/projectWaitingModel';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueBandFillsPrimary, catalogueBandShown, type CatalogueDetail, type CatalogueStage, type CatalogueTone } from './catalogueStage';

const subscribeDelivery = (listener: () => void) => {
  const offActivity = subscribeProjectExportActivity(listener);
  const offLedger = subscribeProjectDeliveryLedger(listener);
  return () => { offActivity(); offLedger(); };
};

export interface CatalogueDelivery {
  readonly receipt: ProjectExportReceipt;
  readonly status: ProjectExportReceiptStatus;
  /** Photos changed or added since their last delivery; null while the ledger is unread. */
  readonly changed: readonly LibraryDocumentRef[] | null;
}

/**
 * The newest export receipt for this project on this device and what changed since, read the way the old
 * delivery receipt bar read it: held and need-a-check photos are not delivered by the next export, and culled
 * rejects never exported were left out on purpose, so they never count as changed.
 */
export function useCatalogueDelivery(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  documents: readonly LibraryDocumentRef[],
  lookStates?: ReadonlyMap<string, ProjectPhotoLookState>,
): CatalogueDelivery | null {
  const receipts = useSyncExternalStore(subscribeDelivery, readProjectExportActivity, readProjectExportActivity);
  const heads = useSyncExternalStore(subscribeDelivery,
    () => readProjectDeliveryHeads(project.id, project.createdAt), () => readProjectDeliveryHeads(project.id, project.createdAt));
  const receipt = receipts.find(entry => entry.projectId === project.id && entry.projectCreatedAt === project.createdAt);
  const changed = useMemo(() => heads ? diffProjectDeliveryState(projectDeliveryDiffDocuments(documents, lookStates, heads), heads).changedOrNew : null,
    [documents, heads, lookStates]);
  return useMemo(() => receipt ? { receipt, status: projectExportReceiptStatus(receipt), changed } : null, [changed, receipt]);
}

/** One small status dot per Details row; the waiting row carries its own dot. */
const DETAIL_DOT: Partial<Record<CatalogueDetail, string>> = { import: 'bg-muted', 'export-run': 'bg-success', delivery: 'bg-muted' };

const TONE: Record<CatalogueTone, string> = { quiet: 'bg-muted', active: 'bg-accent', attention: 'bg-warn' };

/**
 * Stages that only wait for the person (results ready, a suggested look) keep a grey dot: colour on the band means
 * work is running or something needs attention (docs/adr/0238-draft-adr-energy-outside-ask-look-runs-keep-samples-being.md). Import and export stay accent.
 */
const RESTING_STAGES: ReadonlySet<CatalogueStage['stage']> = new Set(['ready', 'no-look', 'new-photos', 'sorting', 'settled', 'delivered', 'changed-since-export']);

function restTone(model: CatalogueStage): string {
  return model.tone === 'active' && RESTING_STAGES.has(model.stage) ? TONE.quiet : TONE[model.tone];
}

export interface CatalogueBandHandlers {
  readonly onOpenWaiting: (destination: ProjectWaitingDestination, opener: HTMLButtonElement) => void;
  readonly onStopImport: () => void;
  readonly onStopExport: () => void;
  readonly onExport: () => void;
  readonly onExportChanged: () => void;
  readonly onDismissNewPhotos: () => void;
  /** Keep All Ready for one finished run, from the band. Absent where the page cannot keep. */
  readonly onKeepReady?: (jobId: string, opener: HTMLButtonElement) => void;
  readonly onStopKeep?: () => void;
  /** Brings back the suggested look after Not Now. */
  readonly onShowProposal?: () => void;
  /** Exports with the remembered settings, no dialog; offered only with `quickExport`. */
  readonly onQuickExport?: () => void;
}

/** The band's one-click export: how many photos one click exports and the remembered settings it uses. */
export interface CatalogueQuickExport {
  readonly count: number;
  readonly summary: string;
}

/**
 * The one band between a project's toolbar and its photos: a dot, one line saying where the catalogue stands,
 * and its one next step on the right. Everything the old stacked strips carried stays one click away in Details.
 */
export function CatalogueBand({ model, details, primaryDisabledReason = null, quickExport = null, handlers }: {
  readonly model: CatalogueStage;
  /** The content for each Details section the model names; a section without content is left out. */
  readonly details: Partial<Record<CatalogueDetail, ReactNode>>;
  /** Why the export actions are held (busy, editor not ready), or null when they are live; shown as tooltip and in the name. */
  readonly primaryDisabledReason?: string | null;
  /**
   * Set once the remembered export settings are read: Export and Export Changed then export in one click, and
   * Change… beside them opens the dialog the band's export opened before. A failed export keeps the dialog.
   */
  readonly quickExport?: CatalogueQuickExport | null;
  readonly handlers: CatalogueBandHandlers;
}) {
  if (!catalogueBandShown(model)) return null;
  const { primary } = model;
  const sections = model.details.filter(key => details[key] != null);
  const waitingDestination = primary?.kind === 'waiting' ? primary.waiting.destination
    : primary?.kind === 'keep-ready' ? primary.review.destination : null;
  const isNewPhotos = waitingDestination?.kind === 'new-photos';
  const exportKind = primary?.kind === 'export' || primary?.kind === 'export-changed';
  const disabled = primary?.kind === 'stop-import' || primary?.kind === 'stop-export' || primary?.kind === 'stop-keep'
    ? primary.disabled : (exportKind || primary?.kind === 'keep-ready') && primaryDisabledReason !== null;
  const primaryDisabled = primaryDisabledReason !== null;
  const stopKind = primary?.kind === 'stop-import' || primary?.kind === 'stop-export' || primary?.kind === 'stop-keep';
  // The page holds export and keep while it is busy; say why, in the tooltip and the name.
  const heldReason = !stopKind && disabled ? primaryDisabledReason : null;
  const baseName = primary?.kind === 'export-changed' ? primary.ariaLabel : undefined;
  const mainName = heldReason === null ? baseName : refusedProjectControlName(baseName ?? (primary?.label ?? ''), heldReason);
  const review = primary?.kind === 'keep-ready' ? primary.review : null;
  const checks = model.secondaryChecks;
  const line = model.secondary ? `${model.headline} · ${model.secondary}` : model.headline;
  const quick = exportKind && quickExport && quickExport.count > 0 && model.stage !== 'export-problem' && handlers.onQuickExport
    ? quickExport : null;
  // The filled style follows the one rule the header shares, so the page never shows two filled primaries.
  const fill = catalogueBandFillsPrimary(model) ? PRIMARY : TINTED;
  const quickAgain = model.stage === 'delivered';
  const quickLabel = !quick ? null : primary?.kind === 'export-changed' ? COPY.exportChangedNow(quick.count)
    : quickAgain ? COPY.exportAgainNow : COPY.exportNow(quick.count);

  const button = primary && quick && quickLabel ? <Tooltip content={primaryDisabledReason ?? quickLabel} side="top"><button type="button" className={fill}
    aria-label={refusedProjectControlName(COPY.exportNowLabel(quickLabel, quick.summary), primaryDisabledReason)}
    data-catalogue-band-primary={primary.kind}
    data-catalogue-band-quick-export="true"
    disabled={primaryDisabled}
    onClick={() => handlers.onQuickExport?.()}>{quickLabel}</button></Tooltip>
    : primary ? <Tooltip content={heldReason ?? primary.label} side="top"><button type="button" className={fill}
    aria-label={mainName}
    data-catalogue-band-primary={primary.kind}
    data-project-method-review-open={primary.kind === 'waiting' && waitingDestination?.kind === 'review' ? 'true' : undefined}
    data-project-export-changed={primary.kind === 'export-changed' ? 'true' : undefined}
    data-ingest-stop={primary.kind === 'stop-import' ? 'true' : undefined}
    disabled={disabled}
    title={primary.kind === 'stop-import' ? primary.title : undefined}
    onClick={primary.kind === 'waiting' && primary.waiting.reviewBatches ? undefined : event => {
      switch (primary.kind) {
        case 'waiting': handlers.onOpenWaiting(primary.waiting.destination, event.currentTarget); return;
        case 'stop-import': handlers.onStopImport(); return;
        case 'stop-export': handlers.onStopExport(); return;
        case 'export': handlers.onExport(); return;
        case 'export-changed': handlers.onExportChanged(); return;
        case 'keep-ready': handlers.onKeepReady?.(primary.jobId, event.currentTarget); return;
        case 'stop-keep': handlers.onStopKeep?.(); return;
        case 'show-proposal': handlers.onShowProposal?.(); return;
      }
    }}>{primary.label}</button></Tooltip> : null;

  return (
    <section aria-label={`${COPY.region}: ${line}`} tabIndex={-1}
      className="focus-ring mt-1 flex min-h-9 w-full min-w-0 items-center gap-2 rounded-panel bg-panel pl-3 pr-1 text-[13px] text-primary"
      data-catalogue-band={model.stage}
      data-project-method-band="true"
      data-project-waiting={waitingDestination ? '' : undefined}
      data-project-new-photos={isNewPhotos ? '' : undefined}>
      {model.work ? <span className="inline-flex shrink-0" data-catalogue-band-dot="work">
        <EnergyMark view={energyView(model.stage === 'keeping' ? 'keeping' : 'working', model.work.progress)} ask={false} />
      </span> : <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${restTone(model)}`} data-catalogue-band-dot />}
      <p aria-atomic="true" aria-live="polite" className={`min-w-0 truncate${checks ? '' : ' flex-1'}`} title={line}
        data-ingest-progress={model.stage === 'importing' ? 'true' : undefined}>
        <span>{model.headline}</span>
        {model.secondary && !checks ? <span className="text-secondary"> · {model.secondary}</span> : null}
      </p>
      {/* Photos needing a check are one click from the line that names them; the strip opens under the band. */}
      {checks ? <>
        <span aria-hidden="true" className="-mx-1 text-secondary">·</span>
        <button type="button" aria-label={COPY.openChecks(checks.label)} className={`${GHOST} px-1.5 underline underline-offset-4`}
          data-catalogue-band-checks="true"
          onClick={event => handlers.onOpenWaiting(checks.destination, event.currentTarget)}>{checks.label}</button>
        <span className="flex-1" />
      </> : null}
      <span className="flex shrink-0 items-center gap-1">
        {sections.length > 0 ? <Popover.Root>
          <Popover.Trigger asChild>
            <button aria-label={COPY.detailsLabel} className={`${GHOST} gap-1`} data-catalogue-band-details="true" type="button">
              {COPY.details}
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="end" sideOffset={4} collisionPadding={12}
              aria-label={COPY.detailsLabel}
              className="z-50 max-h-[min(480px,var(--radix-popover-content-available-height))] w-[min(460px,calc(100vw-24px))] overflow-auto rounded border border-border bg-panel-raised py-1 text-[12px] text-primary shadow-xl"
              data-catalogue-band-details-panel="true">
              {sections.map(key => <div key={key} className="flex items-start gap-2 px-3 py-2" data-catalogue-band-detail={key}>
                {DETAIL_DOT[key] ? <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${DETAIL_DOT[key]}`} /> : null}
                <div className="min-w-0 flex-1" data-detail-body>{details[key]}</div>
              </div>)}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root> : null}
        {isNewPhotos && waitingDestination.kind === 'new-photos' ? <button type="button"
          aria-label={waitingDestination.arrivals ? PROJECT_CARD_COPY.dismissNewPhotos : PROJECT_CARD_COPY.dismissPhotosToTry}
          className="focus-ring grid size-7 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:size-11"
          onClick={handlers.onDismissNewPhotos}><X aria-hidden="true" className="size-3.5" /></button> : null}
        {quick ? <>
          <span className="hidden min-w-0 truncate pl-1 text-[12px] text-secondary min-[1100px]:inline" data-catalogue-band-export-summary="true"
            title={quick.summary}>{quick.summary}</span>
          <Tooltip content={primaryDisabledReason ?? COPY.exportChangeLabel} side="top">
            <button type="button" aria-label={refusedProjectControlName(COPY.exportChangeLabel, primaryDisabledReason)} className={GHOST}
              data-catalogue-band-export-change="true" disabled={primaryDisabled}
              onClick={primary?.kind === 'export-changed' ? handlers.onExportChanged : handlers.onExport}>{COPY.exportChange}</button>
          </Tooltip>
        </> : null}
        {review ? <button type="button" className={GHOST} data-catalogue-band-review="true" data-project-method-review-open="true"
          onClick={event => handlers.onOpenWaiting(review.destination, event.currentTarget)}>{PROJECT_CARD_COPY.reviewWaiting}</button> : null}
        {button && primary?.kind === 'waiting' && primary.waiting.reviewBatches
          ? <ProjectWaitingReviewMenu batches={primary.waiting.reviewBatches} onOpen={handlers.onOpenWaiting}>{button}</ProjectWaitingReviewMenu>
          : button}
      </span>
    </section>
  );
}
