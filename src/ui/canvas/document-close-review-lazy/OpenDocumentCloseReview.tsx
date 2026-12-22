import { useId, useRef } from 'react';

import {
  Check,
  CheckCircle2,
  Circle,
  FileImage,
  Layers,
  Minus,
  Search,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react';

import { formatBytes } from '@/lib/document/documentTabs';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import type { OpenDocumentCloseVisit } from '@/ui/canvas/hooks/useOpenDocumentCloseLauncher';
import { Checkbox } from '@/ui/primitives/Checkbox';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_PRIMARY_LIFT_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBTITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogChecklist,
  DialogDetails,
  DialogEmptyState,
  DialogIconTile,
  DialogStatRow,
  type DialogFact,
  type DialogTone,
} from '@/ui/primitives/dialogParts';
import { IconButton } from '@/ui/primitives/IconButton';
import { SearchInput } from '@/ui/primitives/SearchInput';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';

import { DOCUMENT_CLOSE_REVIEW_COPY as COPY } from './documentCloseReviewCopy';
import {
  closeReviewResults,
  MAX_CLOSE_REVIEW_ATTEMPTS,
  type CloseDocumentTab,
  type CloseReviewRecord,
  type CloseTabFact,
} from './documentCloseReviewModel';
import { useOpenDocumentCloseReview } from './useOpenDocumentCloseReview';

export interface OpenDocumentCloseReviewProps {
  readonly visit: OpenDocumentCloseVisit;
  readonly currentMethod: () => CloseDocumentTab;
  readonly editIsActive: () => boolean;
  readonly nativeCloseDialogOpen: () => boolean;
  readonly adopt: (visit: OpenDocumentCloseVisit) => boolean;
  readonly dismiss: (visit: OpenDocumentCloseVisit) => void;
}

/** Filled destructive primary matching dialogParts contrast in both light and dark themes. */
const DANGER_PRIMARY_BUTTON_CLASS =
  `btn btn-solid btn-danger focus-ring-danger mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-transparent bg-danger-action px-3 text-[12px] font-medium text-white ${DIALOG_PRIMARY_LIFT_CLASS} transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro hover:bg-danger-action-hover`;

function TabThumbnail({ preview }: { preview?: string }) {
  return (
    <span
      aria-hidden="true"
      className="grid h-8 w-10 shrink-0 place-items-center overflow-hidden rounded bg-inset shadow-[inset_0_0_0_1px_var(--hairline)]"
    >
      {preview ? (
        <img alt="" className="h-full w-full object-contain" src={preview} />
      ) : (
        <FileImage className="h-3.5 w-3.5 text-muted" strokeWidth={2} />
      )}
    </span>
  );
}

