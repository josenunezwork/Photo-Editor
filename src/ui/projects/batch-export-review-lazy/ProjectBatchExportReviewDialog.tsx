import type { ConfiguredBatchExportInput } from './batchExportDelivery';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EXPORT_CODEC_COPY } from '@/lib/export/exportCodecCopy';

import {
  batchExportConflictPolicy,
  batchExportFormatSupportsQuality,
  INDIVIDUAL_BATCH_EXPORT_LIMIT,
  batchExportUsesPrefix,
  clampBatchExportLongEdgePx,
  clampBatchExportQuality,
  MAX_BATCH_EXPORT_LONG_EDGE_PX,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  MAX_BATCH_EXPORT_QUALITY,
  MAX_BATCH_EXPORT_SQUARE_EDGE_PX,
  MIN_BATCH_EXPORT_LONG_EDGE_PX,
  MIN_BATCH_EXPORT_QUALITY,
  normalizeBatchExportSettings,
  altTextTemplateNeedsLook,
  parseAltTextTemplate,
  renderBatchExportAltText,
  rememberLookExportChoices,
  writeRememberedBatchExportSettings,
  type BatchExportBackground,
  type BatchExportConflictPolicy,
  type BatchExportDestination,
  type BatchExportFormat,
  type BatchExportLongEdgePreset,
  type BatchExportNamingPattern,
  type BatchExportSettings,
  type BatchExportSourceChoice,
} from '@/lib/library/batchExportSettings';
import { startingExportSettings, writeProjectExportSettings, type ChangedPreset } from '@/lib/library/projectExportSettings';
import {
  addBatchExportPreset,
  applyPresetToDraft,
  batchExportPresetsCanSave,
  presetDiffersFromDraft,
  readBatchExportPresets,
  unreadableBatchExportPresets,
  removeBatchExportPreset,
  updateBatchExportPreset,
  writeBatchExportPresets,
  writeRememberedSeveralPresetIds,
  type BatchExportPreset,
} from '@/lib/library/batchExportPresets';
import {
  NAME_TEMPLATE_TOKENS,
  nameTemplateIsConstant,
  parseFolderTemplate,
  parseNameTemplate,
  type NameTemplateToken,
} from '@/lib/library/batchExportNameTemplate';
import type { ExportWrittenNames } from '@/lib/library/exportRecord/exportChanged';
import {
  batchExportFolderTemplateGap,
  batchExportTemplateValueGap,
  type BatchExportFolderTemplateGap,
  type BatchExportNamePlanOptions,
  findBatchExportSkuPositionGaps,
  planConfiguredBatchExportNames,
  type BatchExportNameTokenValues,
  type BatchExportResume,
} from '@/lib/library/batchExportNamePlanner';
import type { BatchExportPlanEntry } from '@/lib/library/batchExport';
import type { ProjectExportActivityDelivery } from '@/lib/library/projectExportActivity';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { NO_PHOTO_DECISIONS, photoStanding } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ChevronRight, Download } from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { useDraftSubmitGuard } from '@/ui/primitives/useDraftSubmitGuard';
import { Select } from '@/ui/primitives/Select';
import { Slider } from '@/ui/primitives/Slider';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { DialogChoiceCards, type DialogChoice } from '@/ui/primitives/dialogChoiceParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import { PROJECT_STATUS_BAND_COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { exportSplit, leftOutPhotoIds } from '@/ui/projects/projectExportPlan';
import { projectExportOriginalSource } from '@/ui/projects/projectEditExport';
import { projectPhotoProductLabel } from '@/ui/projects/projectPhotoCardMeta';
import type { ProjectPhotoLookStatus } from '@/ui/projects/useProjectPhotoLookStates';

import type { BatchExportAuditContext } from './batchExportAudit';
import { plannedBatchExportOutput, summarizeBatchExportOutput } from './batchExportDimensions';
import { batchExportOutputHelp } from './batchExportDimensionsCopy';
import { BATCH_EXPORT_ALT_TEXT_COPY as ALT_COPY, batchExportAltTextTokens, type AltTextToken } from './batchExportAltTextCopy';
import { ExportFileMetadataFields, withExportFileMetadataField } from './ExportFileMetadataFields';
import { BatchExportAiMark } from './BatchExportAiMark';
import { ExportFileSizeField } from './ExportFileSizeField';
import { ExportFolderTemplateField } from './ExportFolderTemplateField';
import { ExportSecondSize } from './ExportSecondSize';
import { ChangedPresetsNote, LastUsedExportOffer } from './ExportStartNotes';
import { projectExportStart } from './projectExportStart';
import { exportEdgeOf, isTwoSizeExport, startingSecondEdge, twoSizePresets, writtenEdge } from './twoSizeExport';
import { ExportSeveralPresets } from './ExportSeveralPresets';
import { MIN_PRESET_BATCH, presetFolderNames, type PresetExportRun } from './exportPresetBatch';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { exportGap, type ExportGap } from './export-record/exportGap';
import { ExportGapLines } from './export-record/ExportGapLines';
import { usePhotosWithNewerResult } from './export-record/newerResults';
import { exportLeftOutText } from './export-record/exportRecordCopy';
import { ReplacedFilesInExport } from './export-record/ReplacedFilesInExport';
import { useReplacedInExport } from './export-record/useReplacedInExport';
import { DANGER_GHOST, GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { useReplaceFilesQuestion } from './ReplaceFilesQuestion';
import { usePickedFolderQuestion } from './PickedFolderQuestion';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Classes and Preview Strip       — Shared classes, icons, and the small photo strip.
//   2. Templates and Starting Settings — Name tokens, folder template problems, and resumed settings.
//   3. Saved Presets                   — The preset row: apply, save, update, and delete.
//   4. Scopes and Request Types        — Which photos an export covers, and the dialog’s inputs.
//   5. Dialog State                    — Scope, presets, names, sizes, and warnings worked out from the draft.
//   6. Submit and Layout               — Destinations, the select options, and the rendered dialog.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Classes and Preview Strip ─────────────────────────────────────────────────────────────────

// dialog-language.md: filled fields (no border, no black well), 11 px section labels, tinted notes.
const FIELD_CLASS = TEXT_FIELD_CLASS.dialog;
/** Radix items cannot carry an empty value, so a prompt row has its own; choosing it does nothing. */
const INSERT_PROMPT = '__insert__';
/** A value no stored preset id can equal: the row is chosen by this, never by a stored id. */
const presetNoneValue = (ids: readonly string[]) => { let value = '__none__'; while (ids.includes(value)) value += '_'; return value; };
const SELECT_CLASS = 'h-8 w-full text-[13px] [@media(pointer:coarse)]:min-h-11';
/** Beside a text field, so the same height as one. */
const INSERT_SELECT_CLASS = 'h-8 shrink-0 [@media(pointer:coarse)]:min-h-11';
const GROUP_CLASS = 'grid gap-2';
const GROUP_LABEL_CLASS = DIALOG_SECTION_LABEL_CLASS;
const FIELD_LABEL_CLASS = 'text-[12px] font-medium text-secondary';
const META_CLASS = 'text-[11px] leading-4 text-muted';
const INLINE_NOTE_CLASS =
  'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary';
const CALLOUT_CLASS =
  'flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-floating border border-hairline bg-control-fill px-3 py-2 text-[11px] leading-4 text-primary';

/**
 * New words for the re-laid Export Photos dialog. They live beside the JSX because batchExportReviewCopy.ts is being
 * edited by another change at the same time; fold them into it afterwards.
 */
export const EXPORT_LAYOUT_COPY = {
  previewLabel: 'Photos in this export',
  formatHints: {
    jpeg: 'Small · no transparency',
    png: 'Exact colors · larger',
    webp: 'Smallest for the web',
  } satisfies Record<BatchExportFormat, string>,
  formatNames: { jpeg: 'JPEG', png: 'PNG', webp: 'WebP' } satisfies Record<BatchExportFormat, string>,
  sizeDetails: 'Size details',
  namingDetails: 'Name details',
} as const;

const PREVIEW_STRIP_MAX = 6;

function ExportPreviewThumb({ photo }: { photo: LibraryDocumentRef }) {
  const source = useLibraryThumbnailSource(photo.thumbnail);
  return (
    <li className="h-10 w-10 shrink-0 overflow-hidden rounded bg-inset shadow-[inset_0_0_0_1px_var(--hairline)]">
      {source ? <img alt={photo.title} className="h-full w-full object-cover" decoding="async" src={source} /> : <span className="sr-only">{photo.title}</span>}
    </li>
  );
}

/** The photos in scope: up to six thumbnails and a "+N" chip for the rest. */
function ExportPreviewStrip({ photos }: { photos: readonly LibraryDocumentRef[] }) {
  if (photos.length === 0) return null;
  const shown = photos.slice(0, PREVIEW_STRIP_MAX);
  const more = photos.length - shown.length;
  return (
    <ul aria-label={EXPORT_LAYOUT_COPY.previewLabel} className="flex min-w-0 items-center gap-2" data-batch-export-preview-strip={photos.length}>
      {shown.map(photo => <ExportPreviewThumb key={photo.id} photo={photo} />)}
      {more > 0 ? (
        <li className="rounded-full bg-control-fill px-2 py-0.5 text-[11px] font-medium tabular-nums text-secondary">
          <span aria-hidden="true">+{more}</span>
          <span className="sr-only">{`and ${more.toString()} more`}</span>
        </li>
      ) : null}
    </ul>
  );
}
const BACKGROUND_OPTIONS = (Object.keys(COPY.backgrounds) as BatchExportBackground[]).map(value => ({
  value, label: COPY.backgrounds[value],
}));

// ── 2. Templates and Starting Settings ───────────────────────────────────────────────────────────

/** Where the export goes; each maps to today's `submit({ kind })` or `pickFolder()`. */
type WhereKind = 'downloads' | 'zip' | 'folder';

/**
 * `{look}`, `{width}` and `{height}` for a name template: the Look of a Look export, and each photo's size from the
 * same arithmetic the export's resize step uses on the stored dimensions. Linked originals' sizes are not known before
 * decoding, so they are left out when the export reads originals.
 */
function nameTokenValuesFor(
  settings: BatchExportSettings,
  savedAppearance: boolean,
  activeDocuments: readonly LibraryDocumentRef[],
  namingUniverse: readonly LibraryDocumentRef[] | undefined,
  lookName: string | undefined,
): BatchExportNameTokenValues {
  const outputSizes = new Map<string, { width: number; height: number }>();
  if (savedAppearance) {
    for (const { id, width, height } of [...(namingUniverse ?? []), ...activeDocuments]) {
      if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) continue;
      const output = plannedBatchExportOutput(width, height, settings);
      outputSizes.set(id, { width: output.width, height: output.height });
    }
  }
  return { ...(lookName ? { look: lookName } : {}), outputSizes };
}

/** The subfolder pattern's refusal in words, or null; an empty field is no pattern. */
function folderTemplateProblemFor(
  text: string | undefined,
  gap: BatchExportFolderTemplateGap | null,
): string | null {
  if ((text ?? '').trim().length === 0) return null;
  const parsed = parseFolderTemplate(text ?? '');
  if (!parsed.ok) return COPY.folderTemplate.problem(parsed.error);
  if (gap?.kind === 'look') return COPY.template.noLook;
  if (gap?.kind === 'empty') return COPY.folderTemplate.emptyFolder(gap.title);
  return null;
}

/** This project's remembered several-preset ticks, and what is different about those presets since its last export. */
function rememberedSeveral(projectId: string | undefined): { readonly ids: string[]; readonly changed: readonly ChangedPreset[] } {
  const start = projectId ? projectExportStart(projectId) : null;
  return { ids: start?.presets.map(preset => preset.id) ?? [], changed: start?.changed ?? [] };
}

/**
 * The presets a several-preset export ran with that still exist, in the preset list's order, and the names of any
 * deleted since. Fewer than two left finishes as one export, as a record without presets does.
 */
