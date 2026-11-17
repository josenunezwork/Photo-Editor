import { useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  batchExportFormatSupportsQuality,
  batchExportUsesPrefix,
  clampBatchExportLongEdgePx,
  clampBatchExportQuality,
  MAX_BATCH_EXPORT_LONG_EDGE_PX,
  MAX_BATCH_EXPORT_QUALITY,
  MIN_BATCH_EXPORT_LONG_EDGE_PX,
  MIN_BATCH_EXPORT_QUALITY,
  planConfiguredBatchExportNames,
  readRememberedBatchExportSettings,
  writeRememberedBatchExportSettings,
  type BatchExportFormat,
  type BatchExportLongEdgePreset,
  type BatchExportNamingPattern,
  type BatchExportSettings,
  type BatchExportSourceChoice,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { Dialog } from '@/ui/primitives/Dialog';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_FOOTER_CLASS,
} from '@/ui/primitives/dialogLayout';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

const FIELD_CLASS =
  'focus-ring min-h-8 w-full rounded border border-control bg-input px-2.5 text-[12px] text-primary [@media(pointer:coarse)]:min-h-11';
const PRIMARY_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded-full border border-action-border bg-action px-4 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover [@media(pointer:coarse)]:min-h-11`;

export interface ProjectBatchExportReviewDialogProps {
  readonly open: boolean;
  readonly projectName: string;
  readonly documents: readonly LibraryDocumentRef[];
  readonly hasEdits: boolean;
  readonly initialSettings?: BatchExportSettings;
  readonly onConfirm: (settings: BatchExportSettings) => void;
  readonly onCancel: () => void;
}

export function ProjectBatchExportReviewDialog({
  open,
  projectName,
  documents,
  hasEdits,
  initialSettings,
  onConfirm,
  onCancel,
}: ProjectBatchExportReviewDialogProps) {
  const formId = useId();
  const [draft, setDraft] = useState<BatchExportSettings>(() =>
    initialSettings ?? readRememberedBatchExportSettings(),
  );

  useEffect(() => {
    if (open) {
      setDraft(initialSettings ?? readRememberedBatchExportSettings());
    }
  }, [initialSettings, open]);

  const effectiveSettings: BatchExportSettings = useMemo(
    () => (hasEdits ? draft : { ...draft, sourceChoice: 'originals' }),
    [draft, hasEdits],
  );

  const previewNames = useMemo(
    () => planConfiguredBatchExportNames(documents.slice(0, 2), projectName, effectiveSettings),
    [documents, effectiveSettings, projectName],
  );

  const supportsQuality = batchExportFormatSupportsQuality(draft.format);
  const usesPrefix = batchExportUsesPrefix(draft.namingPattern);

  const submit = () => {
    const saved = writeRememberedBatchExportSettings(effectiveSettings);
    onConfirm(saved);
  };

  return (
    <Dialog
      description={COPY.description(documents.length)}
      footer={
        <div className={DIALOG_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onCancel} type="button">
            {COPY.cancel}
          </button>
          <button
            className={PRIMARY_BUTTON_CLASS}
            data-batch-export-confirm="true"
            disabled={documents.length === 0}
            onClick={submit}
            type="button"
          >
            {COPY.confirm(documents.length)}
          </button>
        </div>
      }
      onOpenChange={(shown) => {
        if (!shown) onCancel();
      }}
      open={open}
      surfaceWidthClass="w-[min(480px,calc(100vw-2rem))]"
      title={COPY.title}
    >
      <div className="mt-3 grid gap-3 text-[12px] text-primary">
        {hasEdits ? (
          <div className="grid gap-1">
            <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-source`}>
              {COPY.sourceLabel}
            </label>
            <select
              className={FIELD_CLASS}
              id={`${formId}-source`}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  sourceChoice: event.currentTarget.value as BatchExportSourceChoice,
                }))
              }
              value={draft.sourceChoice}
            >
              <option value="edited">{COPY.sourceEdited}</option>
              <option value="originals">{COPY.sourceOriginals}</option>
            </select>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-format`}>
              {COPY.formatLabel}
            </label>
            <select
              className={FIELD_CLASS}
              id={`${formId}-format`}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  format: event.currentTarget.value as BatchExportFormat,
                }))
              }
              value={draft.format}
            >
              {(Object.keys(COPY.formats) as BatchExportFormat[]).map((format) => (
                <option key={format} value={format}>
                  {COPY.formats[format]}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-1">
            <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-size`}>
              {COPY.longEdgeLabel}
            </label>
            <select
              className={FIELD_CLASS}
              id={`${formId}-size`}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  longEdgePreset: event.currentTarget.value as BatchExportLongEdgePreset,
                }))
              }
              value={draft.longEdgePreset}
            >
              {(Object.keys(COPY.longEdgePresets) as BatchExportLongEdgePreset[]).map((preset) => (
                <option key={preset} value={preset}>
                  {COPY.longEdgePresets[preset]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {draft.longEdgePreset === 'custom' ? (
          <div className="grid gap-1">
            <label
              className="text-[11px] font-medium text-secondary"
              htmlFor={`${formId}-custom-size`}
            >
              {COPY.customLongEdgeLabel}
            </label>
            <input
              className={`${FIELD_CLASS} numeric`}
              id={`${formId}-custom-size`}
              max={MAX_BATCH_EXPORT_LONG_EDGE_PX}
              min={MIN_BATCH_EXPORT_LONG_EDGE_PX}
              onBlur={(event) =>
                setDraft((current) => ({
                  ...current,
                  customLongEdgePx: clampBatchExportLongEdgePx(Number(event.currentTarget.value)),
                }))
              }
              onChange={(event) => {
                const parsed = Number(event.currentTarget.value);
                if (Number.isFinite(parsed) && parsed > 0) {
                  setDraft((current) => ({ ...current, customLongEdgePx: Math.round(parsed) }));
                }
              }}
              type="number"
              value={draft.customLongEdgePx}
            />
          </div>
        ) : null}
        {draft.longEdgePreset !== 'full' ? (
          <p className="-mt-1 text-[11px] text-secondary">{COPY.longEdgeHelp}</p>
        ) : null}

        <div className="grid gap-1">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-quality`}>
              {COPY.qualityLabel}
            </label>
            {supportsQuality ? (
              <span className="numeric text-[11px] font-medium text-primary">
                {COPY.qualityValue(draft.quality)}
              </span>
            ) : null}
          </div>
          {supportsQuality ? (
            <input
              aria-valuetext={COPY.qualityValue(draft.quality)}
              className="focus-ring h-7 w-full accent-accent"
              id={`${formId}-quality`}
              max={MAX_BATCH_EXPORT_QUALITY}
              min={MIN_BATCH_EXPORT_QUALITY}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  quality: clampBatchExportQuality(Number(event.currentTarget.value)),
                }))
              }
              type="range"
              value={draft.quality}
            />
          ) : (
            <p className="rounded border border-border bg-panel-raised px-2.5 py-1.5 text-[11px] text-secondary">
              {COPY.losslessNote}
            </p>
          )}
        </div>

        <div className="grid gap-1">
          <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-naming`}>
            {COPY.namingLabel}
          </label>
          <select
            className={FIELD_CLASS}
            id={`${formId}-naming`}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                namingPattern: event.currentTarget.value as BatchExportNamingPattern,
              }))
            }
            value={draft.namingPattern}
          >
            {(Object.keys(COPY.namingPatterns) as BatchExportNamingPattern[]).map((pattern) => (
              <option key={pattern} value={pattern}>
                {COPY.namingPatterns[pattern]}
              </option>
            ))}
          </select>
        </div>

        {usesPrefix ? (
          <div className="grid gap-1">
            <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-prefix`}>
              {COPY.prefixLabel}
            </label>
            <input
              className={FIELD_CLASS}
              id={`${formId}-prefix`}
              maxLength={64}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  customPrefix: event.currentTarget.value,
                }))
              }
              placeholder={COPY.prefixPlaceholder}
              type="text"
              value={draft.customPrefix}
            />
          </div>
        ) : null}

        {previewNames[0] ? (
          <div className="rounded border border-border bg-panel-raised px-2.5 py-2">
            <span className="block text-[10px] uppercase tracking-wide text-muted">
              {COPY.previewLabel}
            </span>
            <p className="mt-0.5 break-all font-medium text-primary" data-batch-export-preview="true">
              {COPY.previewMore(previewNames[0].fileName, Math.max(0, documents.length - 1))}
            </p>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

interface PendingReviewState {
  readonly documents: readonly LibraryDocumentRef[];
  readonly hasEdits: boolean;
}

export function useProjectBatchExportReview(projectId: string, projectName: string) {
  const [pendingState, setPendingState] = useState<PendingReviewState | null>(null);
  const resolverRef = useRef<((settings: BatchExportSettings | null) => void) | null>(null);

  useEffect(
    () => () => {
      resolverRef.current?.(null);
      resolverRef.current = null;
    },
    [projectId],
  );

  const settle = (settings: BatchExportSettings | null) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPendingState(null);
    resolve?.(settings);
  };

  return {
    showing: pendingState !== null,
    review: (documents: readonly LibraryDocumentRef[], hasEdits: boolean) =>
      new Promise<BatchExportSettings | null>((resolve) => {
        resolverRef.current?.(null);
        resolverRef.current = resolve;
        setPendingState({ documents, hasEdits });
      }),
    dialog: pendingState ? (
      <ProjectBatchExportReviewDialog
        documents={pendingState.documents}
        hasEdits={pendingState.hasEdits}
        onCancel={() => settle(null)}
        onConfirm={(settings) => settle(settings)}
        open={true}
        projectName={projectName}
      />
    ) : null,
  };
}
