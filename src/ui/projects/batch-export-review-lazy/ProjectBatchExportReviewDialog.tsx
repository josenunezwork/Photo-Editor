import { useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  batchExportFormatSupportsQuality,
  INDIVIDUAL_BATCH_EXPORT_LIMIT,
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
  type BatchExportDestination,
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
  readonly lookName?: string;
  readonly onConfirm: (settings: BatchExportSettings, destination?: BatchExportDestination) => void;
  readonly onCancel: () => void;
}

export function ProjectBatchExportReviewDialog({
  open,
  projectName,
  documents,
  hasEdits,
  initialSettings,
  lookName,
  onConfirm,
  onCancel,
}: ProjectBatchExportReviewDialogProps) {
  const formId = useId();
  const [draft, setDraft] = useState<BatchExportSettings>(() =>
    initialSettings ?? readRememberedBatchExportSettings(),
  );

  const folderPending = useRef(false);
  const mounted = useRef(false);
  const [picking, setPicking] = useState(false);
  const [folderError, setFolderError] = useState(false);
  const individual = documents.length <= INDIVIDUAL_BATCH_EXPORT_LIMIT;
  const canPickFolder = typeof window.showDirectoryPicker === 'function';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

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
    () => planConfiguredBatchExportNames(documents, projectName, effectiveSettings),
    [documents, effectiveSettings, projectName],
  );
  const previewExample = useMemo(() => {
    if (effectiveSettings.namingPattern === 'sku') {
      const matchedIndex = documents.findIndex(
        (doc) => Boolean(doc.product?.sku?.trim() || doc.product?.handle?.trim()),
      );
      if (matchedIndex >= 0 && previewNames[matchedIndex]) {
        return previewNames[matchedIndex];
      }
    }
    return previewNames[0];
  }, [documents, effectiveSettings.namingPattern, previewNames]);

  const supportsQuality = batchExportFormatSupportsQuality(draft.format);
  const usesPrefix = batchExportUsesPrefix(draft.namingPattern);

  const submit = (destination?: BatchExportDestination) => {
    const saved = writeRememberedBatchExportSettings(effectiveSettings);
    if (destination) onConfirm(saved, destination);
    else onConfirm(saved);
  };

  const pickFolder = async () => {
    if (folderPending.current || !window.showDirectoryPicker) return;
    folderPending.current = true;
    setPicking(true);
    setFolderError(false);
    try {
      const directory = await window.showDirectoryPicker({ mode: 'readwrite' });
      if (mounted.current) submit({ kind: 'folder', directory });
    } catch (error) {
      if (mounted.current && !(error instanceof DOMException && error.name === 'AbortError')) setFolderError(true);
    } finally {
      folderPending.current = false;
      if (mounted.current) setPicking(false);
    }
  };

  return (
    <Dialog
      description={COPY.description(documents.length)}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={picking} onClick={onCancel} type="button">
            {COPY.cancel}
          </button>
          {!individual && canPickFolder ? (
            <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={picking} onClick={() => void pickFolder()} type="button">
              {COPY.saveToFolder}
            </button>
          ) : null}
          <button
            className={PRIMARY_BUTTON_CLASS}
            data-batch-export-confirm="true"
            disabled={picking || documents.length === 0}
            onClick={() => submit(individual ? undefined : { kind: 'zip' })}
            type="button"
          >
            {individual ? COPY.confirm(documents.length) : COPY.zip}
          </button>
        </>
      }
      dismissable={!picking}
      onOpenChange={(shown) => {
        if (!shown && !folderPending.current) onCancel();
      }}
      showCloseButton={!picking}
      open={open}
      surfaceWidthClass="w-[min(480px,calc(100vw-2rem))]"
      title={COPY.title}
    >
      <div className="mt-3 grid gap-3 text-[12px] text-primary">
        {lookName ? (
          <p className="font-medium text-primary" data-batch-export-look-context="true">
            {COPY.lookContext(documents.length, lookName)}
          </p>
        ) : null}
        {folderError ? <p role="alert" className="text-secondary">{COPY.folderError}</p> : null}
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
            <p className="text-[11px] text-secondary">{COPY.sourceHelp}</p>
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
          {draft.namingPattern === 'sku' ? (
            <p className="text-[11px] text-secondary">{COPY.skuNamingHelp}</p>
          ) : null}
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

        {previewExample ? (
          <div className="rounded border border-border bg-panel-raised px-2.5 py-2">
            <span className="block text-[10px] uppercase tracking-wide text-muted">
              {COPY.previewLabel}
            </span>
            <p className="mt-0.5 break-all font-medium text-primary" data-batch-export-preview="true">
              {COPY.previewMore(previewExample.fileName, Math.max(0, documents.length - 1))}
            </p>
          </div>
        ) : null}

        <label className="flex items-start gap-2 rounded border border-border bg-panel-raised px-2.5 py-2">
          <input
            checked={Boolean(draft.includeExportListCsv)}
            className="focus-ring mt-0.5 h-4 w-4 shrink-0 accent-accent"
            data-batch-export-include-csv="true"
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setDraft((current) => ({
                ...current,
                includeExportListCsv: checked ? true : undefined,
              }));
            }}
            type="checkbox"
          />
          <span className="min-w-0">
            <span className="block text-[12px] font-medium text-primary">
              {COPY.includeExportListLabel}
            </span>
            <span className="block text-[11px] text-secondary">{COPY.includeExportListHelp}</span>
          </span>
        </label>
      </div>
    </Dialog>
  );
}
