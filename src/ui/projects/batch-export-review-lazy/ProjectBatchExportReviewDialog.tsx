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
import { Select } from '@/ui/primitives/Select';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

const FIELD_CLASS =
  'focus-ring min-h-8 w-full rounded border border-border bg-input px-2.5 text-[12px] text-primary [@media(pointer:coarse)]:min-h-11';
const SELECT_CLASS = 'h-8 w-full border-border [@media(pointer:coarse)]:min-h-11';
const PRIMARY_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-action-border bg-action px-4 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover [@media(pointer:coarse)]:min-h-11`;

export type BatchExportScopeId = 'all' | 'edited-kept' | 'selected';

export interface BatchExportScopeOption {
  readonly id: BatchExportScopeId;
  readonly documents: readonly LibraryDocumentRef[];
  readonly hasEdits: boolean;
}

function batchExportScopeLabel(option: BatchExportScopeOption): string {
  switch (option.id) {
    case 'all':
      return COPY.scopeAll(option.documents.length);
    case 'edited-kept':
      return COPY.scopeEditedKept(option.documents.length);
    case 'selected':
      return COPY.scopeSelected(option.documents.length);
  }
}

export interface ProjectBatchExportReviewDialogProps {
  readonly open: boolean;
  readonly projectName: string;
  readonly documents: readonly LibraryDocumentRef[];
  readonly hasEdits: boolean;
  readonly scopeOptions?: readonly BatchExportScopeOption[];
  readonly initialScopeId?: BatchExportScopeId;
  readonly initialSettings?: BatchExportSettings;
  readonly lookName?: string;
  readonly onConfirm: (
    settings: BatchExportSettings,
    destination?: BatchExportDestination,
    selectedDocuments?: readonly LibraryDocumentRef[],
  ) => void;
  readonly onCancel: () => void;
}

export function ProjectBatchExportReviewDialog({
  open,
  projectName,
  documents,
  hasEdits,
  scopeOptions,
  initialScopeId,
  initialSettings,
  lookName,
  onConfirm,
  onCancel,
}: ProjectBatchExportReviewDialogProps) {
  const formId = useId();
  const [draft, setDraft] = useState<BatchExportSettings>(() =>
    initialSettings ?? readRememberedBatchExportSettings(),
  );
  const defaultScopeId = initialScopeId ?? scopeOptions?.[0]?.id ?? 'all';
  const [scopeId, setScopeId] = useState<BatchExportScopeId>(defaultScopeId);

  const folderPending = useRef(false);
  const mounted = useRef(false);
  const [picking, setPicking] = useState(false);
  const [folderError, setFolderError] = useState(false);
  const hasScopes = Boolean(scopeOptions && scopeOptions.length > 0);
  const activeScope = hasScopes
    ? (scopeOptions!.find((option) => option.id === scopeId) ?? scopeOptions![0]!)
    : null;
  const activeDocuments = activeScope ? activeScope.documents : documents;
  const activeHasEdits = activeScope ? activeScope.hasEdits : hasEdits;
  const individual = activeDocuments.length <= INDIVIDUAL_BATCH_EXPORT_LIMIT;
  const canPickFolder = typeof window.showDirectoryPicker === 'function';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (open) {
      setDraft(initialSettings ?? readRememberedBatchExportSettings());
      setScopeId(defaultScopeId);
    }
  }, [defaultScopeId, initialSettings, open]);

  const effectiveSettings: BatchExportSettings = useMemo(
    () => (activeHasEdits ? draft : { ...draft, sourceChoice: 'originals' }),
    [activeHasEdits, draft],
  );

  const previewNames = useMemo(
    () => planConfiguredBatchExportNames(activeDocuments, projectName, effectiveSettings),
    [activeDocuments, effectiveSettings, projectName],
  );
  const previewExample = useMemo(() => {
    if (effectiveSettings.namingPattern === 'sku') {
      const matchedIndex = activeDocuments.findIndex(
        (doc) => Boolean(doc.product?.sku?.trim() || doc.product?.handle?.trim()),
      );
      if (matchedIndex >= 0 && previewNames[matchedIndex]) {
        return previewNames[matchedIndex];
      }
    }
    return previewNames[0];
  }, [activeDocuments, effectiveSettings.namingPattern, previewNames]);

  const supportsQuality = batchExportFormatSupportsQuality(draft.format);
  const usesPrefix = batchExportUsesPrefix(draft.namingPattern);

  const submit = (destination?: BatchExportDestination) => {
    const saved = writeRememberedBatchExportSettings(effectiveSettings);
    if (hasScopes) {
      onConfirm(saved, destination, activeDocuments);
      return;
    }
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

  const sourceSelectOptions = useMemo(
    () => [
      { value: 'edited', label: COPY.sourceEdited },
      { value: 'originals', label: COPY.sourceOriginals },
    ],
    [],
  );
  const formatSelectOptions = useMemo(
    () => (Object.keys(COPY.formats) as BatchExportFormat[]).map((format) => ({
      value: format,
      label: COPY.formats[format],
    })),
    [],
  );
  const longEdgeSelectOptions = useMemo(
    () => (Object.keys(COPY.longEdgePresets) as BatchExportLongEdgePreset[]).map((preset) => ({
      value: preset,
      label: COPY.longEdgePresets[preset],
    })),
    [],
  );
  const namingSelectOptions = useMemo(
    () => (Object.keys(COPY.namingPatterns) as BatchExportNamingPattern[]).map((pattern) => ({
      value: pattern,
      label: COPY.namingPatterns[pattern],
    })),
    [],
  );
  const scopeSelectOptions = useMemo(
    () => (scopeOptions ?? []).map((option) => ({
      value: option.id,
      label: batchExportScopeLabel(option),
      disabled: option.documents.length === 0,
    })),
    [scopeOptions],
  );

  return (
    <Dialog
      description={hasScopes ? COPY.projectDescription(activeDocuments.length) : COPY.description(activeDocuments.length)}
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
            disabled={picking || activeDocuments.length === 0}
            onClick={() => submit(individual ? undefined : { kind: 'zip' })}
            type="button"
          >
            {individual ? COPY.confirm(activeDocuments.length) : COPY.zip}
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
      title={hasScopes ? COPY.projectTitle : COPY.title}
    >
      <div className="mt-3 grid gap-3 text-[12px] text-primary">
        {lookName ? (
          <p className="font-medium text-primary" data-batch-export-look-context="true">
            {COPY.lookContext(activeDocuments.length, lookName)}
          </p>
        ) : null}
        {folderError ? <p role="alert" className="text-secondary">{COPY.folderError}</p> : null}
        {hasScopes && activeScope ? (
          <div className="grid gap-1" data-batch-export-scope="true">
            <span className="text-[11px] font-medium text-secondary">
              {COPY.scopeLabel}
            </span>
            <Select
              className={SELECT_CLASS}
              label={COPY.scopeLabel}
              onChange={(value) => setScopeId(value as BatchExportScopeId)}
              options={scopeSelectOptions}
              value={activeScope.id}
            />
          </div>
        ) : null}
        {activeHasEdits ? (
          <div className="grid gap-1">
            <span className="text-[11px] font-medium text-secondary">
              {COPY.sourceLabel}
            </span>
            <Select
              className={SELECT_CLASS}
              label={COPY.sourceLabel}
              onChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  sourceChoice: value as BatchExportSourceChoice,
                }))
              }
              options={sourceSelectOptions}
              value={draft.sourceChoice}
            />
            <p className="text-[11px] text-secondary">{COPY.sourceHelp}</p>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <span className="text-[11px] font-medium text-secondary">
              {COPY.formatLabel}
            </span>
            <Select
              className={SELECT_CLASS}
              label={COPY.formatLabel}
              onChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  format: value as BatchExportFormat,
                }))
              }
              options={formatSelectOptions}
              value={draft.format}
            />
          </div>

          <div className="grid gap-1">
            <span className="text-[11px] font-medium text-secondary">
              {COPY.longEdgeLabel}
            </span>
            <Select
              className={SELECT_CLASS}
              label={COPY.longEdgeLabel}
              onChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  longEdgePreset: value as BatchExportLongEdgePreset,
                }))
              }
              options={longEdgeSelectOptions}
              value={draft.longEdgePreset}
            />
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
          <span className="text-[11px] font-medium text-secondary">
            {COPY.namingLabel}
          </span>
          <Select
            className={SELECT_CLASS}
            label={COPY.namingLabel}
            onChange={(value) =>
              setDraft((current) => ({
                ...current,
                namingPattern: value as BatchExportNamingPattern,
              }))
            }
            options={namingSelectOptions}
            value={draft.namingPattern}
          />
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
              {COPY.previewMore(previewExample.fileName, Math.max(0, activeDocuments.length - 1))}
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
