import { useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { RefreshCw, X } from 'lucide-react';
import { PROJECT_IMPORT_UPGRADE_COPY as COPY } from '@/lib/library/organization-lazy/projectImportUpgradeCopy';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { pressDialogActionFromChoice } from '@/ui/primitives/dialogChoiceEnter';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import {
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  dialogSurfaceClass,
  DIALOG_OVERLAY_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { earlierVersionCount } from '@/ui/projects/projectPhotoCardMeta';
import type { ProjectImportResultDialogProps } from './ProjectImportResultDialog';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import type { ImportUpgradeMatchPair } from '@/lib/library/organization-lazy/projectImportUpgradeMatch';

const isSameSizeLookAlike = (pair: ImportUpgradeMatchPair): boolean =>
  pair.sizeChange === 'same' && !pair.looksDifferent && !pair.comparisonUnavailable && !pair.matchedAsCopy;

/**
 * Confirms which incoming stem matches should replace existing project photos
 * as new versions. Smaller, reshaped and same-size files start unticked with an explicit
 * warning, and the current photo remains restorable in Versions.
 */
export function ProjectImportUpgradeDialog({ result, review, workflow }: ProjectImportResultDialogProps) {
  const pairs = useMemo(
    () => (
      result.upgrade?.phase === 'available' || result.upgrade?.phase === 'replacing'
        ? result.upgrade.pairs
        : []
    ),
    [result.upgrade],
  );
  const replacing = result.upgrade?.phase === 'replacing' ? result.upgrade : null;
  const project = useLibraryStore(state =>
    state.projects.find(entry => entry.id === result.projectId && entry.createdAt === result.projectCreatedAt));
  const refsById = useMemo(
    () => new Map((project?.documents ?? []).map(ref => [ref.id, ref])),
    [project?.documents],
  );

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => (
    result.upgrade?.phase === 'replacing'
      ? result.upgrade.selectedIds
      : new Set(pairs.filter(pair => pair.defaultSelected).map(pair => pair.existingId))
  ));
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const closeTooltip = useQuietCloseTooltip(true);

  const activeSelectedIds = replacing ? replacing.selectedIds : selectedIds;
  const selectedPairs = useMemo(
    () => pairs.filter(pair => activeSelectedIds.has(pair.existingId)),
    [activeSelectedIds, pairs],
  );
  const selectedEditsCount = useMemo(
    () => selectedPairs.filter(pair => pair.hasEdits).length,
    [selectedPairs],
  );
  const safePairIds = useMemo(
    () => pairs.filter(pair => pair.defaultSelected).map(pair => pair.existingId),
    [pairs],
  );

  // Never ticked beforehand: the person ticks them, one by one or together after looking at them.
  const sameSizePairIds = useMemo(
    () => pairs.filter(isSameSizeLookAlike).map(pair => pair.existingId),
    [pairs],
  );

  const togglePair = (existingId: string, checked: boolean) => {
    if (replacing) return;
    setSelectedIds(current => {
      const next = new Set(current);
      if (checked) next.add(existingId);
      else next.delete(existingId);
      return next;
    });
  };

  const handleConfirm = () => {
    if (replacing || selectedPairs.length === 0) return;
    workflow.startUpgrade?.(result.id, activeSelectedIds, review);
  };

  return (
    <DialogPrimitive.Root open onOpenChange={open => { if (!open) workflow.close(review); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
        <DialogPrimitive.Content
          data-project-import-upgrade-dialog
          data-gimpshop-focus-layer="true"
          className={dialogSurfaceClass({ widthClass: 'w-[min(780px,calc(100vw-24px))]' })}
          onOpenAutoFocus={event => { event.preventDefault(); cancelButtonRef.current?.focus(); }}
          onCloseAutoFocus={event => { event.preventDefault(); workflow.restoreFocus(review); }}
          onEscapeKeyDown={event => {
            if (event.isComposing || event.keyCode === 229) event.preventDefault();
          }}
          onKeyDown={pressDialogActionFromChoice}
          onKeyDownCapture={closeTooltip.wake}
          onPointerMove={closeTooltip.wake}
        >
          <div className={DIALOG_HEADER_RICH_CLASS}>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <DialogIconTile icon={RefreshCw} tone="warn" />
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.dialogTitle}</DialogPrimitive.Title>
            </div>
            <Tooltip content={COPY.closeDialog} shortcut="Esc" {...closeTooltip.tooltip} side="bottom">
              <button
                type="button"
                aria-label={COPY.closeDialog}
                className={BUTTON_ICON}
                onClick={() => workflow.close(review)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
          <div className={DIALOG_BODY_CLASS}>
            <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">
              {COPY.dialogDescription}
            </DialogPrimitive.Description>
            {pairs.length > 1 ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-secondary">
                  <span className="font-medium tabular-nums text-primary" data-import-upgrade-selection-count>
                    {COPY.selectionSummary(activeSelectedIds.size, pairs.length)}
                  </span>
                  {' · '}
                  {COPY.keptSeparateNote}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={replacing !== null || safePairIds.length === 0}
                    className="btn btn-quiet focus-ring mo-press rounded bg-button-fill px-2 py-1 font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                    onClick={() => setSelectedIds(new Set(safePairIds))}
                  >
                    {COPY.selectAll}
                  </button>
                  {sameSizePairIds.length > 0 ? (
                    <button
                      type="button"
                      disabled={replacing !== null}
                      className="btn btn-quiet focus-ring mo-press rounded bg-button-fill px-2 py-1 font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                      onClick={() => setSelectedIds(current => new Set([...current, ...sameSizePairIds]))}
                    >
                      {COPY.selectSameSize(sameSizePairIds.length)}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={replacing !== null || selectedIds.size === 0}
                    className="btn btn-quiet focus-ring mo-press rounded bg-button-fill px-2 py-1 font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                    onClick={() => setSelectedIds(new Set())}
                  >
                    {COPY.clearSelection}
                  </button>
                </div>
              </div>
            ) : null}

            <ul className="mt-3 space-y-2.5" data-import-upgrade-list>
              {pairs.map(pair => {
                const checked = activeSelectedIds.has(pair.existingId);
                const existingRef = refsById.get(pair.existingId);
                const incomingRef = refsById.get(pair.incomingId);
                const versionCount = existingRef ? earlierVersionCount(existingRef) : 0;
                return (
                  <li
                    key={pair.existingId}
                    data-import-upgrade-pair={pair.existingId}
                    className={`rounded-floating p-3 transition-colors duration-150 ease-pro ${
                      checked ? 'bg-accent-surface' : 'bg-control-fill'
                    }`}
                  >
                    <div className="flex flex-wrap items-start gap-3">
                      <Checkbox
                        aria-label={COPY.pairCheckboxLabel(
                          pair.title,
                          pair.existingWidth,
                          pair.existingHeight,
                          pair.incomingWidth,
                          pair.incomingHeight,
                        )}
                        checked={checked}
                        className="!flex min-w-0 flex-1"
                        disabled={replacing !== null}
                        label={
                          <span className="block min-w-0 leading-normal">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[13px] font-medium text-primary" title={pair.title}>
                                {pair.title}
                              </span>
                              {existingRef?.rating ? (
                                <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] text-primary">
                                  {COPY.starsBadge(existingRef.rating)}
                                </span>
                              ) : null}
                              {existingRef?.flag ? (
                                <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] text-primary">
                                  {existingRef.flag === 'pick' ? COPY.pickBadge : COPY.rejectBadge}
                                </span>
                              ) : null}
                              {versionCount > 0 ? (
                                <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] text-secondary">
                                  {COPY.versionsBadge(versionCount)}
                                </span>
                              ) : null}
                            </span>

                            <span className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                              <span className="flex items-center gap-2.5 rounded bg-panel p-2">
                                <LibraryThumbnailImage
                                  value={existingRef?.thumbnail}
                                  className="h-full w-full object-contain"
                                  wrapperClassName="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-input"
                                  fallback={<span className="text-[11px] text-secondary">—</span>}
                                />
                                <span className="min-w-0">
                                  <span className="block text-[11px] text-secondary">{COPY.currentLabel}</span>
                                  <span className="block text-[12px] font-medium tabular-nums text-primary">
                                    {dimensionText(pair.existingWidth, pair.existingHeight)}
                                  </span>
                                </span>
                              </span>

                              <span aria-hidden="true" className="text-[13px] text-secondary">→</span>

                              <span className="flex items-center gap-2.5 rounded bg-panel p-2">
                                <LibraryThumbnailImage
                                  value={incomingRef?.thumbnail}
                                  className="h-full w-full object-contain"
                                  wrapperClassName="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-input"
                                  fallback={<span className="text-[11px] text-secondary">—</span>}
                                />
                                <span className="min-w-0">
                                  <span className="block text-[11px] text-secondary">{COPY.incomingLabel}</span>
                                  <span className="block text-[12px] font-medium tabular-nums text-primary">
                                    {dimensionText(pair.incomingWidth, pair.incomingHeight)}
                                  </span>
                                  <span className="block truncate text-[11px] text-secondary" title={pair.incomingFileName}>
                                    {pair.incomingFileName}
                                  </span>
                                </span>
                              </span>
                            </span>
                          </span>
                        }
                        onChange={event => togglePair(pair.existingId, event.currentTarget.checked)}
                        rowClassName="!flex w-full min-w-0 !items-start gap-2.5 [&>span:last-child]:flex-1"
                      />
                    </div>
                    {pair.hasEdits ? (
                      <p
                        data-import-upgrade-has-edits
                        className="mt-2.5 rounded bg-warn-surface px-2.5 py-1.5 text-[11px] text-primary"
                      >
                        {COPY.hasEditsNote}
                      </p>
                    ) : null}
                    {isSameSizeLookAlike(pair) ? (
                      <p
                        data-import-upgrade-same-size
                        className="mt-2.5 rounded bg-warn-surface px-2.5 py-1.5 text-[11px] text-primary"
                      >
                        {COPY.sameSizeNote}
                      </p>
                    ) : null}
                    {pair.looksDifferent ? (
                      <p
                        data-import-upgrade-different-picture
                        className="mt-2.5 rounded bg-warn-surface px-2.5 py-1.5 text-[11px] text-primary"
                      >
                        {COPY.differentPictureNote}
                      </p>
                    ) : pair.comparisonUnavailable ? (
                      <p
                        data-import-upgrade-uncompared-picture
                        className="mt-2.5 rounded bg-warn-surface px-2.5 py-1.5 text-[11px] text-primary"
                      >
                        {COPY.uncomparedPictureNote}
                      </p>
                    ) : null}
                    {pair.matchedAsCopy ? (
                      <p
                        data-import-upgrade-copy-note
                        className="mt-2.5 rounded bg-warn-surface px-2.5 py-1.5 text-[11px] text-primary"
                      >
                        {COPY.copyMatchNote}
                      </p>
                    ) : null}
                    {pair.warning ? (
                      <p
                        data-import-upgrade-warning={pair.warning}
                        className="mt-2.5 rounded bg-warn-surface px-2.5 py-1.5 text-[11px] text-primary"
                      >
                        {COPY.pairWarning(pair.warning)}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>

          <div className={DIALOG_PINNED_FOOTER_CLASS}>
            {replacing ? (
              <>
                <ProgressStatus as="span" className="mr-auto text-[12px] tabular-nums text-secondary" phase={replacing.stopping ? 'stopping' : 'replacing'}
                  done={replacing.done} total={replacing.total}
                  text={replacing.stopping
                    ? COPY.stoppingProgress(replacing.done, replacing.total)
                    : COPY.replacingProgress(replacing.done, replacing.total)} />
                <button
                  type="button"
                  disabled={replacing.stopping}
                  className={DIALOG_CANCEL_BUTTON_CLASS}
                  onClick={() => workflow.stopUpgrade?.(result.id)}
                >
                  {COPY.stopReplace}
                </button>
              </>
            ) : (
              <>
                {selectedEditsCount > 0 ? (
                  <span
                    data-import-upgrade-edits-count
                    className="mr-auto text-[12px] text-secondary"
                  >
                    {COPY.selectedWithEditsCount(selectedEditsCount)}
                  </span>
                ) : null}
                <button
                  ref={cancelButtonRef}
                  type="button"
                  className={DIALOG_CANCEL_BUTTON_CLASS}
                  onClick={() => workflow.close(review)}
                >
                  {COPY.keepSeparate}
                </button>
                <button
                  type="button"
                  data-project-import-upgrade-confirm
                  disabled={selectedPairs.length === 0}
                  className={DIALOG_SUBMIT_BUTTON_CLASS}
                  onClick={handleConfirm}
                >
                  {COPY.confirmReplace(selectedPairs.length)}
                </button>
              </>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