function resumedSeveralPresets(resume: BatchExportResume | undefined): { readonly ids: string[]; readonly gone: string[] } | null {
  if (!resume?.presets?.length || isTwoSizeExport(resume)) return null;
  const saved = readBatchExportPresets();
  const savedIds = new Set(saved.map(preset => preset.id));
  const recorded = new Set(resume.presets.map(preset => preset.id));
  const ids = saved.filter(preset => recorded.has(preset.id)).map(preset => preset.id);
  return {
    ids: ids.length >= MIN_PRESET_BATCH ? ids : [],
    gone: resume.presets.filter(preset => !savedIds.has(preset.id)).map(preset => preset.name),
  };
}

/** Replacing files is chosen for each export, so a resumed or supplied start never opens on it. */
function startingSettings(
  resume: BatchExportResume | undefined,
  initial: BatchExportSettings | undefined,
  projectId: string | undefined,
  interruptedDestination?: ProjectExportActivityDelivery,
): BatchExportSettings {
  const settings = resume?.settings ?? initial ?? startingExportSettings(projectId);
  const base = settings.conflictPolicy === 'replace'
    ? (({ conflictPolicy: _replace, ...rest }) => rest)(settings)
    : settings;
  // Finishing a broken folder export opens on "Skip it" so photos already on disk are not duplicated as "(2)".
  if (interruptedDestination === 'folder' && !resume?.settings?.conflictPolicy) {
    return { ...base, conflictPolicy: 'skip' };
  }
  return base;
}

// ── 3. Saved Presets ─────────────────────────────────────────────────────────────────────────────

