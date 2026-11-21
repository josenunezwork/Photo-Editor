import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { EXPORT_CODEC_COPY } from '@/lib/export/exportCodecCopy';

import {
  batchExportFormatSupportsQuality,
  INDIVIDUAL_BATCH_EXPORT_LIMIT,
  batchExportUsesPrefix,
  clampBatchExportLongEdgePx,
  clampBatchExportQuality,
  MAX_BATCH_EXPORT_LONG_EDGE_PX,
  MAX_BATCH_EXPORT_QUALITY,
  MAX_BATCH_EXPORT_SQUARE_EDGE_PX,
  MIN_BATCH_EXPORT_LONG_EDGE_PX,
  MIN_BATCH_EXPORT_QUALITY,
  normalizeBatchExportSettings,
  planConfiguredBatchExportNames,
  readRememberedBatchExportSettings,
  writeRememberedBatchExportSettings,
  type BatchExportBackground,
  type BatchExportDestination,
  type BatchExportFormat,
  type BatchExportLongEdgePreset,
  type BatchExportNamingPattern,
  type BatchExportResume,
  type BatchExportSettings,
  type BatchExportSourceChoice,
} from '@/lib/library/batchExportSettings';
import type { BatchExportPlanEntry } from '@/lib/library/batchExport';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { Dialog } from '@/ui/primitives/Dialog';
import { Select } from '@/ui/primitives/Select';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { projectExportOriginalHandle } from '@/ui/projects/projectEditExport';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

const FIELD_CLASS =
  'focus-ring min-h-8 w-full rounded border border-border bg-input px-2.5 text-[12px] text-primary [@media(pointer:coarse)]:min-h-11';