function TabRowContent({ fact }: { fact: CloseTabFact }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      <TabThumbnail preview={fact.preview} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words text-[13px] font-medium leading-4 text-primary">
            {fact.name}
          </span>
          {fact.current ? (
            <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-accent-surface-strong px-2.5 text-[12px] font-medium text-primary">
              {COPY.currentShort}
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-4 text-secondary">
          {fact.dirty ? <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" /> : null}
          <span>{fact.dirty ? COPY.dirtyShort : COPY.savedShort}</span>
          <span aria-hidden="true" className="text-muted">·</span>
          <span className="tabular-nums text-secondary">{formatBytes(fact.memoryBytes)}</span>
        </span>
      </span>
    </span>
  );
}

function recordStatusMeta(result: CloseReviewRecord['result']): {
  label: string;
  Icon: LucideIcon;
  toneClass: string;
} {
  if (result === 'completed') return { label: COPY.outcome({ disposition: 'completed', code: 'none' }), Icon: Check, toneClass: 'text-success' };
  if (result === 'completed-with-cleanup') return { label: COPY.outcome({ disposition: 'completed-with-cleanup', code: 'cleanup' }), Icon: TriangleAlert, toneClass: 'text-warn' };
  if (result === 'cancelled') return { label: COPY.outcome({ disposition: 'cancelled', code: 'none' }), Icon: Minus, toneClass: 'text-secondary' };
  if (result === 'refused') return { label: COPY.outcome({ disposition: 'refused', code: 'changed' }), Icon: TriangleAlert, toneClass: 'text-warn' };
  if (result === 'unconfirmed') return { label: COPY.outcome({ disposition: 'unconfirmed', code: 'failure' }), Icon: TriangleAlert, toneClass: 'text-danger' };
  if (result === 'skipped') return { label: COPY.skipped, Icon: Minus, toneClass: 'text-muted' };
  if (result === 'pending') return { label: COPY.pending, Icon: Circle, toneClass: 'text-accent' };
  return { label: COPY.ready, Icon: Circle, toneClass: 'text-muted' };
}

function RecordRow({
  record,
  inspected,
  inReview,
  disabled,
  onInspect,
}: {
  record: CloseReviewRecord;
  inspected: boolean;
  inReview: boolean;
  disabled: boolean;
  onInspect: () => void;
}) {
  const status = recordStatusMeta(record.result);
  const StatusIcon = status.Icon;
  return (
    <li
      className={
        'transition-colors duration-150 ease-pro ' +
        (inReview && inspected ? 'bg-accent-surface shadow-[inset_2px_0_0_var(--accent)]' : '')
      }
    >
      <button
        aria-label={COPY.inspect(record.ordinal, record.name)}
        aria-pressed={inspected}
        className="focus-ring flex min-h-11 w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent disabled:[&_span]:text-[var(--button-disabled-text)]"
        data-close-review-inspected={inReview && inspected ? 'true' : undefined}
        disabled={disabled}
        onClick={onInspect}
        type="button"
      >
        <TabRowContent fact={record} />
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-secondary">
          <StatusIcon aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${status.toneClass}`} strokeWidth={2} />
          <span>{status.label}</span>
        </span>
      </button>
      {record.outcomes.some((outcome) => outcome.reason) ? (
        <div className="space-y-1 px-3 pb-2.5 pl-[62px]">
          {record.outcomes.map((outcome, index) => (
            outcome.reason ? (
              <p className="break-words text-[11px] leading-4 text-secondary" key={index}>
                {COPY.attempt(index + 1, { disposition: outcome.disposition, code: 'none' })} — {outcome.reason}
              </p>
            ) : null
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** A nonmodal review keeps native dirty-close decisions above its inert results. */
export function OpenDocumentCloseReview({
  visit,
  currentMethod,
  editIsActive,
  nativeCloseDialogOpen,
  adopt,
  dismiss,
}: OpenDocumentCloseReviewProps) {
  const container = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const workflow = useOpenDocumentCloseReview({
    visit,
    currentMethod,
    editIsActive,
    nativeCloseDialogOpen,
    adopt,
    container,
  });
  const { state } = workflow;
  const visible = closeReviewResults(state.inventory, state.query, state.unsavedOnly);
  const chosen = state.inventory.filter((fact) => state.chosen.includes(fact.id));
  const hiddenChosen = chosen.filter((fact) => !visible.some((result) => result.id === fact.id));
  const unsavedCount = state.inventory.filter((fact) => fact.dirty).length;
  const inspected = state.records.find((record) => record.id === state.inspectedId);
  const canClose =
    state.phase === 'review' &&
    inspected?.result === 'ready' &&
    !state.pending &&
    !state.composing &&
    state.attempts < MAX_CLOSE_REVIEW_ATTEMPTS;
  const choosing = state.phase === 'choose';
  const reviewing = state.phase === 'review';
  const settled = state.phase === 'receipt' || state.phase === 'retired';

  const readyCount = state.records.filter((record) => record.result === 'ready').length;
  const closedCount = state.records.filter(
    (record) => record.result === 'completed' || record.result === 'completed-with-cleanup',
  ).length;
  const needsCheckCount = state.records.filter(
    (record) =>
      record.result === 'unconfirmed' ||
      record.result === 'refused' ||
      record.result === 'completed-with-cleanup',
  ).length;
  const keptCount = state.records.filter(
    (record) => record.result === 'cancelled' || record.result === 'skipped' || record.result === 'ready',
  ).length;

  const headerTone: DialogTone = choosing
    ? 'tool'
    : reviewing
      ? 'danger'
      : state.phase === 'retired' || state.uncertain || needsCheckCount > 0
        ? 'warn'
        : 'success';
  const HeaderIcon: LucideIcon = choosing
    ? Layers
    : reviewing
      ? TriangleAlert
      : state.phase === 'retired' || state.uncertain || needsCheckCount > 0
        ? TriangleAlert
        : CheckCircle2;

  const subtitle = choosing
    ? COPY.subtitleChoose(state.inventory.length, unsavedCount)
    : reviewing
      ? COPY.subtitleReview(readyCount, state.records.length)
      : state.phase === 'retired'
        ? COPY.subtitleRetired
        : COPY.subtitleReceipt(closedCount, keptCount);

  const consequenceFacts: readonly DialogFact[] = [
    { label: COPY.consequenceShort, tone: 'warn' },
    { label: COPY.consequenceNoUndo, tone: 'danger' },
  ];

  const detailsFacts: readonly DialogFact[] = [
    ...consequenceFacts,
    { label: COPY.saveGuidance, tone: 'muted' },
  ];

  const receiptStats = [
    { label: COPY.statClosed, value: closedCount.toString() },
    { label: COPY.statKept, value: keptCount.toString() },
    ...(needsCheckCount > 0 ? [{ label: COPY.statNeedsCheck, value: needsCheckCount.toString() }] : []),
  ];

  // Idle instruction/consequence copy is already shown by the layout; keep it sr-only so the footer stays crisp.
  const showVisibleNotice =
    Boolean(state.notice) &&
    !(choosing && state.notice === COPY.explanation) &&
    !(reviewing && state.notice === COPY.consequence);

  const isWarnNotice = state.phase === 'retired' || state.uncertain;
  const headerCloseDisabled = settled ? state.pending || state.composing : state.composing;
  const headerCloseMeta = dialogCloseMeta(COPY.title);
  const handleHeaderClose = () => {
    if (settled || (choosing && state.records.length === 0 && !state.pending)) {
      dismiss(visit);
    } else {
      workflow.finish();
    }
  };

  return (
    <section
      aria-describedby={titleId + '-consequence'}
      aria-labelledby={titleId}
      aria-modal="false"
      className="fixed left-4 right-4 top-14 z-40 flex max-h-[calc(100vh-88px)] min-h-0 flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] sm:left-auto sm:right-4 sm:w-[min(460px,calc(100vw-32px))]"
      data-document-close-review={visit.token}
      onKeyDown={(event) => {
        if (state.composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          return;
        }
        if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          workflow.finish();
        }
      }}
      ref={container}
      role="dialog"
      tabIndex={-1}
    >
      <header className={DIALOG_HEADER_RICH_CLASS}>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <DialogIconTile icon={HeaderIcon} tone={headerTone} />
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className={DIALOG_RICH_TITLE_CLASS} id={titleId}>{COPY.title}</h2>
            <p className={DIALOG_SUBTITLE_CLASS}>{subtitle}</p>
          </div>
        </div>
        <span className="sr-only" id={titleId + '-consequence'}>{COPY.consequence}</span>
        <IconButton
          disabled={headerCloseDisabled}
          label={headerCloseMeta.ariaLabel}
          onClick={handleHeaderClose}
          size="sm"
        >
          <X aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
        </IconButton>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4 pt-1">
        {choosing ? (
          <>
            <div className="flex items-center gap-2">
              <SearchInput
                className="min-w-0 flex-1"
                clearLabel={COPY.clear}
                inputRef={input}
                label={COPY.search}
                onChange={(query) => workflow.filters(query, state.unsavedOnly)}
                onClear={() => {
                  if (workflow.clearSearch()) input.current?.focus({ preventScroll: true });
                }}
                onCompositionEnd={() => workflow.composition(false)}
                onCompositionStart={() => workflow.composition(true)}
                placeholder={COPY.placeholder}
                value={state.query}
              />
              <ToggleGroup
                coarse="floor"
                items={[
                  { label: COPY.filterAll, value: 'all', disabled: state.composing },
                  { ariaLabel: COPY.unsaved, label: COPY.filterUnsaved, value: 'unsaved', disabled: state.composing },
                ]}
                label={COPY.filterLabel}
                onValueChange={(next) => workflow.filters(state.query, next === 'unsaved')}
                value={state.unsavedOnly ? 'unsaved' : 'all'}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.available}</h3>
                {chosen.length > 0 ? (
                  <span className="text-[11px] font-medium tabular-nums text-secondary">
                    {COPY.chosenCount(chosen.length)}
                  </span>
                ) : null}
              </div>

              {visible.length > 0 ? (
                <ul className="divide-y divide-hairline overflow-hidden rounded-floating bg-control-fill">
                  {visible.map((fact) => {
                    const selected = state.chosen.includes(fact.id);
                    return (
                      <li key={fact.id}>
                        <Checkbox
                          aria-label={COPY.choose(fact.ordinal, fact.name)}
                          checked={selected}
                          className="w-full"
                          disabled={state.composing}
                          label={<TabRowContent fact={fact} />}
                          onChange={() => workflow.choose(fact.id)}
                          rowClassName={
                            'flex min-h-11 w-full items-center gap-3 px-3 py-2.5 transition-colors duration-150 ease-pro [&>span]:flex-1 ' +
                            (selected ? 'bg-accent-surface' : 'hover:bg-control-fill-hover')
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="rounded-floating bg-control-fill">
                  <DialogEmptyState
                    action={
                      state.query || state.unsavedOnly ? (
                        <button
                          className={DIALOG_CANCEL_BUTTON_CLASS}
                          disabled={state.composing}
                          onClick={() => workflow.filters('', false)}
                          type="button"
                        >
                          {COPY.clearFilters}
                        </button>
                      ) : undefined
                    }
                    icon={Search}
                    message={COPY.noMatches}
                  />
                </div>
              )}
            </div>

            {hiddenChosen.length > 0 ? (
              <div className="space-y-2 rounded-floating bg-control-fill px-3 py-2.5">
                <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.hiddenChosen(hiddenChosen.length)}</h3>
                <ul className="flex flex-wrap gap-1.5">
                  {hiddenChosen.map((fact) => (
                    <li
                      className="inline-flex h-6 max-w-full items-center gap-1 rounded-full bg-elevated pl-2.5 pr-0.5 text-[12px] text-primary"
                      key={fact.id}
                    >
                      <span className="truncate">{fact.name}</span>
                      <button
                        aria-label={COPY.remove(fact.ordinal, fact.name)}
                        className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded-full text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent disabled:hover:text-[var(--button-disabled-text)]"
                        disabled={state.composing}
                        onClick={() => workflow.choose(fact.id)}
                        type="button"
                      >
                        <X aria-hidden="true" className="h-3 w-3" strokeWidth={2} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}

        {settled && state.records.length > 0 ? (
          <DialogStatRow label={COPY.resultsHeading} stats={receiptStats} />
        ) : null}

        {state.records.length > 0 ? (
          <div className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{reviewing ? COPY.reviewed : COPY.resultsHeading}</h3>
            <ul aria-busy={state.pending} className="divide-y divide-hairline overflow-hidden rounded-floating bg-control-fill">
              {state.records.map((record) => (
                <RecordRow
                  disabled={state.pending || state.composing}
                  inReview={reviewing}
                  inspected={record.id === state.inspectedId}
                  key={record.id}
                  onInspect={() => workflow.inspect(record.id)}
                  record={record}
                />
              ))}
            </ul>
          </div>
        ) : null}

        {reviewing ? <DialogChecklist facts={consequenceFacts} label={COPY.title} /> : null}

        {!choosing && state.records.length === 0 && chosen.length > 0 ? (
          <div className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.chosen}</h3>
            <ul aria-label={COPY.chosen} className="divide-y divide-hairline overflow-hidden rounded-floating bg-control-fill">
              {chosen.map((fact) => (
                <li className="px-3 py-2.5" key={fact.id}>
                  <TabRowContent fact={fact} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <DialogDetails summary={COPY.howClosingWorks}>
          <DialogChecklist
            facts={reviewing ? [{ label: COPY.saveGuidance, tone: 'muted' }] : detailsFacts}
            label={COPY.howClosingWorks}
          />
        </DialogDetails>
      </div>

      <footer className="shrink-0 border-t border-hairline bg-dialog-footer px-4 py-3">
        <p
          aria-atomic="true"
          aria-live={state.composing ? 'off' : 'polite'}
          className={
            showVisibleNotice
              ? isWarnNotice
                ? 'mb-2.5 rounded bg-warn-surface px-2.5 py-1.5 text-[12px] leading-4 text-primary'
                : 'mb-2.5 text-[12px] leading-4 text-secondary'
              : 'sr-only'
          }
          role="status"
        >
          {state.notice}
        </p>

        {inspected && reviewing ? (
          <p className="mb-2.5 truncate text-[12px] leading-4 text-secondary">
            {COPY.inspected}: <span className="font-medium text-primary">{inspected.name}</span>
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {!settled ? (
            <button
              className={reviewing ? `${DIALOG_CANCEL_BUTTON_CLASS} mr-auto` : DIALOG_CANCEL_BUTTON_CLASS}
              disabled={state.composing}
              onClick={workflow.finish}
              type="button"
            >
              {state.pending ? COPY.stop : COPY.done}
            </button>
          ) : null}

          {choosing ? (
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              data-close-review-primary="true"
              disabled={!chosen.length || state.composing}
              onClick={workflow.review}
              type="button"
            >
              {COPY.reviewCount(chosen.length)}
            </button>
          ) : null}

          {reviewing ? (
            <>
              <button
                className={DIALOG_CANCEL_BUTTON_CLASS}
                disabled={!canClose}
                onClick={workflow.skip}
                type="button"
              >
                {COPY.skip}
              </button>
              <button
                className={DANGER_PRIMARY_BUTTON_CLASS}
                data-close-review-primary="true"
                disabled={!canClose}
                onClick={() => {
                  void workflow.closeThisTab();
                }}
                type="button"
              >
                {COPY.close}
              </button>
            </>
          ) : null}

          {settled &&
          !state.pending &&
          !state.terminal &&
          !state.uncertain &&
          state.attempts < MAX_CLOSE_REVIEW_ATTEMPTS ? (
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`}
              disabled={state.composing}
              onClick={workflow.fresh}
              type="button"
            >
              {COPY.fresh}
            </button>
          ) : null}

          {settled ? (
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              data-close-review-primary="true"
              disabled={state.pending || state.composing}
              onClick={() => dismiss(visit)}
              type="button"
            >
              {COPY.dismiss}
            </button>
          ) : null}
        </div>
      </footer>
    </section>
  );
}