/** Named export set-ups, kept on this device. Choosing one fills the settings; where and how to handle clashes stay as they are. */
function ExportPresetRow({ draft, onApply, onPresetsChange, showSaveLink, disabled = false }: {
  readonly draft: BatchExportSettings;
  /** Whether this row ends in the "Save as preset…" link, which opens the name field below. */
  readonly showSaveLink: boolean;
  /** True while a folder is being picked. */
  readonly disabled?: boolean;
  readonly onApply: (preset: BatchExportPreset) => void;
  /** Every save, update and delete, after storage is written, so the dialog's ticked presets follow the list. */
  readonly onPresetsChange: (next: readonly BatchExportPreset[]) => void;
}) {
  const id = useId();
  const [presets, setPresets] = useState<BatchExportPreset[]>(() => readBatchExportPresets());
  const [unreadablePresets] = useState(() => unreadableBatchExportPresets());
  const [canSave] = useState(() => batchExportPresetsCanSave());
  const [chosenId, setChosenId] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  // The id being confirmed, not a flag: the confirm only counts while that preset is still the chosen one.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const chosen = presets.find(preset => preset.id === chosenId) ?? null;
  const confirmingDelete = chosen !== null && confirmingId === chosen.id;
  const selectRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const saveLinkRef = useRef<HTMLButtonElement>(null);
  // Keeping the preset brings the Delete button back; focus returns to it once it is mounted.
  const refocusDelete = useRef(false);
  useLayoutEffect(() => {
    if (!refocusDelete.current || confirmingDelete) return;
    refocusDelete.current = false;
    deleteRef.current?.focus();
  }, [confirmingDelete]);
  const changed = chosen ? presetDiffersFromDraft(chosen, draft) : false;
  if (!canSave && presets.length === 0) return null;

  // Each change starts from the list as it is stored now: another window may have saved a preset since this one opened.
  const commit = (next: BatchExportPreset[]) => { setPresets(next); writeBatchExportPresets(next); onPresetsChange(next); };
  const trySave = () => {
    const added = addBatchExportPreset(readBatchExportPresets(), name, draft);
    if (!added.ok) { setProblem(COPY.presets.problems[added.problem]); return; }
    commit(added.presets);
    setChosenId(added.preset.id);
    setNaming(false); setName(''); setProblem(null); setStatus(null); setConfirmingId(null);
    // The name field goes; the picker now shows the preset it made.
    selectRef.current?.focus();
  };
  const cancelNaming = () => { setNaming(false); setProblem(null); (saveLinkRef.current ?? selectRef.current)?.focus(); };
  const cancelDelete = () => { setConfirmingId(null); refocusDelete.current = true; };
  const confirmDelete = () => {
    if (!chosen) return;
    commit(removeBatchExportPreset(readBatchExportPresets(), chosen.id));
    setChosenId(''); setConfirmingId(null);
    setStatus(COPY.presets.deleted(chosen.name));
    selectRef.current?.focus();
  };
  const noneValue = presetNoneValue(presets.map(preset => preset.id));
  return (
    <div className="grid gap-1.5" data-batch-export-presets="true">
      {/* Choosing and saving share the first row; what acts on the chosen preset sits under the picker, so Delete is never beside Save. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
        <span className={FIELD_LABEL_CLASS}>{COPY.presets.label}</span>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <Select
            className="min-w-36 max-w-56"
            label={COPY.presets.label}
            onChange={(value) => {
              const next = presets.find(preset => preset.id === value);
              setChosenId(next?.id ?? ''); setConfirmingId(null); setStatus(null);
              if (next) onApply(next);
            }}
            options={[
              { value: noneValue, label: COPY.presets.none },
              ...presets.map(preset => ({ value: preset.id, label: preset.id === chosenId && changed ? COPY.presets.changed(preset.name) : preset.name })),
            ]}
            triggerRef={selectRef}
            value={chosen ? chosen.id : noneValue}
          />
          {showSaveLink && canSave ? (
            <button className={`${GHOST} ml-auto`} data-batch-export-save-preset="true" disabled={disabled}
              onClick={() => { setNaming(true); setProblem(null); setStatus(null); }} ref={saveLinkRef} type="button">
              {COPY.presets.save}
            </button>
          ) : null}
        </div>
        {unreadablePresets > 0 ? <p className={`${META_CLASS} col-span-2`} role="status">{COPY.presets.unreadable(unreadablePresets)}</p> : null}
        {chosen && ((canSave && changed) || !confirmingDelete) ? <div className="col-start-2 flex items-center gap-2" data-batch-export-preset-actions="true">
          {/* Update appears only once the chosen preset differs from the settings; it writes only when clicked. */}
          {canSave && changed ? (
            <button
              aria-label={COPY.presets.updateLabel(chosen.name)}
              className={SECONDARY}
              onClick={() => {
                commit(updateBatchExportPreset(readBatchExportPresets(), chosen.id, draft)); setStatus(null);
                // Updating removes this button; the picker beside it keeps the focus.
                selectRef.current?.focus();
              }}
              type="button"
            >
              {COPY.presets.update}
            </button>
          ) : null}
          {!confirmingDelete ? (
            <button
              aria-label={COPY.presets.deleteLabel(chosen.name)}
              className={DANGER_GHOST}
              onClick={() => { setConfirmingId(chosen.id); setStatus(null); }}
              ref={deleteRef}
              type="button"
            >
              {COPY.presets.delete}
            </button>
          ) : null}
        </div> : null}
      </div>
      {chosen && confirmingDelete ? (
        <div
          className="flex flex-wrap items-center gap-2"
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelDelete(); }
          }}
        >
          <p className={META_CLASS} id={`${id}-delete-body`}>{COPY.presets.deleteConfirmBody(chosen.name)}</p>
          <button className={GHOST} onClick={cancelDelete} type="button">{COPY.presets.deleteCancel}</button>
          <button
            aria-describedby={`${id}-delete-body`}
            aria-label={COPY.presets.deleteConfirmLabel(chosen.name)}
            autoFocus
            className={DANGER_GHOST}
            onClick={confirmDelete}
            type="button"
          >
            {COPY.presets.deleteConfirm}
          </button>
        </div>
      ) : null}
      {status ? <p className={META_CLASS} role="status">{status}</p> : null}
      {naming ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-describedby={problem ? `${id}-problem` : undefined}
            aria-invalid={problem ? true : undefined}
            aria-label={COPY.presets.nameLabel}
            autoFocus
            className={`${FIELD_CLASS} !w-auto min-w-48`}
            onChange={(event) => { setName(event.target.value); setProblem(null); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); trySave(); }
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelNaming(); }
            }}
            value={name}
          />
          <button className={SECONDARY} onClick={trySave} type="button">{COPY.presets.nameSave}</button>
          <button className={GHOST} onClick={cancelNaming} type="button">{COPY.presets.nameCancel}</button>
          {problem ? <p className={META_CLASS} id={`${id}-problem`} role="alert">{problem}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

// ── 4. Scopes and Request Types ──────────────────────────────────────────────────────────────────

export type BatchExportScopeId = keyof typeof PROJECT_BATCH_EXPORT_COPY.photoScopes;

export interface BatchExportScopeOption {
  readonly id: BatchExportScopeId;
  readonly documents: readonly LibraryDocumentRef[];
  readonly label?: string;
}

function scopeLabel(option: BatchExportScopeOption): string {
  return option.label ?? PROJECT_BATCH_EXPORT_COPY.photoScopes[option.id];
}

/** What the person reads. The record of an export keeps the choice's own name (`scopeLabel`). */
const shownScopeLabel = (option: BatchExportScopeOption) => option.id === 'kept' && !option.label ? COPY.withLook : scopeLabel(option);

const isRejected = (ref: LibraryDocumentRef) => (ref as LibraryDocumentRef & { readonly flag?: unknown }).flag === 'reject';

/** Adds "All except rejects" right after All when All holds both rejects and other photos. */
function withRejectsLeftOut(
  scopeOptions: readonly BatchExportScopeOption[] | undefined,
): readonly BatchExportScopeOption[] | undefined {
  const index = scopeOptions?.findIndex(option => option.id === 'all') ?? -1;
  if (!scopeOptions || index < 0) return scopeOptions;
  const all = scopeOptions[index]!.documents;
  const kept = all.filter(ref => !isRejected(ref));
  if (kept.length === 0 || kept.length === all.length) return scopeOptions;
  return [...scopeOptions.slice(0, index + 1), { id: 'except-rejects', documents: kept }, ...scopeOptions.slice(index + 1)];
}

function suggestedScope(
  scopeOptions: readonly BatchExportScopeOption[] | undefined,
  hasLookReview: boolean,
  lookStatus: ProjectPhotoLookStatus,
): BatchExportScopeId {
  const suggested = suggestedScopeBeforeRejects(scopeOptions, hasLookReview, lookStatus);
  // After a cull, All would send the rejects too; leave them out unless the person picks All.
  return suggested === 'all' && scopeOptions?.some(option => option.id === 'except-rejects') ? 'except-rejects' : suggested;
}

function suggestedScopeBeforeRejects(
  scopeOptions: readonly BatchExportScopeOption[] | undefined,
  hasLookReview: boolean,
  lookStatus: ProjectPhotoLookStatus,
): BatchExportScopeId {
  const first = scopeOptions?.[0];
  if (!first) return 'all';
  // The delivery receipt bar asked for exactly the changed photos.
  if (first.id === 'changed') return first.id;
  const finished = scopeOptions?.find(option => option.id === 'edited-kept');
  if (!finished) return first.id;
  if (lookStatus !== 'ready' || (hasLookReview && finished.documents.length === 0)) return finished.id;
  return first.id === 'all' && hasLookReview && finished.documents.length < first.documents.length
    ? finished.id : first.id;
}

/**
 * The scope the sheet opens on: the suggestion, or when that holds no photos the first narrower scope that does.
 * Every photo is the last resort, and the caller says so in words beside the menu.
 */
function openingScope(
  scopeOptions: readonly BatchExportScopeOption[] | undefined,
  suggested: BatchExportScopeId,
): BatchExportScopeId {
  if (!scopeOptions || scopeOptions.find(option => option.id === suggested)?.documents.length) return suggested;
  const filled = scopeOptions.filter(option => option.documents.length > 0);
  const narrower = filled.find(option => option.id !== 'all' && option.id !== 'except-rejects');
  return (narrower ?? filled.find(option => option.id === 'except-rejects') ?? filled[0])?.id ?? suggested;
}

export interface ConfirmedBatchExportReview {
  readonly settings: BatchExportSettings;
  readonly destination: BatchExportDestination;
  readonly documents: readonly LibraryDocumentRef[];
  readonly scope: string;
  readonly keptOnly?: true;
  readonly names: readonly BatchExportPlanEntry[];
  readonly auditContext?: BatchExportAuditContext;
  /** The Look name of a Look export, for `{look}` in the alt text; absent for other exports. */
  readonly look?: string;
  /** Two or more ticked presets: the export runs once per preset, each into its own folder. */
  readonly presetRuns?: readonly PresetExportRun[];
  /** What the sheet said stays behind ("4 left out: still need you"), repeated on the export's receipt. */
  readonly leftOut?: string;
  /** A destinations export's own record of its parts; it tells the outcome itself, so no summary message is shown. */
  readonly parts?: Pick<ConfiguredBatchExportInput, 'onPartDelivered' | 'onPartsSettled'>;
}

export interface BatchExportReviewRequest {
  readonly documents: readonly LibraryDocumentRef[];
  readonly namingUniverse?: readonly LibraryDocumentRef[];
  /** Project photos whose file is on another device: never exportable or named, only counted as left out. */
  readonly elsewhere?: readonly LibraryDocumentRef[];
  readonly scope: string;
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly lookStatus?: ProjectPhotoLookStatus;
  /**
   * Photos the person fixed themselves (the on-device Fix ledger). The kept-look export offers them beside the kept
   * photos, on by default; absent or empty, the export is unchanged.
   */
  readonly fixedPhotoIds?: ReadonlySet<string>;
  /** The kind of each fix, for the audit CSV's Look state and Resolution columns. */
  readonly fixKinds?: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly hasLookReview?: boolean;
  readonly unsavedPhotoIds?: ReadonlySet<string>;
  readonly scopeOptions?: readonly BatchExportScopeOption[];
  readonly keptOnly?: true;
  readonly initialSettings?: BatchExportSettings;
  readonly lookName?: string;
  readonly resume?: BatchExportResume;
  /** Destination of an interrupted export being finished; a folder destination opens on Folder… with "Skip it". */
  readonly interruptedDestination?: ProjectExportActivityDelivery;
  /** Each photo's last written file names from the export record, reused per size on Export Changed. */
  readonly lastExportedNames?: ExportWrittenNames;
}

interface FolderPlan {
  readonly documents: readonly LibraryDocumentRef[];
  readonly names: readonly BatchExportPlanEntry[];
  readonly presetRuns: readonly PresetExportRun[] | undefined;
  /** Why the names cannot be made, in words. */
  readonly problem: string | null;
}

export interface ProjectBatchExportReviewDialogProps extends BatchExportReviewRequest {
  readonly open: boolean;
  readonly projectName: string;
  /** The project whose several-preset choice is remembered; without it nothing is read or remembered. */
  readonly projectId?: string;
  readonly onConfirm: (review: ConfirmedBatchExportReview) => void;
  readonly onCancel: () => void;
}

// ── 5. Dialog State ──────────────────────────────────────────────────────────────────────────────

export function ProjectBatchExportReviewDialog({
  open,
  projectName,
  projectId,
  documents,
  namingUniverse,
  elsewhere,
  scope,
  lookStates,
  lookStatus: suppliedLookStatus,
  fixedPhotoIds,
  fixKinds,
  hasLookReview = false,
  unsavedPhotoIds,
  scopeOptions: suppliedScopeOptions,
  keptOnly,
  initialSettings,
  lookName,
  resume,
  interruptedDestination,
  lastExportedNames,
  onConfirm,
  onCancel,
}: ProjectBatchExportReviewDialogProps) {
  const formId = useId();
  const scopeOptions = useMemo(() => withRejectsLeftOut(suppliedScopeOptions), [suppliedScopeOptions]);
  const lookStatus = suppliedLookStatus ?? 'ready';
  const [draft, setDraft] = useState<BatchExportSettings>(() =>
    startingSettings(resume, initialSettings, projectId, interruptedDestination),
  );
  const [conflictTouched, setConflictTouched] = useState(false);
  const [chosenScopeId, setScopeId] = useState<BatchExportScopeId | null>(null);
  const [includeFixed, setIncludeFixed] = useState(true);
  // Photos the person left out of this export, with the scope they were left out of: the set counts only while that
  // scope is the active one, so choosing another scope can never carry it along and quietly drop photos there.
  const [leftOutChoice, setLeftOutChoice] = useState<{ readonly scopeId: BatchExportScopeId | undefined; readonly ids: ReadonlySet<string> } | null>(null);
  const reviewPending = useMemo(() => hasLookReview || [...lookStates.values()].some(state =>
    state === 'needs-check' || state === 'ready'), [hasLookReview, lookStates]);
  const finishedPhotos = scopeOptions?.find(option => option.id === 'edited-kept')?.documents;
  const checkingLookStatus = finishedPhotos !== undefined && lookStatus !== 'ready';
  const noFinishedPhotos = finishedPhotos?.length === 0 && reviewPending;
  const suggestedScopeId = suggestedScope(scopeOptions, reviewPending, lookStatus);
  // Once the suggestion has held photos in this opening it stays put: were its last photo to stop being kept while the
  // sheet is open, moving on would put every photo behind a button the person is about to press.
  const [suggestionFilled, setSuggestionFilled] = useState(false);
  const suggestionHasPhotos = lookStatus === 'ready' && Boolean(scopeOptions?.find(option => option.id === suggestedScopeId)?.documents.length);
  useEffect(() => { setSuggestionFilled(filled => open && (filled || suggestionHasPhotos)); }, [open, suggestionHasPhotos]);
  const defaultScopeId = lookStatus === 'ready' && !suggestionFilled ? openingScope(scopeOptions, suggestedScopeId) : suggestedScopeId;
  const scopeId = keptOnly ? 'kept' : chosenScopeId ?? defaultScopeId;
  const keptScope = useMemo<BatchExportScopeOption>(() => {
    const shown = scopeOptions?.find(option => option.id === 'shown');
    const all = scopeOptions?.find(option => option.id === 'all');
    const candidates = keptOnly ? documents : shown?.documents ?? all?.documents ?? [];
    const kept = lookStatus === 'ready' ? candidates.filter(photo => lookStates.get(photo.id) === 'kept') : [];
    return { id: 'kept', documents: kept };
  }, [documents, keptOnly, scopeOptions, lookStates, lookStatus]);
  const latestKeptScope = useRef(keptScope);
  useLayoutEffect(() => { latestKeptScope.current = keptScope; }, [keptScope]);

  const folderPending = useRef(false);
  const mounted = useRef(false);
  const [folderPick, setFolderPick] = useState<{ scope: BatchExportScopeOption | undefined; gap: ExportGap } | null>(null);
  const picking = folderPick !== null;
  const replaceFiles = useReplaceFilesQuestion();
  const pickedFolder = usePickedFolderQuestion();
  const [folderError, setFolderError] = useState<string | null>(null);
  const [whereChoice, setWhereChoice] = useState<WhereKind | null>(null);
  const lookOnlyMode = Boolean(lookName) && !scopeOptions?.length;
  // Probing storage writes a test key, so only the screens that show presets ask.
  const resumedSeveral = useMemo(() => resumedSeveralPresets(resume), [resume]);
  // The saved presets the several-preset plan reads: refreshed on opening and by every save, update and delete in the
  // preset row, which also drops ticks for presets no longer saved.
  const [savedPresets, setSavedPresets] = useState<readonly BatchExportPreset[]>(() => readBatchExportPresets());
  const [severalIds, setSeveralIds] = useState<string[]>(() =>
    lookOnlyMode ? [] : resume ? (resumedSeveral?.ids ?? []) : rememberedSeveral(projectId).ids,
  );
  const [changedPresets, setChangedPresets] = useState<readonly ChangedPreset[]>(() => lookOnlyMode || resume ? [] : rememberedSeveral(projectId).changed);
  const [typedSecondEdge, setSecondEdge] = useState<number | null>(() => startingSecondEdge(resume, projectId));
  const secondEdge = typedSecondEdge === null ? null : writtenEdge(typedSecondEdge, draft);
  const presetsChanged = useCallback((next: readonly BatchExportPreset[]) => {
    const saved = new Set(next.map(preset => preset.id));
    setSeveralIds(current => current.every(presetId => saved.has(presetId)) ? current : current.filter(presetId => saved.has(presetId)));
    setSavedPresets(next);
  }, []);
  const selectedScope = scopeId === 'kept' ? keptScope : scopeOptions?.find(option => option.id === scopeId);
  const activeScope = folderPick?.scope ?? selectedScope ?? scopeOptions?.find(option => option.id === defaultScopeId);
  const keptRoute = keptOnly === true || lookOnlyMode;
  const scopeDocuments = activeScope?.documents ?? documents;
  // Fixed photos join only the kept-look export, after its own photos, so a project without fixes exports as before.
  const fixedExtras = useMemo(() => {
    if (!keptRoute || lookStatus !== 'ready' || !fixedPhotoIds?.size) return [];
    const included = new Set(scopeDocuments.map(photo => photo.id));
    return (namingUniverse ?? documents).filter(photo => fixedPhotoIds.has(photo.id) && !included.has(photo.id)
      && lookStates.get(photo.id) !== 'kept');
  }, [documents, fixedPhotoIds, keptRoute, lookStates, lookStatus, namingUniverse, scopeDocuments]);
  const leftOutIds = leftOutChoice && leftOutChoice.scopeId === activeScope?.id ? leftOutChoice.ids : null;
  // The one list every later step reads (names, sizes, the audit's selected ids, the confirmed review), so photos left
  // out are gone from all of them at once and file numbering has no holes.
  const activeDocuments = useMemo(() => {
    const chosen = includeFixed && fixedExtras.length ? [...scopeDocuments, ...fixedExtras] : scopeDocuments;
    return leftOutIds?.size ? chosen.filter(photo => !leftOutIds.has(photo.id)) : chosen;
  }, [fixedExtras, includeFixed, leftOutIds, scopeDocuments]);
  const activeLabel = !keptOnly && activeScope ? scopeLabel(activeScope) : scope;
  const count = activeDocuments.length;
  const fixedCount = includeFixed ? fixedExtras.filter(photo => !leftOutIds?.has(photo.id)).length : 0;
  const shownLabel = lookName && scope === PROJECT_BATCH_EXPORT_COPY.lookScope(lookName) ? COPY.withNamedLook(lookName, fixedCount)
    : scope === PROJECT_BATCH_EXPORT_COPY.retryKeptScope ? COPY.remainingWithLook : activeLabel;
  const choseBroaderScope = chosenScopeId === activeScope?.id
    && chosenScopeId !== 'edited-kept' && chosenScopeId !== 'kept';
  const usesTemplate = draft.namingPattern === 'template';
  // A subfolder pattern puts files in folders, which only a folder or a ZIP can hold.
  const usesFolderTemplate = (draft.folderTemplate ?? '').trim().length > 0;
  const templateParse = useMemo(
    () => usesTemplate ? parseNameTemplate(draft.nameTemplate ?? '') : null,
    [draft.nameTemplate, usesTemplate],
  );
  const canPickFolder = typeof window.showDirectoryPicker === 'function';
  const resumeFolder = (resume?.destination === 'folder' || interruptedDestination === 'folder') && canPickFolder;
  const individual = count <= INDIVIDUAL_BATCH_EXPORT_LIMIT
    && resume?.destination !== 'zip' && interruptedDestination !== 'zip' && !resumeFolder;
  // The same defaults the separate buttons had; a choice that stops being possible falls back to them.
  const defaultWhere: WhereKind = resumeFolder ? 'folder' : individual ? 'downloads' : 'zip';
  // Several presets write one folder each, so they need a folder or a ZIP; downloads fall back to the ZIP.
  const severalActive = severalIds.length >= MIN_PRESET_BATCH && !lookOnlyMode && (!resume || Boolean(resumedSeveral?.ids.length));
  const twoSizes = secondEdge !== null && !severalActive && !lookOnlyMode;
  const needsFolders = severalActive || twoSizes || usesFolderTemplate;
  const fallbackWhere: WhereKind = needsFolders && defaultWhere === 'downloads' ? 'zip' : defaultWhere;
  const where: WhereKind = whereChoice === 'downloads' && (!individual || needsFolders) || whereChoice === 'folder' && !canPickFolder
    ? fallbackWhere : whereChoice ?? fallbackWhere;
  // Every valid fix settles its photo, as on the status band, whichever of the two fix inputs the caller passed.
  const settledIds = useMemo(() => fixKinds?.size ? new Set([...(fixedPhotoIds ?? []), ...fixKinds.keys()]) : fixedPhotoIds, [fixKinds, fixedPhotoIds]);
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
      if (state === 'needs-check' && !settledIds?.has(photo.id)) needsCheck += 1;
      const original = projectExportOriginalSource(photo);
      if (!original) withoutOriginal += 1;
      else if (photo.source.kind === 'snapshot') distinctOriginal = true;
    }
    return { kept, needsCheck, withoutOriginal, distinctOriginal, unsavedPhotos };
  }, [activeDocuments, lookStates, settledIds, unsavedPhotoIds]);
  const canChooseSource = !lookName && activeScope?.id !== 'kept' && appearance.distinctOriginal;
  const usesSavedAppearance = !canChooseSource || draft.sourceChoice === 'edited';
  const replacedFiles = useReplacedInExport(activeDocuments, !usesSavedAppearance);
  const goingOut = count - replacedFiles.leftOut.length;
  const showDimensions = draft.longEdgePreset === 'full' && usesSavedAppearance;
  const dimensionBuckets = useMemo(() => {
    const buckets = new Map<string, { width: number; height: number; count: number }>();
    if (showDimensions) {
      for (const { width, height } of activeDocuments) {
        const key = `${width}:${height}`;
        const bucket = buckets.get(key);
        if (bucket) bucket.count += 1;
        else buckets.set(key, { width, height, count: 1 });
      }
    }
    return [...buckets.values()].sort((left, right) => right.count - left.count);
  }, [activeDocuments, showDimensions]);
  const mixedDimensions = dimensionBuckets.length > 1 ? COPY.mixedDimensions(dimensionBuckets) : null;
  const outputSummary = useMemo(() => draft.longEdgePreset === 'full' ? null
    : summarizeBatchExportOutput(activeDocuments, draft, { originalsUnknown: !usesSavedAppearance }),
  [activeDocuments, draft, usesSavedAppearance]);
  // Two square sizes carry enlargeToSquare to both folders, so the toggle summarizes the larger square.
  const enlargeSummary = useMemo(() => {
    if (draft.canvas || draft.longEdgePreset !== 'square' || !outputSummary) return null;
    if (!twoSizes || secondEdge === null || outputSummary.target === null || secondEdge <= outputSummary.target) {
      return outputSummary;
    }
    return summarizeBatchExportOutput(
      activeDocuments,
      { ...draft, customLongEdgePx: secondEdge },
      { originalsUnknown: !usesSavedAppearance },
    );
  }, [activeDocuments, draft, outputSummary, secondEdge, twoSizes, usesSavedAppearance]);
  // What this export leaves behind and what it would send out unfinished, by look state alone. The project is the
  // naming universe; a photo in the export that it does not list is added so its name can be shown.
  const newerResultIds = usePhotosWithNewerResult(projectId, open);
  const gap = useMemo<ExportGap>(() => {
    const project = namingUniverse ?? scopeOptions?.find(option => option.id === 'all')?.documents ?? documents;
    const listed = new Set(project.map(photo => photo.id));
    const strays = activeDocuments.filter(photo => !listed.has(photo.id));
    // An export of only what changed or what remains after an interruption leaves the rest because the last export has it.
    const changedOnly = activeScope?.id === 'changed' || (interruptedDestination !== undefined && !scopeOptions?.length)
      ? new Set(scopeDocuments.map(photo => photo.id)) : null;
    return exportGap({
      elsewhere, ...(changedOnly ? { unchangedIds: new Set(project.filter(photo => !changedOnly.has(photo.id)).map(photo => photo.id)) } : {}),
      universe: strays.length ? [...project, ...strays] : project, included: activeDocuments, lookStates, fixedPhotoIds: settledIds,
      ...(fixKinds?.size ? { leftOutIds: leftOutPhotoIds(fixKinds) } : {}),
      newerResultIds, lookStatusReady: lookStatus === 'ready',
    });
  }, [activeDocuments, activeScope?.id, documents, elsewhere, fixKinds, interruptedDestination, lookStates, lookStatus, namingUniverse, newerResultIds, scopeDocuments, scopeOptions, settledIds]);
  // Nothing is said until the look states are known. "Not finished" is left unsaid where it would be false: a Look
  // export's photos were settled where it was asked for (kept, or decided in Review, and its caller refuses a
  // narrowed list), and linked originals go out without any look.
  const drawnGap = useMemo<ExportGap>(() => lookStatus !== 'ready' ? { notInExport: [], unfinishedInExport: [], earlierLookInExport: [] }
    : !usesSavedAppearance ? { notInExport: gap.notInExport, unfinishedInExport: [], earlierLookInExport: [] }
      : lookOnlyMode ? { ...gap, unfinishedInExport: [] } : gap,
  [gap, lookOnlyMode, lookStatus, usesSavedAppearance]);
  // Like the scope, what the sheet says about the export stays as it was at the click a folder pick will submit.
  const shownGap = folderPick?.gap ?? drawnGap;
  const leaveOut = (ids: readonly string[]) => {
    if (folderPending.current) return;
    const gone = new Set(ids);
    const rest = activeDocuments.filter(photo => !gone.has(photo.id));
    // The Kept scope is the same export under its own name only when it holds exactly the photos that stay, in order.
    const keptScopeIsRest = (activeScope?.id === 'all' || activeScope?.id === 'shown' || activeScope?.id === 'except-rejects')
      && keptScope.documents.length > 0 && keptScope.documents.length === rest.length
      && keptScope.documents.every((photo, index) => photo.id === rest[index]!.id);
    if (keptScopeIsRest) {
      setLeftOutChoice(null);
      setScopeId('kept');
    } else {
      setLeftOutChoice({ scopeId: activeScope?.id, ids: new Set([...(leftOutIds ?? []), ...ids]) });
    }
  };
  // With a scope menu the line under it says the whole export; otherwise the count is already beside the scope's name.
  const summaryCount = scopeOptions?.length && lookStatus === 'ready' ? count : 0;
  // Said only when an original the person chose goes out: those are not results, and nothing else on the sheet says so.
  const split = useMemo(() => {
    const decisions = { lookStates, fixKinds: fixKinds ?? NO_PHOTO_DECISIONS.fixKinds };
    return usesSavedAppearance && activeDocuments.some(photo => photoStanding(photo.id, decisions) === 'original')
      ? PROJECT_STATUS_BAND_COPY.exportSplit(exportSplit(activeDocuments, decisions)) : null;
  }, [activeDocuments, fixKinds, lookStates, usesSavedAppearance]);
  const scopeNotice = checkingLookStatus ? COPY.lookStatus[lookStatus]
    : noFinishedPhotos && count === 0 ? COPY.noFinishedPhotos
      // "38 photos with a look" beside "38 photos" would only repeat the count.
      : appearance.kept + appearance.needsCheck > 0 && !(summaryCount > 0 && (appearance.kept === count || (split && appearance.needsCheck === 0))) ? COPY.scopeAppearance(appearance.kept, appearance.needsCheck) : '';
  const savedLine = usesSavedAppearance ? COPY.savedAppearanceHelp
    : appearance.withoutOriginal > 0 ? COPY.originalFallback(appearance.withoutOriginal) : '';
  const showScopeNotice = checkingLookStatus || (noFinishedPhotos && count === 0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (open) {
      setDraft(startingSettings(resume, initialSettings, projectId, interruptedDestination));
      setConflictTouched(false);
      const saved = readBatchExportPresets();
      setSavedPresets(saved);
      const several = rememberedSeveral(projectId);
      setSeveralIds(lookOnlyMode ? [] : resume ? (resumedSeveral?.ids ?? []) : several.ids);
      setChangedPresets(lookOnlyMode || resume ? [] : several.changed);
      setSecondEdge(startingSecondEdge(resume, projectId));
    }
  }, [initialSettings, interruptedDestination, lookOnlyMode, open, projectId, resume, resumedSeveral]);

  // Any change of scope, chosen or suggested, forgets the photos left out of the scope before it.
  const activeScopeId = activeScope?.id;
  useEffect(() => {
    setLeftOutChoice(current => current && current.scopeId !== activeScopeId ? null : current);
  }, [activeScopeId]);

  useEffect(() => {
    if (!open) {
      setScopeId(null);
      setLeftOutChoice(null);
      setIncludeFixed(true);
      setWhereChoice(null);
      setSeveralIds([]);
      setSecondEdge(null);
    }
  }, [open]);

  const namingSettings = useMemo(() => normalizeBatchExportSettings(draft), [draft]);
  const nameTokenValues = useMemo<BatchExportNameTokenValues | undefined>(
    () => usesTemplate || usesFolderTemplate
      ? nameTokenValuesFor(namingSettings, usesSavedAppearance, activeDocuments, namingUniverse, lookName) : undefined,
    [activeDocuments, namingSettings, lookName, namingUniverse, usesFolderTemplate, usesSavedAppearance, usesTemplate],
  );
  const folderTemplateProblem = useMemo(
    () => folderTemplateProblemFor(draft.folderTemplate, usesFolderTemplate
      ? batchExportFolderTemplateGap(activeDocuments, projectName, namingSettings, nameTokenValues) : null),
    [activeDocuments, draft.folderTemplate, namingSettings, nameTokenValues, projectName, usesFolderTemplate],
  );
  const templateGap = useMemo(
    () => templateParse?.ok ? batchExportTemplateValueGap(activeDocuments, namingSettings, nameTokenValues) : null,
    [activeDocuments, namingSettings, nameTokenValues, templateParse],
  );
  const templateProblem = templateParse && !templateParse.ok ? COPY.template.problem(templateParse.error)
    : templateGap?.kind === 'look' ? COPY.template.noLook
      : templateGap?.kind === 'size' ? (usesSavedAppearance ? COPY.template.sizesUnknown(templateGap.count) : COPY.template.originalSizesUnknown)
        : null;
  // An empty alt-text field means no column; text that does not parse stops the export like a bad name pattern.
  const usesAltText = draft.includeExportListCsv === true && (draft.altTextTemplate ?? '').trim().length > 0;
  const altTextParse = useMemo(
    () => usesAltText ? parseAltTextTemplate(draft.altTextTemplate ?? '') : null,
    [draft.altTextTemplate, usesAltText],
  );
  // `{look}` needs a Look, as in the name pattern; refused with the name pattern's reason rather than rendered empty.
  const altTextLook = lookName?.trim() || undefined;
  const altTextProblem = altTextParse && !altTextParse.ok ? ALT_COPY.problem(altTextParse.error)
    : altTextParse?.ok && altTextTemplateNeedsLook(altTextParse.parts, altTextLook) ? COPY.template.noLook
      : null;
  const altTextTokens = batchExportAltTextTokens(altTextLook !== undefined);
  const [fileSizeInvalid, setFileSizeInvalid] = useState(false);
  const [editPresetOpen, setEditPresetOpen] = useState(false);
  useEffect(() => {
    if (!open || !severalActive) setEditPresetOpen(false);
  }, [open, severalActive]);
  const showSingleSettings = !severalActive || editPresetOpen;
  useEffect(() => {
    if (!showSingleSettings) setFileSizeInvalid(false);
  }, [showSingleSettings]);
  const preserveCatalogueSequence = activeScope?.id === 'changed' || interruptedDestination !== undefined;
  const effectiveNamingUniverse = namingUniverse ?? (preserveCatalogueSequence ? scopeOptions?.find(option => option.id === 'all')?.documents : undefined);
  const namePlanOptions = useMemo(
    () => preserveCatalogueSequence
      ? { preserveCatalogueSequence: true as const, ...(lastExportedNames?.size ? { lastWrittenNames: lastExportedNames } : {}) }
      : undefined,
    [lastExportedNames, preserveCatalogueSequence],
  );
  // Each ticked preset is planned as if it were chosen in the preset row: its settings over the draft, the draft's
  // clash choice kept. A preset whose names cannot be made stops the export with the preset's name and the reason.
  const planSeveral = useCallback((activeDocuments: readonly LibraryDocumentRef[], namePlanOptions: BatchExportNamePlanOptions | undefined) => {
    if (!severalActive && !twoSizes) return null;
    const ticked = new Set(severalIds);
    const presets = twoSizes ? twoSizePresets(draft, secondEdge) : savedPresets.filter(preset => ticked.has(preset.id));
    // A resumed preset writes into the folder it wrote before; a newly ticked one never takes a recorded folder.
    const recorded = resume?.presets ?? [];
    const folders = presetFolderNames(
      presets.map(preset => preset.name),
      presets.map(preset => recorded.find(entry => entry.id === preset.id)?.folderName),
      recorded.map(entry => entry.folderName),
    );
    const runs: PresetExportRun[] = [];
    for (const [index, preset] of presets.entries()) {
      const applied = normalizeBatchExportSettings(applyPresetToDraft(draft, preset));
      const savedAppearance = !canChooseSource || applied.sourceChoice === 'edited';
      const template = applied.namingPattern === 'template';
      const parsed = template ? parseNameTemplate(applied.nameTemplate ?? '') : null;
      const values = template || applied.folderTemplate !== undefined ? nameTokenValuesFor(applied, savedAppearance, activeDocuments, effectiveNamingUniverse, lookName) : undefined;
      const gap = parsed?.ok ? batchExportTemplateValueGap(activeDocuments, applied, values) : null;
      const altText = applied.includeExportListCsv === true && (applied.altTextTemplate ?? '').trim().length > 0
        ? parseAltTextTemplate(applied.altTextTemplate ?? '') : null;
      const problem = parsed && !parsed.ok ? COPY.template.problem(parsed.error)
        : gap?.kind === 'look' ? COPY.template.noLook
          : gap?.kind === 'size' ? (savedAppearance ? COPY.template.sizesUnknown(gap.count) : COPY.template.originalSizesUnknown)
            : altText && !altText.ok ? ALT_COPY.problem(altText.error)
              : altText?.ok && altTextTemplateNeedsLook(altText.parts, lookName?.trim() || undefined) ? COPY.template.noLook
                : folderTemplateProblemFor(applied.folderTemplate, batchExportFolderTemplateGap(activeDocuments, projectName, applied, values));
      if (problem) return { runs: [], problem: COPY.presets.several.templateProblem(preset.name, problem) };
      // A resumed preset keeps the names it exported with, so finishing it fills the same files.
      const previous = resume?.presets?.find(recorded => recorded.id === preset.id) ?? resume;
      const runPlanOptions = namePlanOptions
        ? { ...namePlanOptions, ...(namePlanOptions.lastWrittenNames ? { recordFolder: folders[index]! } : {}) }
        : undefined;
      runs.push({
        presetId: preset.id,
        presetName: preset.name,
        folderName: folders[index]!,
        ...(twoSizes ? { progress: COPY.secondSize.progress(index + 1, preset.name) } : {}),
        settings: canChooseSource ? applied : { ...applied, sourceChoice: 'edited' },
        names: runPlanOptions
          ? planConfiguredBatchExportNames(activeDocuments, projectName, applied, previous, effectiveNamingUniverse, values, runPlanOptions)
          : values
            ? planConfiguredBatchExportNames(activeDocuments, projectName, applied, previous, effectiveNamingUniverse, values)
            : planConfiguredBatchExportNames(activeDocuments, projectName, applied, previous, effectiveNamingUniverse),
      });
    }
    return runs.length >= MIN_PRESET_BATCH ? { runs, problem: null } : null;
    // presetsRevision is not read: it stands for the presets in storage, which an Update changes under the same ids.
  }, [canChooseSource, draft, effectiveNamingUniverse, lookName, projectName, resume, savedPresets, secondEdge, severalActive, severalIds, twoSizes]);
  const severalPlan = useMemo(() => planSeveral(activeDocuments, namePlanOptions), [activeDocuments, namePlanOptions, planSeveral]);
  const exportProblem = severalActive
    ? (severalPlan?.problem ?? null)
    : (templateProblem ?? folderTemplateProblem ?? altTextProblem ?? (fileSizeInvalid ? COPY.fileSize.invalid
      : twoSizes && exportEdgeOf(draft) === secondEdge ? COPY.secondSize.same : severalPlan?.problem ?? null));
  const mayExport = (severalActive ? count : goingOut) > 0 && (!checkingLookStatus || choseBroaderScope) && exportProblem === null;
  const altTextPreview = useMemo(() => {
    if (!altTextParse?.ok || altTextTemplateNeedsLook(altTextParse.parts, altTextLook)) return [];
    const seqDigits = Math.max(3, String(activeDocuments.length).length);
    return activeDocuments.slice(0, 2).map((photo, index) => {
      const known = usesSavedAppearance && Number.isSafeInteger(photo.width) && photo.width > 0
        && Number.isSafeInteger(photo.height) && photo.height > 0;
      const output = known ? plannedBatchExportOutput(photo.width, photo.height, namingSettings) : null;
      return {
        id: photo.id,
        text: renderBatchExportAltText(altTextParse.parts, {
          title: photo.title,
          sku: photo.product?.sku ?? photo.product?.handle ?? '',
          project: projectName,
          seq: index + 1,
          seqDigits,
          ...(output ? { width: output.width, height: output.height } : {}),
          ...(altTextLook ? { look: altTextLook } : {}),
        }),
      };
    });
  }, [activeDocuments, altTextLook, altTextParse, namingSettings, projectName, usesSavedAppearance]);
  const previewNames = useMemo(
    // Look, size and sequence options go to the planner only when needed, so the fixed patterns call it as before.
    () => namePlanOptions
      ? planConfiguredBatchExportNames(
        activeDocuments, projectName, namingSettings, resume, effectiveNamingUniverse, nameTokenValues, namePlanOptions,
      )
      : nameTokenValues
        ? planConfiguredBatchExportNames(activeDocuments, projectName, namingSettings, resume, effectiveNamingUniverse, nameTokenValues)
        : planConfiguredBatchExportNames(activeDocuments, projectName, namingSettings, resume, effectiveNamingUniverse),
    [activeDocuments, effectiveNamingUniverse, namePlanOptions, nameTokenValues, namingSettings, projectName, resume],
  );
  const [alsoWriteOpen, setAlsoWriteOpen] = useState(false);
  const usesSkuNaming = draft.namingPattern === 'sku';
  const skuPositionGaps = useMemo(
    () => usesSkuNaming ? findBatchExportSkuPositionGaps(activeDocuments, namingUniverse) : [],
    [activeDocuments, namingUniverse, usesSkuNaming],
  );
  const showSkuCoverage = usesSkuNaming || draft.includeExportListCsv === true;
  const skuCoverage = useMemo(() => {
    let matched = 0;
    let firstMatch = -1;
    if (showSkuCoverage) {
      activeDocuments.forEach((photo, index) => {
        if (projectPhotoProductLabel(photo)) {
          if (matched === 0) firstMatch = index;
          matched += 1;
        }
      });
    }
    return { matched, unmatched: activeDocuments.length - matched, firstMatch };
  }, [activeDocuments, showSkuCoverage]);
  const { matched, unmatched, firstMatch } = skuCoverage;
  const previewExample = (usesSkuNaming ? previewNames[firstMatch] : undefined) ?? previewNames[0];
  const skuHelp = showSkuCoverage && unmatched > 0
    ? (usesSkuNaming ? COPY.skuCoverage : COPY.csvSkuCoverage)(matched, unmatched)
    : usesSkuNaming ? COPY.skuNamingHelp : '';

  const supportsQuality = batchExportFormatSupportsQuality(draft.format);
  const square = draft.longEdgePreset === 'square';
  const [sizeNotice, setSizeNotice] = useState<HeldClampNotice | null>(null);
  const [qualityNotice, setQualityNotice] = useState<HeldClampNotice | null>(null);
  const sizeFieldName = (square ? COPY.squareEdgeLabel : COPY.customLongEdgeLabel).split(' (')[0]!;
  // A long edge can be longer than the largest square, and the export clamps it: show the number it will use.
  const shownSizePx = clampBatchExportLongEdgePx(draft.customLongEdgePx, square);
  const sizeGuard = useDraftSubmitGuard();
  const losslessWebp = draft.format === 'webp' && draft.quality === MAX_BATCH_EXPORT_QUALITY;
  const lossyWebp = draft.format === 'webp' && !losslessWebp;
  const offerExactWhite = draft.format === 'jpeg' && draft.background !== 'black'
    || lossyWebp && draft.background === 'white';
  const setQuality = (next: number) => setDraft((current) => ({ ...current, quality: clampBatchExportQuality(next) }));
  const qualityValue = losslessWebp ? EXPORT_CODEC_COPY.losslessQuality : COPY.qualityValue(draft.quality);
  const usesPrefix = batchExportUsesPrefix(draft.namingPattern);
  const templateField = useRef<HTMLInputElement>(null);
  const insertToken = (token: NameTemplateToken) => {
    const field = templateField.current;
    const current = draft.nameTemplate ?? '';
    const start = field?.selectionStart ?? current.length;
    const end = field?.selectionEnd ?? start;
    const text = `{${token}}`;
    setDraft(previous => ({ ...previous, nameTemplate: current.slice(0, start) + text + current.slice(end) }));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + text.length, start + text.length);
    });
  };

  const altTextField = useRef<HTMLInputElement>(null);
  const insertAltTextToken = (token: AltTextToken) => {
    const field = altTextField.current;
    const current = draft.altTextTemplate ?? '';
    const start = field?.selectionStart ?? current.length;
    const end = field?.selectionEnd ?? start;
    const text = `{${token}}`;
    setDraft(previous => ({ ...previous, altTextTemplate: current.slice(0, start) + text + current.slice(end) }));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + text.length, start + text.length);
    });
  };

  // ── 6. Submit and Layout ───────────────────────────────────────────────────────────────────────

  const captureAuditContext = (): BatchExportAuditContext | undefined => {
    // The draft's own box still counts (a downloads export under several presets uses the draft); a ticked preset adds to it.
    const wantsAudit = draft.includeExportAuditCsv === true
      || (severalPlan?.runs.some(run => run.settings.includeExportAuditCsv === true) ?? false);
    if (!wantsAudit) return undefined;
    const universe = scopeOptions?.find(option => option.id === 'all')?.documents ?? documents;
    return {
      universe: universe.map(({ id, title, product }) => ({ id, title, product: product && { ...product } })),
      selectedIds: new Set(activeDocuments.map(photo => photo.id)),
      lookStates: new Map(lookStates),
      lookStatus: suppliedLookStatus,
      scope: activeLabel,
      capturedAt: Date.now(),
      ...(fixKinds?.size ? { fixKinds } : {}),
    };
  };

  const remember = (settings: BatchExportSettings): BatchExportSettings => {
    if (!projectId) return writeRememberedBatchExportSettings(settings);
    writeProjectExportSettings(projectId, { settings });
    return normalizeBatchExportSettings(settings);
  };

  /** The plan on screen, planned again for the picked folder: its photos, and the names this project's files have there. */
  const planForFolder = async (directory: FileSystemDirectoryHandle): Promise<FolderPlan | null> => {
    const shown: FolderPlan = { documents: activeDocuments, names: previewNames, presetRuns: severalPlan?.runs, problem: null };
    if (!preserveCatalogueSequence || !projectId) return shown;
    const everything = interruptedDestination === undefined ? scopeOptions?.find(option => option.id === 'all')?.documents : undefined;
    const answer = await pickedFolder.ask(directory, {
      projectId, chosen: activeDocuments, all: everything?.filter(photo => !leftOutIds?.has(photo.id)) ?? null,
      runs: severalPlan ? severalPlan.runs.map(run => ({ folderName: run.folderName, nested: run.settings.folderTemplate !== undefined }))
        : [{ folderName: '', nested: usesFolderTemplate }],
    });
    if (!answer) return null;
    const { documents: photos } = answer;
    const options = { preserveCatalogueSequence: true as const, ...(answer.names.size > 0 ? { lastWrittenNames: answer.names } : {}) };
    const several = planSeveral(photos, options);
    const values = usesTemplate || usesFolderTemplate
      ? nameTokenValuesFor(namingSettings, usesSavedAppearance, photos, namingUniverse, lookName) : undefined;
    // The photos on screen had no gap; photos the folder needs besides them can.
    const problem = several ? several.problem
      : usesTemplate && batchExportTemplateValueGap(photos, namingSettings, values)?.kind === 'size' ? COPY.template.originalSizesUnknown
        : folderTemplateProblemFor(draft.folderTemplate, usesFolderTemplate ? batchExportFolderTemplateGap(photos, projectName, namingSettings, values) : null);
    return {
      documents: photos, presetRuns: several?.runs, problem,
      names: problem ? [] : planConfiguredBatchExportNames(photos, projectName, namingSettings, resume, effectiveNamingUniverse, values, options),
    };
  };

  const submit = (
    destination: BatchExportDestination, auditContext: BatchExportAuditContext | undefined,
    plan: Pick<FolderPlan, 'documents' | 'names' | 'presetRuns'> = { documents: activeDocuments, names: previewNames, presetRuns: severalPlan?.runs },
  ) => {
    if (!mayExport) return;
    const lookOnly = lookOnlyMode;
    const presetRuns = destination.kind !== 'downloads' ? plan.presetRuns : undefined;
    // Two sizes are this screen's own settings twice, so they are remembered as one size is.
    // An auto-selected "Skip it" for finishing a broken folder export applies to this run without rewriting the remembered conflict choice.
    const autoSkipForInterrupted = interruptedDestination === 'folder' && !conflictTouched && draft.conflictPolicy === 'skip';
    const settingsToRemember = autoSkipForInterrupted
      ? (() => {
        const previous = startingExportSettings(projectId).conflictPolicy;
        const { conflictPolicy: _auto, ...rest } = draft;
        return previous ? { ...rest, conflictPolicy: previous } : rest;
      })()
      : draft;
    const exportSettings = lookOnly || (presetRuns && !twoSizes)
      ? normalizeBatchExportSettings(draft)
      : (() => {
        remember(settingsToRemember);
        return normalizeBatchExportSettings(draft);
      })();
    if (lookOnly) {
      remember(rememberLookExportChoices(draft, startingExportSettings(projectId)));
    } else if (projectId) {
      const ran = new Set(presetRuns?.map(run => run.presetId));
      writeRememberedSeveralPresetIds(projectId, [...ran]);
      // As this window showed them: another one may have changed a preset meanwhile, and the next press must notice.
      writeProjectExportSettings(projectId, { presets: savedPresets.filter(preset => ran.has(preset.id)) });
    }
    const settings: BatchExportSettings = canChooseSource ? exportSettings : { ...exportSettings, sourceChoice: 'edited' };
    const leftOut = resume || (interruptedDestination !== undefined && !scopeOptions?.length) ? null : exportLeftOutText(drawnGap.notInExport);
    onConfirm({
      settings, destination, documents: plan.documents, scope: activeLabel, names: plan.names,
      ...(auditContext ? { auditContext } : {}),
      ...(activeScope?.id === 'kept' ? { keptOnly: true } : {}),
      ...(altTextLook ? { look: altTextLook } : {}),
      ...(presetRuns ? { presetRuns } : {}),
      ...(leftOut ? { leftOut } : {}),
    });
  };

  const pickFolder = async () => {
    if (!mayExport || folderPending.current || !window.showDirectoryPicker) return;
    const auditContext = captureAuditContext();
    folderPending.current = true;
    // Keep the scope and count shown during the picker aligned with the click that will submit them.
    setFolderPick({ scope: activeScope, gap: drawnGap });
    setFolderError(null);
    try {
      const directory = await window.showDirectoryPicker({ mode: 'readwrite' });
      if (!mounted.current) return;
      const plan = await planForFolder(directory);
      if (!plan || !mounted.current) return;
      if (plan.problem) { setFolderError(plan.problem); return; }
      const agreed = await replaceFiles.ask(directory, { settings: draft, names: plan.names, ...(plan.presetRuns ? { presetRuns: plan.presetRuns } : {}) });
      if (!agreed || !mounted.current) return;
      if (activeScope?.id === 'kept') {
        const latestDocuments = latestKeptScope.current.documents;
        if (latestDocuments.length !== count
          || activeDocuments.some((photo, index) => photo !== latestDocuments[index])) {
          setFolderError(COPY.keptScopeChanged);
          return;
        }
      }
      submit({ kind: 'folder', directory, ...(agreed.size > 0 ? { agreed } : {}) },
        auditContext && { ...auditContext, selectedIds: new Set(plan.documents.map(photo => photo.id)) }, plan);
    } catch (error) {
      if (mounted.current && !(error instanceof DOMException && error.name === 'AbortError')) setFolderError(COPY.folderError);
    } finally {
      folderPending.current = false;
      if (mounted.current) setFolderPick(null);
    }
  };

  const conflictPolicy = batchExportConflictPolicy(draft);
  const conflictSelectOptions = useMemo(
    () => (Object.keys(COPY.conflictPolicies) as BatchExportConflictPolicy[]).map(value => ({
      value, label: COPY.conflictPolicies[value],
    })),
    [],
  );
  const sourceSelectOptions = useMemo(
    () => [
      { value: 'edited', label: COPY.sourceEdited },
      { value: 'originals', label: COPY.sourceOriginals },
    ],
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
  const downloadsRefusal = resume?.destination === 'zip' || interruptedDestination === 'zip' || resumeFolder
    ? COPY.whereDownloadsResumeRefused
    : COPY.whereDownloadsRefused(INDIVIDUAL_BATCH_EXPORT_LIMIT);
  const whereSelectOptions = [
    severalActive
      ? { value: 'downloads', label: COPY.presets.several.downloadsRefused, disabled: true }
      : twoSizes ? { value: 'downloads', label: COPY.secondSize.downloadsRefused, disabled: true }
      : usesFolderTemplate
        ? { value: 'downloads', label: COPY.folderTemplate.downloadsRefused, disabled: true }
        : { value: 'downloads', label: individual ? COPY.whereOptions.downloads : downloadsRefusal, disabled: !individual },
    { value: 'zip', label: COPY.whereOptions.zip },
    { value: 'folder', label: canPickFolder ? COPY.whereOptions.folder : COPY.whereFolderRefused, disabled: !canPickFolder },
  ];
  const confirmWhere = () => {
    if (where === 'folder') void pickFolder();
    else submit({ kind: where }, captureAuditContext());
  };
  const openedElsewhere = !keptOnly && chosenScopeId === null && defaultScopeId !== suggestedScopeId && count > 0
    ? COPY.scopeOpenedElsewhere(suggestedScopeId, count, activeScope?.id === 'all' && !leftOutIds?.size) : null;
  const scopeSelectOptions = useMemo(() => {
    const options = [...(scopeOptions ?? [])];
    if (keptScope.documents.length > 0 || scopeId === 'kept') options.push(keptScope);
    return options.map(option => ({
      value: option.id,
      label: option.documents.length > 0 ? COPY.scopeOption(shownScopeLabel(option), option.documents.length)
        : COPY.scopeOptionEmpty(shownScopeLabel(option), option.id, lookStatus),
      disabled: option.documents.length === 0,
    }));
  }, [keptScope, lookStatus, scopeId, scopeOptions]);

  const formatChoices: DialogChoice<BatchExportFormat>[] = (Object.keys(COPY.formats) as BatchExportFormat[]).map(format => ({
    value: format, label: COPY.formats[format], hint: EXPORT_LAYOUT_COPY.formatHints[format],
  }));

  const showConflictOutside = canPickFolder && where === 'folder';
  const conflictControl = showConflictOutside ? (
    <>
      <div className="grid gap-1" data-batch-export-conflict="true" data-batch-export-conflict-surfaced={showConflictOutside ? 'true' : undefined}>
        <span className={FIELD_LABEL_CLASS}>{COPY.conflictLabel}</span>
        <Select
          className={SELECT_CLASS}
          label={COPY.conflictLabel}
          onChange={value => {
            setConflictTouched(true);
            setDraft(current => {
              const { conflictPolicy: _previous, ...rest } = current;
              return value === 'keep-both' ? rest : { ...rest, conflictPolicy: value as BatchExportConflictPolicy };
            });
          }}
          options={conflictSelectOptions}
          value={conflictPolicy}
        />
      </div>
      {conflictPolicy === 'replace' ? (
        <p className={`-mt-1 ${META_CLASS}`} data-batch-export-replace-warning="true" role="status">
          {COPY.conflictReplaceWarning}
        </p>
      ) : null}
      {showConflictOutside && activeScope?.id === 'changed' ? (
        <p className={`-mt-1 ${META_CLASS}`} data-batch-export-conflict-changed-hint="true">
          {COPY.conflictChangedHint}
        </p>
      ) : null}
    </>
  ) : null;

  // Save to sits in the body, directly above More options, so a Folder choice and the file-exists choice it brings are read together.
  // When the single-preset settings are collapsed it follows the edit-settings toggle instead, so it is always mounted once.
  const whereGroup = (
    <>
    <div className={GROUP_CLASS} data-batch-export-where="true">
      <div className="grid gap-1">
        <span className={FIELD_LABEL_CLASS}>{COPY.whereLabel}</span>
        <Select
          className={SELECT_CLASS}
          disabled={picking}
          label={COPY.whereLabel}
          onChange={(value) => setWhereChoice(value as WhereKind)}
          options={whereSelectOptions}
          value={where}
        />
      </div>
      {showConflictOutside ? conflictControl : null}
    </div>
    <p className={`${META_CLASS} -mt-2`} data-batch-export-privacy="true">{COPY.privacyLine}</p>
    <BatchExportAiMark disabled={picking} documents={activeDocuments} usesSavedAppearance={usesSavedAppearance} />
    </>
  );

  // Always the count and the place, unfinished photos or not: the callout above says those go out as they are, and names
  // the photos on a replaced file, which are not counted. Several presets may each take another source, so there all count.
  const primaryLabel = twoSizes ? COPY.secondSize.confirm(goingOut) : severalPlan ? COPY.presets.several.confirm(count, severalPlan.runs.length)
    : where === 'folder' ? COPY.saveToFolder(goingOut) : where === 'zip' ? COPY.zip(goingOut) : COPY.confirm(goingOut);
  if (scopeOptions?.length && scopeOptions.every(option => option.documents.length === 0)) {
    return (
      <Dialog
        description={COPY.nothingToExport(fixKinds ? leftOutPhotoIds(fixKinds).size : 0, elsewhere?.length ?? 0)}
        footer={<button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onCancel} type="button">{COPY.close}</button>}
        icon={Download}
        onOpenChange={(shown) => { if (!shown) onCancel(); }}
        open={open}
        showCloseButton={false}
        title={COPY.projectTitle}
        tone="tool"
      >
        {null}
      </Dialog>
    );
  }
  return (
    <Dialog
      description={lookOnlyMode ? COPY.lookDescription : COPY.description}
      descriptionClassName="sr-only"
      footer={
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={picking} onClick={onCancel} type="button">
              {COPY.cancel}
            </button>
            <button
              className={`${DIALOG_SUBMIT_BUTTON_CLASS} whitespace-nowrap`}
              data-batch-export-confirm="true"
              data-dialog-form-submit=""
              disabled={picking || !mayExport}
              aria-describedby={severalActive
                ? (severalPlan?.problem ? `${formId}-several-problem` : undefined)
                : (templateProblem ? `${formId}-template-help`
                  : folderTemplateProblem ? `${formId}-folder-template-help`
                    : altTextProblem ? `${formId}-alt-text-help`
                      : fileSizeInvalid ? `${formId}-file-limit-help` : undefined)}
              title={exportProblem ?? undefined}
              {...sizeGuard.press}
              onClick={(event) => { if (sizeGuard.admit(event)) confirmWhere(); }}
              type="button"
            >
              {primaryLabel}
            </button>
          </div>
        </div>
      }
      dismissable={!picking}
      scrollHint
      onOpenChange={(shown) => {
        if (!shown && !folderPending.current) onCancel();
      }}
      showCloseButton={!picking}
      open={open}
      icon={Download}
      subtitle={savedLine || undefined}
      surfaceWidthClass="w-[min(640px,calc(100vw-2rem))]"
      title={lookOnlyMode ? COPY.lookTitle : scope === PROJECT_BATCH_EXPORT_COPY.photoScopes.selected && !scopeOptions?.length ? COPY.title : COPY.projectTitle}
      tone="tool"
    >
      <div className="mt-1 grid gap-4 text-[12px] text-primary">
        <div className="grid min-w-0 gap-2">
          <ExportPreviewStrip photos={activeDocuments} />
        </div>
        <ChangedPresetsNote changed={changedPresets} several={severalActive} />
        {projectId && !lookOnlyMode && !resume && !initialSettings ? <LastUsedExportOffer onUse={setDraft} projectId={projectId} /> : null}
        <div aria-labelledby={`${formId}-group-photos`} className={GROUP_CLASS} role="group">
        <span className={GROUP_LABEL_CLASS} id={`${formId}-group-photos`}>{COPY.groups.photos}</span>
        {folderError ? <p role="alert" className="text-secondary">{folderError}</p> : null}
        {resumeFolder ? <p className={META_CLASS}>{COPY.resumeFolderHelp}</p> : null}
        {activeScope && scopeOptions?.length ? (
          <div className="grid gap-1" data-batch-export-scope="true">
            <Select
              className={SELECT_CLASS}
              describedBy={openedElsewhere ? `${formId}-scope-opened` : undefined}
              label={COPY.scopeLabel}
              onChange={(value) => { setLeftOutChoice(null); setScopeId(value as BatchExportScopeId); }}
              options={scopeSelectOptions}
              value={activeScope.id}
            />
            {openedElsewhere ? <p className="text-[12px] leading-4 text-primary" id={`${formId}-scope-opened`}>{openedElsewhere}</p> : null}
          </div>
        ) : (
          <p className="font-medium text-primary" data-batch-export-scope="true">
            {PROJECT_BATCH_EXPORT_COPY.photoScopeCount(shownLabel, count)}
          </p>
        )}
        <div className={showScopeNotice ? CALLOUT_CLASS : scopeNotice ? '-mt-1' : '-mt-2'}>
          <p aria-live="polite" className={showScopeNotice ? 'min-w-0 grow basis-60' : 'grid gap-0.5'}
            data-batch-export-appearance="true">
            {showScopeNotice ? <span>{scopeNotice}</span> : scopeNotice ? <span className="block text-[13px] leading-5 text-primary">{scopeNotice}</span> : null}
          </p>
        </div>
        <ExportGapLines count={summaryCount} gap={shownGap} onLeaveOut={leaveOut} split={split} />
        <ReplacedFilesInExport files={replacedFiles} />
        {fixedExtras.length ? (
          <Checkbox
              aria-describedby={`${formId}-fixed-help`}
              aria-labelledby={`${formId}-fixed-label`}
              checked={includeFixed}
              data-batch-export-include-fixed="true"
              onChange={(event) => setIncludeFixed(event.currentTarget.checked)}
            rowClassName="min-h-7 !items-start"
            label={
            <span className="min-w-0">
              <span className="block text-[12px] font-medium text-primary" id={`${formId}-fixed-label`}>
                {COPY.includeFixedLabel(fixedExtras.length)}
              </span>
              <span className={`block ${META_CLASS}`} id={`${formId}-fixed-help`}>{COPY.includeFixedHelp}</span>
            </span>
            }
          />
        ) : null}
        {canChooseSource ? (
          <div className="grid gap-1">
            <span className={FIELD_LABEL_CLASS}>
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
        {appearance.unsavedPhotos.length > 0 && usesSavedAppearance && (
          <div className="rounded-floating border border-hairline bg-control-fill px-3 py-2 text-[11px] text-secondary" aria-live="polite">
            <p className="font-medium text-primary">{COPY.unsavedPhotos(appearance.unsavedPhotos.length)}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4" role="list">
              {appearance.unsavedPhotos.map(photo => <li className="break-words" key={photo.id}>{photo.title}</li>)}
            </ul>
          </div>
        )}
        </div>

        {/* The preset row follows the Photos group: choose the photos first, then how they go out. */}
        {lookOnlyMode || resume ? null : (
          <ExportPresetRow
            draft={draft}
            onApply={(preset) => {
              setDraft(current => applyPresetToDraft(current, preset));
              if (severalActive) setEditPresetOpen(true);
            }}
            onPresetsChange={presetsChanged}
            disabled={picking}
            showSaveLink={showSingleSettings}
          />
        )}
        {resumedSeveral?.gone.length ? (
          <p className={META_CLASS} data-batch-export-resume-presets-gone="true">
            {COPY.presets.several.resumeGone(resumedSeveral.gone, resumedSeveral.ids.length > 0)}
          </p>
        ) : null}
        {lookOnlyMode || (resume && !resumedSeveral?.ids.length) ? null : (
          <ExportSeveralPresets
            downloadsChosen={whereChoice === 'downloads'}
            onChange={setSeveralIds} tickedIds={severalIds}
          />
        )}

        {severalActive ? (
          <div className="grid gap-1.5 rounded-floating bg-control-fill px-3 py-2" data-batch-export-several-summary="true">
            <span className={GROUP_LABEL_CLASS}>{COPY.presets.several.summaryTitle}</span>
            {severalPlan?.problem ? (
              <p className="text-[11px] leading-4 text-primary" id={`${formId}-several-problem`} role="alert">{severalPlan.problem}</p>
            ) : (
              <ul className="grid gap-1" role="list">
                {(severalPlan?.runs ?? []).map((run) => {
                  const firstPath = run.names[0] ? `${run.folderName}/${run.names[0].fileName}` : `${run.folderName}/`;
                  const size = run.settings.longEdgePreset === 'full' ? COPY.presets.several.sizeFull
                    : run.settings.longEdgePreset === 'square' ? COPY.presets.several.sizeSquare(run.settings.customLongEdgePx)
                      : COPY.presets.several.sizeLongEdge(run.settings.longEdgePreset === 'custom'
                        ? run.settings.customLongEdgePx : Number(run.settings.longEdgePreset));
                  return (
                    <li className="break-words text-[12px] leading-4 text-primary" key={run.presetId}>
                      {COPY.presets.several.summaryLine(firstPath, EXPORT_LAYOUT_COPY.formatNames[run.settings.format], size)}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}

        {severalActive && !resume ? (
          <button
            aria-controls={`${formId}-edit-preset-body`}
            aria-expanded={editPresetOpen}
            className="focus-ring flex min-h-6 w-full items-center gap-2 rounded text-left"
            data-batch-export-edit-preset-toggle="true"
            onClick={() => setEditPresetOpen(shown => !shown)}
            type="button"
          >
            <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-secondary transition-transform duration-150 ease-pro ${editPresetOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
            <span className={GROUP_LABEL_CLASS}>{COPY.presets.several.editSettings}</span>
          </button>
        ) : null}

        {showSingleSettings ? null : whereGroup}

        {showSingleSettings ? (
        <div className="grid gap-4" id={severalActive ? `${formId}-edit-preset-body` : undefined}>
        <div aria-labelledby={`${formId}-group-format`} className={GROUP_CLASS} role="group">
        <span className="sr-only" id={`${formId}-group-format`}>{COPY.groups.format}</span>
        <DialogChoiceCards
          choices={formatChoices}
          label={COPY.formatLabel}
          onChange={format => setDraft(current => ({ ...current, format }))}
          value={draft.format}
        />
        <div className="mt-2 grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <span className={FIELD_LABEL_CLASS}>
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
          <ExportFileSizeField
            fieldClassName={FIELD_CLASS} format={draft.format} helpOutside id={`${formId}-file-limit`} labelClassName={FIELD_LABEL_CLASS}
            maxFileKb={draft.maxFileKb} metaClassName={META_CLASS} onInvalidChange={setFileSizeInvalid}
            onChange={maxFileKb => setDraft(({ maxFileKb: _previous, ...current }) => maxFileKb === undefined ? current : { ...current, maxFileKb })}
          />
        </div>

        {draft.longEdgePreset === 'custom' || square ? (
          <div className="grid gap-1">
            <label
              className={FIELD_LABEL_CLASS}
              htmlFor={`${formId}-custom-size`}
            >
              {square ? COPY.squareEdgeLabel : COPY.customLongEdgeLabel}
            </label>
            <DraftNumberInput
              aria-describedby={`${formId}-size-help`}
              id={`${formId}-custom-size`}
              label=""
              max={square ? MAX_BATCH_EXPORT_SQUARE_EDGE_PX : MAX_BATCH_EXPORT_LONG_EDGE_PX}
              min={MIN_BATCH_EXPORT_LONG_EDGE_PX}
              onClamp={(typed, committed) => setSizeNotice(heldClampNotice(sizeFieldName, typed, committed, 'px'))}
              onCommit={(edge) => {
                setSizeNotice(null);
                setDraft((current) => ({ ...current, customLongEdgePx: Math.round(edge) }));
              }}
              step={1}
              value={shownSizePx}
            />
            <ClampNotice text={[heldClampText(sizeNotice, { [sizeFieldName]: shownSizePx }), sizeGuard.notice].filter(Boolean).join(' ') || null} />
          </div>
        ) : null}
        {enlargeSummary && (
          enlargeSummary.unknown === 0
            ? enlargeSummary.smaller > 0 && enlargeSummary.target !== null
            : draft.enlargeToSquare === true
        ) ? (
          <div className={INLINE_NOTE_CLASS} data-batch-export-enlarge-square="true">
            <p className="min-w-0 grow basis-60">
              {enlargeSummary.unknown > 0
                ? COPY.enlargeSquare.onUnknown
                : draft.enlargeToSquare
                  ? COPY.enlargeSquare.on(enlargeSummary.smaller, enlargeSummary.largestEnlargeFactor)
                  : COPY.enlargeSquare.off(enlargeSummary.smaller, enlargeSummary.total, enlargeSummary.target!)}
            </p>
            <button
              className={SECONDARY}
              onClick={() => {
                const turningOffUnknown = enlargeSummary.unknown > 0 && draft.enlargeToSquare === true;
                setDraft(({ enlargeToSquare, ...current }) =>
                  enlargeToSquare ? current : { ...current, enlargeToSquare: true },
                );
                if (turningOffUnknown) {
                  requestAnimationFrame(() => document.getElementById(`${formId}-custom-size`)?.focus());
                }
              }}
              type="button"
            >
              {draft.enlargeToSquare
                ? COPY.enlargeSquare.keepSize(enlargeSummary.unknown > 0 ? enlargeSummary.total : enlargeSummary.smaller)
                : COPY.enlargeSquare.enlarge(enlargeSummary.smaller)}
            </button>
          </div>
        ) : null}
        {severalActive || lookOnlyMode || (resume && !isTwoSizeExport(resume)) ? null
          : <ExportSecondSize edge={secondEdge} id={`${formId}-second-size`} onChange={setSecondEdge} settings={draft} />}

        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          {supportsQuality ? <div className="grid gap-1" data-batch-export-quality="true">
            <div className="flex h-[1.35em] items-center justify-between gap-2 text-[12px]">
              <span className={FIELD_LABEL_CLASS}>{COPY.qualityLabel}</span>
              {losslessWebp ? <span className="font-medium text-primary">{qualityValue}</span> : (
                <DraftNumberInput
                  aria-label={`${COPY.qualityLabel} value`}
                  flush
                  label=""
                  max={MAX_BATCH_EXPORT_QUALITY}
                  min={MIN_BATCH_EXPORT_QUALITY}
                  onClamp={(typed, committed) => setQualityNotice(heldClampNotice(COPY.qualityLabel, typed, committed, '%'))}
                  onCommit={next => { setQualityNotice(null); setQuality(next); }}
                  step={1}
                  unit="%"
                  value={draft.quality}
                  variant="inline"
                />
              )}
            </div>
            {/* As tall as the Select beside it, so the track runs through the middle of that row. */}
            <div className="flex h-8 items-center">
              <Slider
                label={COPY.qualityLabel}
                max={MAX_BATCH_EXPORT_QUALITY}
                min={MIN_BATCH_EXPORT_QUALITY}
                onChange={setQuality}
                onThumbDoubleClick={() => setQuality(DEFAULT_BATCH_EXPORT_SETTINGS.quality)}
                step={1}
                value={draft.quality}
                valueText={qualityValue}
              />
            </div>
            <ClampNotice text={heldClampText(qualityNotice, { [COPY.qualityLabel]: draft.quality })} />
          </div> : null}
          <div className="grid gap-1">
            <span className={FIELD_LABEL_CLASS}>{COPY.backgroundLabel}</span>
            <Select
              className={SELECT_CLASS}
              label={COPY.backgroundLabel}
              onChange={value => setDraft(current => ({ ...current, background: value as BatchExportBackground }))}
              options={BACKGROUND_OPTIONS}
              value={draft.background ?? 'auto'}
            />
          </div>
        </div>

        {offerExactWhite ? <div className={INLINE_NOTE_CLASS}>
          <p className="min-w-0 grow basis-60">{EXPORT_CODEC_COPY.lossyWhite}</p>
          <button type="button" className={SECONDARY}
            onClick={() => setDraft(current => ({ ...current, format: 'png', background: 'white' }))}>
            {EXPORT_CODEC_COPY.useWhitePng}
          </button>
        </div> : null}
        {lossyWebp && !offerExactWhite ? <div className={INLINE_NOTE_CLASS}>
          <p className="min-w-0 grow basis-60">{EXPORT_CODEC_COPY.lossyTones}</p>
          <button type="button" className={SECONDARY}
            onClick={() => setDraft(current => ({ ...current, quality: MAX_BATCH_EXPORT_QUALITY }))}>
            {EXPORT_CODEC_COPY.useLosslessWebp}
          </button>
        </div> : null}
        <DialogDetails summary={EXPORT_LAYOUT_COPY.sizeDetails}>
          <div className="grid gap-1.5" data-batch-export-size-details="true">
            {outputSummary ? (
              <p id={`${formId}-size-help`} className={META_CLASS}>
                {batchExportOutputHelp(outputSummary, square ? (draft.enlargeToSquare ? COPY.squareEnlargeHelp : COPY.squareHelp) : COPY.longEdgeHelp)}
              </p>
            ) : null}
            {mixedDimensions ? <p className={META_CLASS}>{mixedDimensions}</p> : null}
            <p className={META_CLASS}>
              {draft.format === 'jpeg' ? COPY.jpegBackgroundHelp : COPY.alphaBackgroundHelp}
            </p>
            {draft.format === 'png' || fileSizeInvalid ? null
              : <p className={META_CLASS} id={`${formId}-file-limit-help`}>{COPY.fileSize.help}</p>}
          </div>
        </DialogDetails>
        </div>

        <div aria-labelledby={`${formId}-group-names`} className={GROUP_CLASS} role="group">
        <span className={GROUP_LABEL_CLASS} id={`${formId}-group-names`}>{COPY.groups.names}</span>
        <div className="grid grid-cols-1 items-start gap-3">
          <div className="grid gap-1">
            <span className={FIELD_LABEL_CLASS}>
              {COPY.namingLabel}
            </span>
            <Select
              className={SELECT_CLASS}
              label={COPY.namingLabel}
              onChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  namingPattern: value as BatchExportNamingPattern,
                  ...(value === 'template' && !current.nameTemplate ? { nameTemplate: COPY.template.defaultText } : {}),
                }))
              }
              options={namingSelectOptions}
              value={draft.namingPattern}
            />
            <p aria-live="polite" className={skuHelp ? META_CLASS : 'sr-only'}>{skuHelp}</p>
          </div>
          {previewExample && !usesTemplate ? (
            <div className="grid gap-1">
              <span className={FIELD_LABEL_CLASS}>{COPY.previewLabel}</span>
              <p className="flex min-h-8 min-w-0 items-center break-words text-[13px] font-medium text-primary" data-batch-export-preview="true">
                {COPY.previewMore(
                  twoSizes && secondEdge !== null ? `${twoSizePresets(draft, secondEdge)[0]!.name}/${previewExample.fileName}` : previewExample.fileName,
                  Math.max(0, activeDocuments.length * (twoSizes ? 2 : 1) - 1),
                )}
              </p>
            </div>
          ) : null}
        </div>
        {usesPrefix ? (
          <div className="grid gap-1">
            <label className={FIELD_LABEL_CLASS} htmlFor={`${formId}-prefix`}>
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

        {usesTemplate ? (
          <div className="grid gap-1" data-batch-export-template="true">
            <label className={FIELD_LABEL_CLASS} htmlFor={`${formId}-template`}>{COPY.template.label}</label>
            <div className="flex min-w-0 items-center gap-2">
              <input
                aria-describedby={`${formId}-template-help`}
                aria-invalid={templateProblem ? true : undefined}
                className={`${FIELD_CLASS} min-w-0 grow font-mono`}
                id={`${formId}-template`}
                onChange={event => setDraft(current => ({ ...current, nameTemplate: event.target.value }))}
                placeholder={COPY.template.defaultText}
                ref={templateField}
                spellCheck={false}
                type="text"
                value={draft.nameTemplate ?? ''}
              />
              <Select
                className={INSERT_SELECT_CLASS}
                label={COPY.template.insertLabel}
                onChange={(next) => {
                  const token = NAME_TEMPLATE_TOKENS.find(item => item === next);
                  if (token) insertToken(token);
                }}
                options={[
                  { value: INSERT_PROMPT, label: COPY.template.insertPrompt },
                  ...NAME_TEMPLATE_TOKENS.map(token => ({ value: token, label: COPY.template.tokens[token] })),
                ]}
                value={INSERT_PROMPT}
              />
            </div>
            {templateProblem ? (
              <p className="text-[11px] leading-4 text-primary" id={`${formId}-template-help`} role="alert">{templateProblem}</p>
            ) : (
              <p className={META_CLASS} id={`${formId}-template-help`}>
                {templateParse?.ok && nameTemplateIsConstant(templateParse.parts) ? COPY.template.sameName : COPY.template.help}
              </p>
            )}
            {templateProblem === null && previewNames.length > 0 ? (
              <div className="grid gap-0.5 rounded-floating bg-control-fill px-3 py-2" data-batch-export-template-names="true">
                <span className={META_CLASS}>{COPY.template.firstNames}</span>
                <ul className="grid gap-0.5" role="list">
                  {/* Two sizes are named in their own folders, so the names shown are the first size's, as it will write them. */}
                  {(twoSizes && severalPlan?.runs[0]?.names || previewNames).slice(0, 3).map(entry => (
                    <li className="break-words font-medium text-primary" key={entry.id}>{entry.fileName}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}


        {skuPositionGaps.length > 0 && (
          <details className="rounded-floating border border-hairline bg-control-fill px-3 py-2 text-[11px] text-primary">
            <summary className="focus-ring cursor-pointer font-medium">{COPY.missingSkuPositions(skuPositionGaps.length)}</summary>
            <ul className="mt-1 list-disc pl-4" role="list">
              {skuPositionGaps.map(({ sku, gaps }) => (
                <li className="break-words" key={sku}>{COPY.skuPositionGapsFor(sku, gaps)}</li>
              ))}
            </ul>
          </details>
        )}

        </div>

        {showSingleSettings ? whereGroup : null}

        <div data-batch-export-also-write="true">
        <button
          aria-controls={`${formId}-also-body`}
          aria-expanded={alsoWriteOpen}
          className="focus-ring flex min-h-6 w-full items-center gap-2 rounded text-left"
          id={`${formId}-group-also`}
          onClick={() => setAlsoWriteOpen(open => !open)}
          type="button"
        >
          <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-secondary transition-transform duration-150 ease-pro ${alsoWriteOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
          <span className={`${GROUP_LABEL_CLASS} shrink-0 whitespace-nowrap`}>{COPY.groups.moreOptions}</span>
          <span className={META_CLASS} data-batch-export-also-write-summary="true">
            {COPY.moreOptionsSummary(
              null,
              draft.includeExportListCsv === true,
              draft.includeExportAuditCsv === true,
              draft,
            )}
          </span>
        </button>
        <div className={`${GROUP_CLASS} mt-2.5${alsoWriteOpen ? '' : ' hidden'}`} id={`${formId}-also-body`}>
        <div className="grid gap-1">
            <label className={FIELD_LABEL_CLASS} htmlFor={`${formId}-suffix`}>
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
        <ExportFolderTemplateField
          fieldClassName={FIELD_CLASS}
          id={`${formId}-folder-template`}
          labelClassName={FIELD_LABEL_CLASS}
          metaClassName={META_CLASS}
          onChange={value => setDraft(current => ({ ...current, folderTemplate: value }))}
          previewPaths={previewNames.map(entry => entry.fileName)}
          problem={folderTemplateProblem}
          value={draft.folderTemplate ?? ''}
        />

        <Checkbox
            checked={Boolean(draft.includeExportListCsv)}
            data-batch-export-include-csv="true"
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setDraft((current) => ({
                ...current,
                includeExportListCsv: checked ? true : undefined,
              }));
            }}
          rowClassName="min-h-7 !items-start"
          label={
          <span className="min-w-0">
            <span className="block text-[12px] font-medium text-primary">
              {COPY.includeExportListLabel}
            </span>
            <span className={`block ${META_CLASS}`}>{COPY.includeExportListHelp}</span>
          </span>
          }
        />
        {draft.includeExportListCsv ? (
          <div className="grid gap-1 pl-6" data-batch-export-alt-text="true">
            <label className={FIELD_LABEL_CLASS} htmlFor={`${formId}-alt-text`}>{ALT_COPY.label}</label>
            <div className="flex min-w-0 items-center gap-2">
              <input
                aria-describedby={`${formId}-alt-text-help`}
                aria-invalid={altTextProblem ? true : undefined}
                className={`${FIELD_CLASS} min-w-0 grow`}
                id={`${formId}-alt-text`}
                onChange={event => setDraft(current => ({ ...current, altTextTemplate: event.target.value }))}
                placeholder={ALT_COPY.placeholder}
                ref={altTextField}
                type="text"
                value={draft.altTextTemplate ?? ''}
              />
              <Select
                className={INSERT_SELECT_CLASS}
                label={ALT_COPY.insertLabel}
                onChange={(next) => {
                  const token = altTextTokens.find(item => item === next);
                  if (token) insertAltTextToken(token);
                }}
                options={[
                  { value: INSERT_PROMPT, label: ALT_COPY.insertPrompt },
                  ...altTextTokens.map(token => ({ value: token, label: ALT_COPY.tokens[token] })),
                ]}
                value={INSERT_PROMPT}
              />
            </div>
            {altTextProblem ? (
              <p className="text-[11px] leading-4 text-primary" id={`${formId}-alt-text-help`} role="alert">{altTextProblem}</p>
            ) : (
              <p className={META_CLASS} id={`${formId}-alt-text-help`}>{ALT_COPY.help}</p>
            )}
            {altTextPreview.length > 0 ? (
              <div className="grid gap-0.5 rounded-floating bg-control-fill px-3 py-2" data-batch-export-alt-text-preview="true">
                <span className={META_CLASS}>{ALT_COPY.firstRows}</span>
                <ul className="grid gap-0.5" role="list">
                  {altTextPreview.map(row => (
                    <li className="break-words font-medium text-primary" key={row.id}>{row.text}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        <Checkbox
            aria-describedby={`${formId}-audit-help`}
            aria-labelledby={`${formId}-audit-label`}
            checked={draft.includeExportAuditCsv === true}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setDraft((current) => ({ ...current, includeExportAuditCsv: checked ? true : undefined }));
            }}
          rowClassName="min-h-7 !items-start"
          label={
          <span className="min-w-0">
            <span className="block text-[12px] font-medium text-primary" id={`${formId}-audit-label`}>
              {COPY.includeExportAuditLabel}
            </span>
            <span className={`block ${META_CLASS}`} id={`${formId}-audit-help`}>
              {COPY.includeExportAuditHelp}
            </span>
          </span>
          }
        />
        <ExportFileMetadataFields
          fieldClassName={FIELD_CLASS} format={draft.format} id={`${formId}-file-metadata`} labelClassName={FIELD_LABEL_CLASS}
          metaClassName={META_CLASS} values={draft}
          onChange={(field, value) => setDraft(current => withExportFileMetadataField(current, field, value))}
        />
        </div>
        </div>
        </div>
        ) : null}
      </div>
      {pickedFolder.question}
      {replaceFiles.question}
    </Dialog>
  );
}