const SELECT_CLASS = 'h-8 w-full border-border [@media(pointer:coarse)]:min-h-11';
const PRIMARY_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-action-border bg-action px-4 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover [@media(pointer:coarse)]:min-h-11`;
const BACKGROUND_OPTIONS = (Object.keys(COPY.backgrounds) as BatchExportBackground[]).map(value => ({
  value, label: COPY.backgrounds[value],
}));

export type BatchExportScopeId = keyof typeof PROJECT_BATCH_EXPORT_COPY.photoScopes;

export interface BatchExportScopeOption {
  readonly id: BatchExportScopeId;
  readonly documents: readonly LibraryDocumentRef[];
  readonly label?: string;
}

function scopeLabel(option: BatchExportScopeOption): string {
  return option.label ?? PROJECT_BATCH_EXPORT_COPY.photoScopes[option.id];
}

export interface ConfirmedBatchExportReview {
  readonly settings: BatchExportSettings;
  readonly destination: BatchExportDestination;
  readonly documents: readonly LibraryDocumentRef[];
  readonly scope: string;
  readonly names: readonly BatchExportPlanEntry[];
}

export interface BatchExportReviewRequest {
  readonly documents: readonly LibraryDocumentRef[];
  readonly scope: string;
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly unsavedPhotoIds?: ReadonlySet<string>;
  readonly scopeOptions?: readonly BatchExportScopeOption[];
  readonly initialSettings?: BatchExportSettings;
  readonly lookName?: string;
  readonly resume?: BatchExportResume;
}

export interface ProjectBatchExportReviewDialogProps extends BatchExportReviewRequest {
  readonly open: boolean;
  readonly projectName: string;
  readonly onConfirm: (review: ConfirmedBatchExportReview) => void;
  readonly onCancel: () => void;
}

export function ProjectBatchExportReviewDialog({
  open,
  projectName,
  documents,
  scope,
  lookStates,
  unsavedPhotoIds,
  scopeOptions,
  initialSettings,
  lookName,
  resume,
  onConfirm,
  onCancel,
}: ProjectBatchExportReviewDialogProps) {
  const formId = useId();
  const [draft, setDraft] = useState<BatchExportSettings>(() =>
    resume?.settings ?? initialSettings ?? readRememberedBatchExportSettings(),
  );
  const defaultScopeId = scopeOptions?.[0]?.id ?? 'all';
  const [scopeId, setScopeId] = useState<BatchExportScopeId>(defaultScopeId);

  const folderPending = useRef(false);
  const mounted = useRef(false);
  const [picking, setPicking] = useState(false);
  const [folderError, setFolderError] = useState(false);
  const activeScope = scopeOptions?.find(option => option.id === scopeId) ?? scopeOptions?.[0];
  const activeDocuments = activeScope?.documents ?? documents;
  const activeLabel = activeScope ? scopeLabel(activeScope) : scope;
  const count = activeDocuments.length;
  const canPickFolder = typeof window.showDirectoryPicker === 'function';
  const resumeFolder = resume?.destination === 'folder' && canPickFolder;
  const individual = count <= INDIVIDUAL_BATCH_EXPORT_LIMIT && resume?.destination !== 'zip' && !resumeFolder;
  const appearance = useMemo(() => {
    let kept = 0;
    let needsCheck = 0;
    let withoutOriginal = 0;
    let distinctOriginal = false;
    const unsavedPhotos: LibraryDocumentRef[] = [];
    for (const photo of activeDocuments) {
      if (unsavedPhotoIds?.has(photo.id)) unsavedPhotos.push(photo);
      const state = lookStates.get(photo.id);
      if (state === 'kept') kept += 1;
      if (state === 'needs-check') needsCheck += 1;
      const original = projectExportOriginalHandle(photo);
      if (!original) withoutOriginal += 1;
      else if (photo.source.kind === 'snapshot') distinctOriginal = true;
    }
    return { kept, needsCheck, withoutOriginal, distinctOriginal, unsavedPhotos };
  }, [activeDocuments, lookStates, unsavedPhotoIds]);
  const canChooseSource = !lookName && appearance.distinctOriginal;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (open) {
      setDraft(resume?.settings ?? initialSettings ?? readRememberedBatchExportSettings());
      setScopeId(defaultScopeId);
    }
  }, [defaultScopeId, initialSettings, open, resume]);

  const previewNames = useMemo(
    () => planConfiguredBatchExportNames(activeDocuments, projectName, normalizeBatchExportSettings(draft), resume),
    [activeDocuments, draft, projectName, resume],
  );
  const previewExample = useMemo(() => {
    if (draft.namingPattern === 'sku') {
      const matchedIndex = activeDocuments.findIndex(
        (doc) => Boolean(doc.product?.sku?.trim() || doc.product?.handle?.trim()),
      );
      if (matchedIndex >= 0 && previewNames[matchedIndex]) {
        return previewNames[matchedIndex];
      }
    }
    return previewNames[0];
  }, [activeDocuments, draft.namingPattern, previewNames]);

  const supportsQuality = batchExportFormatSupportsQuality(draft.format);
  const square = draft.longEdgePreset === 'square';
  const losslessWebp = draft.format === 'webp' && draft.quality === MAX_BATCH_EXPORT_QUALITY;
  const lossyWebp = draft.format === 'webp' && !losslessWebp;
  const offerExactWhite = draft.format === 'jpeg' && draft.background !== 'black'
    || lossyWebp && draft.background === 'white';
  const qualityValue = losslessWebp ? EXPORT_CODEC_COPY.losslessQuality : COPY.qualityValue(draft.quality);
  const usesPrefix = batchExportUsesPrefix(draft.namingPattern);

  const submit = (destination: BatchExportDestination) => {
    if (count === 0) return;
    const saved = writeRememberedBatchExportSettings(draft);
    const settings: BatchExportSettings = canChooseSource ? saved : { ...saved, sourceChoice: 'edited' };
    onConfirm({ settings, destination, documents: activeDocuments, scope: activeLabel, names: previewNames });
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
      label: COPY.scopeOption(scopeLabel(option), option.documents.length),
      disabled: option.documents.length === 0,
    })),
    [scopeOptions],
  );

  return (
    <Dialog
      description={COPY.description}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={picking} onClick={onCancel} type="button">
            {COPY.cancel}
          </button>
          {!individual && canPickFolder ? (
            <button className={resumeFolder ? PRIMARY_BUTTON_CLASS : DIALOG_CANCEL_BUTTON_CLASS} disabled={picking || count === 0} onClick={() => void pickFolder()} type="button">
              {COPY.saveToFolder(count)}
            </button>
          ) : null}
          <button
            className={resumeFolder ? DIALOG_CANCEL_BUTTON_CLASS : PRIMARY_BUTTON_CLASS}
            data-batch-export-confirm="true"
            disabled={picking || count === 0}
            onClick={() => submit({ kind: individual ? 'downloads' : 'zip' })}
            type="button"
          >
            {individual ? COPY.confirm(count) : COPY.zip(count)}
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
      title={activeScope ? COPY.projectTitle : lookName ? COPY.lookTitle : COPY.title}
    >
      <div className="mt-3 grid gap-3 text-[12px] text-primary">
        {folderError ? <p role="alert" className="text-secondary">{COPY.folderError}</p> : null}
        {resumeFolder ? <p className="text-[11px] text-secondary">{COPY.resumeFolderHelp}</p> : null}
        {activeScope ? (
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
        ) : (
          <p className="font-medium text-primary" data-batch-export-scope="true">
            {PROJECT_BATCH_EXPORT_COPY.photoScopeCount(activeLabel, count)}
          </p>
        )}
        <p aria-live="polite" className="-mt-1 text-[11px] text-secondary" data-batch-export-appearance="true">
          {COPY.scopeAppearance(appearance.kept, appearance.needsCheck)}
        </p>
        {canChooseSource ? (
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
          </div>
        ) : null}
        {!canChooseSource || draft.sourceChoice === 'edited'
          ? <p className="-mt-1 text-[11px] text-secondary">{COPY.savedAppearanceHelp}</p>
          : appearance.withoutOriginal > 0
            ? <p className="-mt-1 text-[11px] text-secondary">{COPY.originalFallback(appearance.withoutOriginal)}</p>
            : null}
        {appearance.unsavedPhotos.length > 0 && (!canChooseSource || draft.sourceChoice === 'edited') && (
          <div className="rounded border border-border bg-input px-2.5 py-2 text-[11px] text-secondary" aria-live="polite">
            <p className="font-medium text-primary">{COPY.unsavedPhotos(appearance.unsavedPhotos.length)}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4" role="list">
              {appearance.unsavedPhotos.map(photo => <li className="break-words" key={photo.id}>{photo.title}</li>)}
            </ul>
          </div>
        )}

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

        {draft.longEdgePreset === 'custom' || square ? (
          <div className="grid gap-1">
            <label
              className="text-[11px] font-medium text-secondary"
              htmlFor={`${formId}-custom-size`}
            >
              {square ? COPY.squareEdgeLabel : COPY.customLongEdgeLabel}
            </label>
            <input
              aria-describedby={`${formId}-size-help`}
              className={`${FIELD_CLASS} numeric`}
              id={`${formId}-custom-size`}
              max={square ? MAX_BATCH_EXPORT_SQUARE_EDGE_PX : MAX_BATCH_EXPORT_LONG_EDGE_PX}
              min={MIN_BATCH_EXPORT_LONG_EDGE_PX}
              onBlur={(event) => {
                const edge = clampBatchExportLongEdgePx(Number(event.currentTarget.value), square);
                setDraft((current) => ({
                  ...current,
                  customLongEdgePx: edge,
                }));
              }}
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
          <p id={`${formId}-size-help`} className="-mt-1 text-[11px] text-secondary">{square ? COPY.squareHelp : COPY.longEdgeHelp}</p>
        ) : null}

        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-quality`}>
                {COPY.qualityLabel}
              </label>
              {supportsQuality ? (
                <span className="numeric text-[11px] font-medium text-primary">
                  {qualityValue}
                </span>
              ) : null}
            </div>
            {supportsQuality ? (
              <input
                aria-valuetext={qualityValue}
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
            <span className="text-[11px] font-medium text-secondary">{COPY.backgroundLabel}</span>
            <Select
              className={SELECT_CLASS}
              label={COPY.backgroundLabel}
              onChange={value => setDraft(current => ({ ...current, background: value as BatchExportBackground }))}
              options={BACKGROUND_OPTIONS}
              value={draft.background ?? 'auto'}
            />
            <p className="text-[11px] text-secondary">
              {draft.format === 'jpeg' ? COPY.jpegBackgroundHelp : COPY.alphaBackgroundHelp}
            </p>
          </div>
        </div>

        {offerExactWhite ? <div className="-mt-1 text-[11px] leading-4 text-secondary">
          <p>{EXPORT_CODEC_COPY.lossyWhite}</p>
          <button type="button" className="focus-ring min-h-8 rounded text-primary underline underline-offset-2"
            onClick={() => setDraft(current => ({ ...current, format: 'png', background: 'white' }))}>
            {EXPORT_CODEC_COPY.useWhitePng}
          </button>
        </div> : null}
        {lossyWebp && !offerExactWhite ? <div className="-mt-1 text-[11px] leading-4 text-secondary">
          <p>{EXPORT_CODEC_COPY.lossyTones}</p>
          <button type="button" className="focus-ring min-h-8 rounded text-primary underline underline-offset-2"
            onClick={() => setDraft(current => ({ ...current, quality: MAX_BATCH_EXPORT_QUALITY }))}>
            {EXPORT_CODEC_COPY.useLosslessWebp}
          </button>
        </div> : null}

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

        <div className={usesPrefix ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'grid'}>
          {usesPrefix ? (
            <div className="grid gap-1">
              <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-prefix`}>
                {COPY.prefixLabel}
              </label>
              <input
                className={FIELD_CLASS}
                id={`${formId}-prefix`}
                maxLength={64}
                onChange={event => setDraft(current => ({ ...current, customPrefix: event.target.value }))}
                placeholder={COPY.prefixPlaceholder}
                type="text"
                value={draft.customPrefix}
              />
            </div>
          ) : null}
          <div className="grid gap-1">
            <label className="text-[11px] font-medium text-secondary" htmlFor={`${formId}-suffix`}>
              {COPY.suffixLabel}
            </label>
            <input
              className={FIELD_CLASS}
              id={`${formId}-suffix`}
              maxLength={64}
              onChange={event => setDraft(current => ({ ...current, customSuffix: event.target.value }))}
              type="text"
              value={draft.customSuffix ?? ''}
            />
          </div>
        </div>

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
