import { useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { replaceProjectImportUpgrades } from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import { PROJECT_IMPORT_UPGRADE_COPY as COPY } from '@/lib/library/organization-lazy/projectImportUpgradeCopy';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import {
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_TITLE_CLASS,
  dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { ProjectImportResultDialogProps } from './ProjectImportResultDialog';

/**
 * Confirms which incoming stem matches should replace existing project photos
 * as new versions. Smaller or reshaped files start unticked with an explicit
 * warning, and the current photo remains restorable in Versions.
 */
export function ProjectImportUpgradeDialog({ result, review, workflow }: ProjectImportResultDialogProps) {
  const pairs = useMemo(
    () => (result.upgrade?.phase === 'available' ? result.upgrade.pairs : []),
    [result.upgrade],
  );
  const project = useLibraryStore(state =>
    state.projects.find(entry => entry.id === result.projectId && entry.createdAt === result.projectCreatedAt));
  const refsById = useMemo(
    () => new Map((project?.documents ?? []).map(ref => [ref.id, ref])),
    [project?.documents],
  );

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(pairs.filter(pair => pair.defaultSelected).map(pair => pair.existingId)),
  );
  const [replacing, setReplacing] = useState<{ done: number; total: number } | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const selectedPairs = useMemo(
    () => pairs.filter(pair => selectedIds.has(pair.existingId)),
    [pairs, selectedIds],
  );
  const safePairIds = useMemo(
    () => pairs.filter(pair => pair.defaultSelected).map(pair => pair.existingId),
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

  const handleConfirm = async () => {
    if (replacing || selectedPairs.length === 0) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setReplacing({ done: 0, total: selectedPairs.length });
    try {
      const runResult = await replaceProjectImportUpgrades({
        projectId: result.projectId,
        projectCreatedAt: result.projectCreatedAt,
        pairs: selectedPairs,
        signal: controller.signal,
        onProgress: (done, total) => {
          if (mountedRef.current) setReplacing({ done, total });
        },
      });
      if (!mountedRef.current) return;
      workflow.completeUpgrade?.(
        result.id,
        {
          phase: 'replaced',
          replacedCount: runResult.replacedCount,
          skipped: runResult.skipped,
          summaryText: COPY.replacedSummary(runResult.replacedCount, runResult.skipped, runResult.stopped),
          undoReceipt: runResult.undoReceipt,
          undoing: false,
          undoError: null,
        },
        review,
      );
    } finally {
      controllerRef.current = null;
      if (mountedRef.current) setReplacing(null);
    }
  };

  return (
    <DialogPrimitive.Root open onOpenChange={open => { if (!open && !replacing) workflow.close(review); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
        <DialogPrimitive.Content
          data-project-import-upgrade-dialog
          data-gimpshop-focus-layer="true"
          className={dialogSurfaceClass({ widthClass: 'w-[min(780px,calc(100vw-24px))]' })}
          onOpenAutoFocus={event => { event.preventDefault(); cancelButtonRef.current?.focus(); }}
          onCloseAutoFocus={event => { event.preventDefault(); workflow.restoreFocus(review); }}
          onEscapeKeyDown={event => {
            if (replacing || event.isComposing || event.keyCode === 229) event.preventDefault();
          }}
        >
          <div className={DIALOG_HEADER_CLASS}>
            <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.dialogTitle}</DialogPrimitive.Title>
          </div>
          <div className={DIALOG_BODY_CLASS}>
            <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">
              {COPY.dialogDescription}
            </DialogPrimitive.Description>
            {pairs.length > 1 ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-secondary">{COPY.keptSeparateNote}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={replacing !== null || safePairIds.length === 0}
                    className="focus-ring rounded border border-border bg-panel-raised px-2 py-1 text-primary hover:bg-hover disabled:opacity-50"
                    onClick={() => setSelectedIds(new Set(safePairIds))}
                  >
                    {COPY.selectAll}
                  </button>
                  <button
                    type="button"
                    disabled={replacing !== null || selectedIds.size === 0}
                    className="focus-ring rounded border border-border bg-panel-raised px-2 py-1 text-secondary hover:bg-hover hover:text-primary disabled:opacity-50"
                    onClick={() => setSelectedIds(new Set())}
                  >
                    {COPY.clearSelection}
                  </button>
                </div>
              </div>
            ) : null}

            <ul className="mt-3 space-y-2.5" data-import-upgrade-list>
              {pairs.map(pair => {
                const checked = selectedIds.has(pair.existingId);
                const existingRef = refsById.get(pair.existingId);
                const incomingRef = refsById.get(pair.incomingId);
                const versionCount = (existingRef?.versions?.length ?? 0) + (existingRef?.originalHandle ? 1 : 0);
                return (
                  <li
                    key={pair.existingId}
                    data-import-upgrade-pair={pair.existingId}
                    className={`rounded border p-3 transition-colors ${
                      checked ? 'border-accent bg-panel-raised' : 'border-border bg-input'
                    }`}
                  >
                    <div className="flex flex-wrap items-start gap-3">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="focus-ring mt-1 h-4 w-4 shrink-0"
                          checked={checked}
                          disabled={replacing !== null}
                          aria-label={COPY.pairCheckboxLabel(
                            pair.title,
                            pair.existingWidth,
                            pair.existingHeight,
                            pair.incomingWidth,
                            pair.incomingHeight,
                          )}
                          onChange={event => togglePair(pair.existingId, event.currentTarget.checked)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[13px] font-medium text-primary" title={pair.title}>
                              {pair.title}
                            </span>
                            {existingRef?.rating ? (
                              <span className="rounded bg-input px-1.5 py-0.5 text-[11px] text-primary">
                                {COPY.starsBadge(existingRef.rating)}
                              </span>
                            ) : null}
                            {existingRef?.flag ? (
                              <span className="rounded bg-input px-1.5 py-0.5 text-[11px] text-primary">
                                {existingRef.flag === 'pick' ? COPY.pickBadge : COPY.rejectBadge}
                              </span>
                            ) : null}
                            {versionCount > 0 ? (
                              <span className="rounded bg-input px-1.5 py-0.5 text-[11px] text-secondary">
                                {COPY.versionsBadge(versionCount)}
                              </span>
                            ) : null}
                          </span>

                          <span className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                            <span className="flex items-center gap-2.5 rounded border border-border bg-panel p-2">
                              <LibraryThumbnailImage
                                value={existingRef?.thumbnail}
                                className="h-full w-full object-contain"
                                wrapperClassName="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded bg-input"
                                fallback={<span className="text-[10px] text-secondary">—</span>}
                              />
                              <span className="min-w-0">
                                <span className="block text-[11px] text-secondary">{COPY.currentLabel}</span>
                                <span className="block text-[12px] font-medium tabular-nums text-primary">
                                  {dimensionText(pair.existingWidth, pair.existingHeight)}
                                </span>
                              </span>
                            </span>

                            <span aria-hidden="true" className="text-[14px] text-secondary">→</span>

                            <span className="flex items-center gap-2.5 rounded border border-border bg-panel p-2">
                              <LibraryThumbnailImage
                                value={incomingRef?.thumbnail}
                                className="h-full w-full object-contain"
                                wrapperClassName="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded bg-input"
                                fallback={<span className="text-[10px] text-secondary">—</span>}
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
                      </label>
                    </div>
                    {pair.warning ? (
                      <p
                        data-import-upgrade-warning={pair.warning}
                        className="mt-2.5 rounded border border-warn-border bg-warn-surface px-2.5 py-1.5 text-[11px] text-primary"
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
                <span role="status" aria-live="polite" className="mr-auto text-[12px] tabular-nums text-secondary">
                  {COPY.replacingProgress(replacing.done, replacing.total)}
                </span>
                <button
                  type="button"
                  className={DIALOG_CANCEL_BUTTON_CLASS}
                  onClick={() => controllerRef.current?.abort()}
                >
                  {COPY.stopReplace}
                </button>
              </>
            ) : (
              <>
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
                  onClick={() => void handleConfirm()}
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
