import { useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { BookmarkPlus, MousePointerSquareDashed, SquareDashed, TriangleAlert } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';

import {
  decodeSavedSelectionCoverage,
  EMPTY_SAVED_SELECTIONS,
  savedSelectionSummary,
  type SavedSelection,
} from '@/model/SavedSelection';
import { dimensionText, numberText, percentText } from '@/lib/shell/copyFormat';
import { SAVED_SELECTION_METADATA_COPY } from '@/lib/selection/savedSelectionCopy';
import { savedSelectionRequestIsCurrent, type SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import type { Selection, SelectionBounds, SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { Checkbox, Dialog, Select, ToggleGroup } from '@/ui/primitives';
import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogChecklist,
  DialogDetails,
  DialogEmptyState,
  type DialogFact,
} from '@/ui/primitives/dialogParts';
import { SavedSelectionLoadWorkflowHost } from './SavedSelectionLoadWorkflowHost';
import { SavedSelectionManagementHost } from './SavedSelectionManagementHost';

import {
  LOAD_MESSAGES,
  SAVED_SELECTION_DIALOG_COPY,
  SAVE_MESSAGES,
  SAVED_SELECTION_DELETE_FAILURE,
  SAVED_SELECTION_LOAD_FAILURE,
  SAVED_SELECTION_REPLACES_LABEL,
  SAVED_SELECTION_REPLACE_WARNING,
  SAVED_SELECTION_SAVE_FAILURE,
  SAVED_SELECTION_STORED_HEADING,
  savedSelectionAtCapacity,
  savedSelectionCapacityLabel,
  savedSelectionSaveActionLabel,
  savedSelectionSaveOutcome,
  savedSelectionSavesAsLine,
  savedSelectionSlotAddressLine,
} from './savedSelectionDialogCopy';
import { selectionPreviewInk } from './selectionPreviewInk';

const COMBINE_ITEMS = SAVED_SELECTION_DIALOG_COPY.combineItems;

const PREVIEW_W = 144;
const PREVIEW_H = 108;
const MAX_DECODE_PIXELS = 2_000_000;

const CHECKER_STYLE: CSSProperties = {
  backgroundColor: 'var(--bg-inset)',
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '10px 10px',
};

const FIELD_CLASS =
  'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary placeholder:text-muted '
  + 'transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)]';

const SELECT_SINGLE_LINE_CLASS =
  'w-full min-w-0 [&>span:first-child]:min-w-0 [&>span:first-child]:truncate [&>span:first-child]:text-left [&>svg]:shrink-0';

/** The shared confirmation danger primary (borderless fill), keeping this dialog's disabled look. */
const DANGER_SUBMIT_BUTTON_CLASS = CONFIRM_DANGER_BUTTON_CLASS;

function fitRect(sourceW: number, sourceH: number, boxW: number, boxH: number) {
  const safeW = Math.max(1, sourceW);
  const safeH = Math.max(1, sourceH);
  const scale = Math.min(boxW / safeW, boxH / safeH);
  const w = Math.max(1, Math.round(safeW * scale));
  const h = Math.max(1, Math.round(safeH * scale));
  const x = Math.floor((boxW - w) / 2);
  const y = Math.floor((boxH - h) / 2);
  return { x, y, w, h };
}

function renderCoverageDataUrl(
  sourceW: number,
  sourceH: number,
  sampleCoverage: (sx: number, sy: number) => number,
  invert: boolean,
): string | null {
  if (sourceW <= 0 || sourceH <= 0) return null;
  if (typeof globalThis.document === 'undefined' || typeof ImageData === 'undefined') return null;

  let canvas: HTMLCanvasElement;
  let context: CanvasRenderingContext2D | null;
  try {
    canvas = globalThis.document.createElement('canvas');
    canvas.width = PREVIEW_W;
    canvas.height = PREVIEW_H;
    context = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!context) return null;

  const rect = fitRect(sourceW, sourceH, PREVIEW_W, PREVIEW_H);
  const image = context.createImageData(PREVIEW_W, PREVIEW_H);
  const data = image.data;
  const alphaGrid = new Uint8Array(rect.w * rect.h);
  const [red, green, blue] = selectionPreviewInk();

  for (let py = 0; py < rect.h; py += 1) {
    const sy = Math.min(sourceH - 1, Math.floor(((py + 0.5) * sourceH) / rect.h));
    for (let px = 0; px < rect.w; px += 1) {
      const sx = Math.min(sourceW - 1, Math.floor(((px + 0.5) * sourceW) / rect.w));
      let cov = sampleCoverage(sx, sy);
      if (invert) cov = 1 - cov;
      alphaGrid[py * rect.w + px] = cov >= 0.5 ? 1 : 0;
      if (cov <= 0.01) continue;
      const offset = ((rect.y + py) * PREVIEW_W + (rect.x + px)) * 4;
      data[offset] = red;
      data[offset + 1] = green;
      data[offset + 2] = blue;
      data[offset + 3] = Math.round(cov * 145);
    }
  }

  for (let py = 0; py < rect.h; py += 1) {
    for (let px = 0; px < rect.w; px += 1) {
      const idx = py * rect.w + px;
      if (alphaGrid[idx] !== 1) continue;
      const onEdge =
        px === 0
        || py === 0
        || px === rect.w - 1
        || py === rect.h - 1
        || alphaGrid[idx - 1] === 0
        || alphaGrid[idx + 1] === 0
        || alphaGrid[idx - rect.w] === 0
        || alphaGrid[idx + rect.w] === 0;
      if (!onEdge) continue;
      const offset = ((rect.y + py) * PREVIEW_W + (rect.x + px)) * 4;
      data[offset] = red;
      data[offset + 1] = green;
      data[offset + 2] = blue;
      data[offset + 3] = 235;
    }
  }

  context.putImageData(image, 0, 0);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function buildLiveSelectionPreviewDataUrl(selection: Selection | null): string | null {
  if (!selection?.bounds || selection.width <= 0 || selection.height <= 0) return null;
  const { width, height, data } = selection;
  return renderCoverageDataUrl(width, height, (sx, sy) => data[sy * width + sx] ?? 0, false);
}

function buildSavedSelectionPreviewDataUrl(entry: SavedSelection | null, invert: boolean): string | null {
  if (!entry || entry.width <= 0 || entry.height <= 0) return null;
  if (entry.bounds.w * entry.bounds.h > MAX_DECODE_PIXELS) return null;
  const coverage = decodeSavedSelectionCoverage(entry);
  if (!coverage) return null;
  const { x: bx, y: by, w: bw, h: bh } = entry.bounds;
  return renderCoverageDataUrl(
    entry.width,
    entry.height,
    (sx, sy) => (sx >= bx && sx < bx + bw && sy >= by && sy < by + bh ? coverage[(sy - by) * bw + (sx - bx)] ?? 0 : 0),
    invert,
  );
}

function estimateSelectionCoverage(selection: Selection): number {
  const bounds = selection.bounds;
  if (!bounds || selection.width <= 0 || selection.height <= 0) return 0;
  const sampleW = Math.min(selection.width, 96);
  const sampleH = Math.min(selection.height, 72);
  let sum = 0;
  for (let py = 0; py < sampleH; py += 1) {
    const sy = Math.min(selection.height - 1, Math.floor(((py + 0.5) * selection.height) / sampleH));
    const row = sy * selection.width;
    for (let px = 0; px < sampleW; px += 1) {
      const sx = Math.min(selection.width - 1, Math.floor(((px + 0.5) * selection.width) / sampleW));
      sum += selection.data[row + sx] ?? 0;
    }
  }
  return sum / (sampleW * sampleH);
}

function SelectionMaskThumb({
  alt,
  bounds,
  canvasHeight,
  canvasWidth,
  dataUrl,
  invert = false,
}: {
  alt: string;
  bounds: SelectionBounds | null;
  canvasHeight: number;
  canvasWidth: number;
  dataUrl: string | null;
  invert?: boolean;
}) {
  if (dataUrl) {
    return (
      <div
        className="flex h-[54px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded ring-1 ring-inset ring-hairline"
        data-selection-preview-thumb="canvas"
        style={CHECKER_STYLE}
      >
        <img alt={alt} className="block h-full w-full object-contain" draggable={false} src={dataUrl} />
      </div>
    );
  }

  if (bounds && canvasWidth > 0 && canvasHeight > 0) {
    const rect = fitRect(canvasWidth, canvasHeight, 72, 54);
    const sx = rect.x + (bounds.x / canvasWidth) * rect.w;
    const sy = rect.y + (bounds.y / canvasHeight) * rect.h;
    const sw = Math.max(2, (bounds.w / canvasWidth) * rect.w);
    const sh = Math.max(2, (bounds.h / canvasHeight) * rect.h);
    const invertedPath =
      `M ${rect.x} ${rect.y} H ${rect.x + rect.w} V ${rect.y + rect.h} H ${rect.x} Z `
      + `M ${sx} ${sy} H ${sx + sw} V ${sy + sh} H ${sx} Z`;

    return (
      <div
        className="flex h-[54px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded ring-1 ring-inset ring-hairline"
        data-selection-preview-thumb="svg"
        style={CHECKER_STYLE}
      >
        <svg aria-label={alt} className="block h-full w-full" role="img" viewBox="0 0 72 54">
          {invert ? (
            <path d={invertedPath} fill="var(--accent)" fillOpacity={0.5} fillRule="evenodd" stroke="var(--accent)" strokeWidth={1} />
          ) : (
            <rect
              fill="var(--accent)"
              fillOpacity={0.5}
              height={sh}
              stroke="var(--accent)"
              strokeWidth={1}
              width={sw}
              x={sx}
              y={sy}
            />
          )}
        </svg>
      </div>
    );
  }

  return (
    <div
      className="flex h-[54px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded text-muted ring-1 ring-inset ring-hairline"
      data-selection-preview-thumb="fallback"
      style={CHECKER_STYLE}
    >
      <MousePointerSquareDashed aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
    </div>
  );
}

function cleanOptionLabel(entry: SavedSelection): string {
  return `${entry.name} · ${dimensionText(entry.bounds.w, entry.bounds.h, '')}`;
}

/** Load and Manage own continuing visits; Save, Delete and the explicit fallback retain the compact form. */
export function SavedSelectionDialog() {
  return <SavedSelectionManagementHost fallback={<SavedSelectionLoadWorkflowHost compact={<SavedSelectionCompactDialog />} />} />;
}

/** The form reviews the exact request captured before the lazy dialog loads. */
function SavedSelectionCompactDialog() {
  const request = useEditorStore((state) => {
    const candidate = state.savedSelectionDialogRequest;
    return candidate && savedSelectionRequestIsCurrent(candidate, state) ? candidate : null;
  });
  const mode = request?.mode ?? null;
  const document = request?.document.deref() ?? null;
  const hasDocument = document !== null;
  const activeSelection = document?.selection ?? null;
  const activeBounds = activeSelection?.bounds ?? null;
  const hasSelection = Boolean(activeBounds);
  const savedSelections = request?.entries.deref() ?? EMPTY_SAVED_SELECTIONS;
  const closeDialog = useEditorStore((state) => state.openSavedSelectionDialog);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const sourceSelectRef = useRef<HTMLButtonElement>(null);
  const nameHelperId = useId();
  const [name, setName] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [combineMode, setCombineMode] = useState<SelectionCombineMode>('replace');
  const [invert, setInvert] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const selectedIndex = savedSelections.findIndex((entry) => entry.id === selectedId);
  const selected = selectedIndex === -1 ? null : savedSelections[selectedIndex];

  const livePreviewUrl = useMemo(
    () => (mode === 'save' ? buildLiveSelectionPreviewDataUrl(activeSelection) : null),
    [activeSelection, mode],
  );
  const liveCoverage = useMemo(
    () => (mode === 'save' && activeSelection?.bounds ? estimateSelectionCoverage(activeSelection) : 0),
    [activeSelection, mode],
  );
  const selectedPreviewUrl = useMemo(
    () => (mode === 'load' || mode === 'delete' ? buildSavedSelectionPreviewDataUrl(selected, mode === 'load' && invert) : null),
    [invert, mode, selected],
  );

  const [formRequest, setFormRequest] = useState<SavedSelectionDialogRequest | null>(null);
  if (request !== formRequest) {
    setFormRequest(request);
    setName('');
    setInvert(false);
    setCombineMode('replace');
    setMessage(null);
    setSelectedId(savedSelections[0]?.id ?? '');
  }

  if (!mode || mode === 'manage' || !request) return null;

  const options = savedSelections.map((entry) => {
    const label = cleanOptionLabel(entry);
    return { label, title: label, value: entry.id };
  });
  // What Save would do with the name exactly as typed, derived through the same
  // normalization the store compares on, so the form cannot promise a new slot
  // while the store replaces an old one.
  const saveOutcome = savedSelectionSaveOutcome(name, savedSelections);
  const atCapacity = savedSelectionAtCapacity(saveOutcome, savedSelections.length);
  const title = SAVED_SELECTION_DIALOG_COPY.titles[mode];
  const capacityLabel = savedSelectionCapacityLabel(savedSelections.length);
  const documentMeta = document
    ? [document.name, dimensionText(document.width, document.height, '')].filter(Boolean).join(' · ')
    : '';
  const subtitle = mode === 'save'
    ? [documentMeta, capacityLabel].filter(Boolean).join(' · ')
    : documentMeta || capacityLabel;
  const headerIcon = mode === 'save' ? BookmarkPlus : mode === 'delete' ? Trash2 : MousePointerSquareDashed;
  const headerTone = mode === 'delete' ? 'danger' : 'tool';
  const canSubmit = mode === 'save' ? hasDocument && hasSelection && !atCapacity : selected !== null;
  const closeOwned = () => closeDialog(null, request);
  const submit = () => {
    const store = useEditorStore.getState();
    if (!savedSelectionRequestIsCurrent(request, store)) return;
    try {
      const result = mode === 'save'
        ? store.saveActiveSelection(name, request)
        : mode === 'delete' && selected
          ? store.deleteSavedSelection(selected.id, request)
          : selected ? store.loadSavedSelection(selected.id, { invert, mode: combineMode, reviewRequest: request }) : 'not-found';
      if (result === 'saved' || result === 'deleted' || result === 'loaded') {
        closeOwned();
        return;
      }
      if (!savedSelectionRequestIsCurrent(request, useEditorStore.getState())) return;
      setMessage((mode === 'save' ? SAVE_MESSAGES : LOAD_MESSAGES)[result]
        ?? (mode === 'save' ? SAVED_SELECTION_SAVE_FAILURE : mode === 'delete' ? SAVED_SELECTION_DELETE_FAILURE : SAVED_SELECTION_LOAD_FAILURE));
    } catch {
      if (savedSelectionRequestIsCurrent(request, useEditorStore.getState())) setMessage(SAVED_SELECTION_METADATA_COPY.unconfirmed);
    }
  };

  const activeSizeLine = activeBounds
    ? dimensionText(activeBounds.w, activeBounds.h)
      + (activeSelection && activeSelection.feather > 0 ? ` · Feather ${numberText(activeSelection.feather, 1)} px` : '')
    : '';
  const isFullCanvas = Boolean(
    activeBounds
    && document
    && activeBounds.x === 0
    && activeBounds.y === 0
    && activeBounds.w === document.width
    && activeBounds.h === document.height
    && liveCoverage >= 0.995,
  );
  const activeCoverageLine = activeBounds
    ? isFullCanvas
      ? 'Full canvas'
      : `${percentText(liveCoverage)} of canvas · at (${activeBounds.x.toString()}, ${activeBounds.y.toString()})`
    : '';

  const storedFacts: DialogFact[] = savedSelections.map((entry) => {
    const isReplacing = saveOutcome.kind === 'replace' && saveOutcome.entry.id === entry.id;
    return {
      glyph: isReplacing ? TriangleAlert : SquareDashed,
      label: entry.name,
      tone: isReplacing ? 'warn' : 'muted',
      value: dimensionText(entry.bounds.w, entry.bounds.h, ''),
    };
  });

  // The stored order is the slot order, and the slot number is the only handle
  // automation steps have on a stored selection — kept under Details for support
  // so main controls stay free of slot/RLE/KB jargon while remaining inspectable.
  const saveSupportFacts: DialogFact[] = savedSelections.map((entry, index) => ({
    label: `Slot ${(index + 1).toString()} · ${entry.name}`,
    tone: 'muted',
    value: savedSelectionSummary(entry),
  }));
  if (activeBounds) {
    saveSupportFacts.push({
      label: 'Active bounds',
      tone: 'muted',
      value: `${dimensionText(activeBounds.w, activeBounds.h)} at (${activeBounds.x.toString()}, ${activeBounds.y.toString()})`,
    });
  }
  if (saveSupportFacts.length === 0) {
    saveSupportFacts.push({
      label: SAVED_SELECTION_STORED_HEADING,
      tone: 'muted',
      value: capacityLabel,
    });
  }

  const selectedSupportFacts: DialogFact[] = selected
    ? [
        { label: 'Automation slot', tone: 'muted', value: `Slot ${(selectedIndex + 1).toString()}` },
        { label: 'Stored mask', tone: 'muted', value: savedSelectionSummary(selected) },
      ]
    : [];

  const selectedSizeLine = selected
    ? dimensionText(selected.bounds.w, selected.bounds.h)
      + (selected.feather > 0 ? ` · Feather ${numberText(selected.feather, 1)} px` : '')
    : '';

  const actionLabel = mode === 'save'
    ? savedSelectionSaveActionLabel(saveOutcome)
    : mode === 'load' ? 'Load Selection' : 'Delete Selection';

  const hasNameHelper = saveOutcome.kind === 'replace' || atCapacity || !name.trim();

  const footer = (
    <>
      <button
        className={mode === 'delete' ? CONFIRM_CANCEL_BUTTON_CLASS : DIALOG_CANCEL_BUTTON_CLASS}
        onClick={closeOwned}
        type="button"
      >
        Cancel
      </button>
      <button
        className={mode === 'delete' ? DANGER_SUBMIT_BUTTON_CLASS : DIALOG_SUBMIT_BUTTON_CLASS}
        data-dialog-form-submit
        disabled={!canSubmit}
        onClick={() => {
          if (canSubmit) submit();
        }}
        type="button"
      >
        {actionLabel}
      </button>
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={headerIcon}
      // Without this the header close IconButton is the first focusable node, so
      // the one dialog whose job is to take a typed name opened on the button
      // that throws the typing away.
      initialFocusRef={mode === 'save' ? nameInputRef : sourceSelectRef}
      onOpenChange={(open) => { if (!open) closeOwned(); }}
      open
      subtitle={subtitle}
      title={title}
      tone={headerTone}
    >
      <form
        className="space-y-4"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
        }}
        onSubmit={(event) => {
          event.preventDefault();

          if (canSubmit) {
            submit();
          }
        }}
      >
        {mode === 'save' ? (
          <>
            {hasSelection && activeSelection && activeBounds ? (
              <section
                aria-label="Active selection preview"
                className="flex items-center gap-3 rounded-floating bg-control-fill p-3"
                data-saved-selection-preview-card="true"
              >
                <SelectionMaskThumb
                  alt="Preview of active selection"
                  bounds={activeBounds}
                  canvasHeight={activeSelection.height}
                  canvasWidth={activeSelection.width}
                  dataUrl={livePreviewUrl}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="break-words text-[13px] font-medium leading-4 text-primary">Active selection</p>
                  <p className="break-words text-[12px] leading-4 tabular-nums text-secondary">{activeSizeLine}</p>
                  <p className="break-words text-[11px] leading-4 tabular-nums text-muted">{activeCoverageLine}</p>
                </div>
              </section>
            ) : (
              <div
                className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2.5 text-[12px] leading-5 text-primary"
                role="status"
              >
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                <p className="min-w-0 flex-1">{SAVE_MESSAGES['no-selection']}</p>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-secondary" htmlFor="saved-selection-name">
                Name
              </label>
              <input
                aria-describedby={hasNameHelper ? nameHelperId : undefined}
                className={FIELD_CLASS}
                id="saved-selection-name"
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setMessage(null);
                }}
                placeholder={saveOutcome.kind === 'create' ? saveOutcome.name : 'Selection name'}
                ref={nameInputRef}
                value={name}
              />
              {saveOutcome.kind === 'replace' ? (
                <div
                  className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary"
                  id={nameHelperId}
                  role="status"
                >
                  <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="break-words font-medium">
                      {`${SAVED_SELECTION_REPLACES_LABEL} ${savedSelectionSavesAsLine(saveOutcome.entry.name)} (${dimensionText(saveOutcome.entry.bounds.w, saveOutcome.entry.bounds.h, '')})`}
                    </p>
                    <p className="text-[11px] leading-4 text-secondary">{SAVED_SELECTION_REPLACE_WARNING}</p>
                  </div>
                </div>
              ) : atCapacity ? (
                <div
                  className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary"
                  id={nameHelperId}
                  role="status"
                >
                  <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                  <p className="min-w-0 flex-1">{SAVE_MESSAGES.full}</p>
                </div>
              ) : !name.trim() ? (
                <p className="text-[11px] leading-4 text-muted" id={nameHelperId} role="status">
                  {`Leave blank to save as ${savedSelectionSavesAsLine(saveOutcome.name)}.`}
                </p>
              ) : null}
            </div>

            {savedSelections.length > 0 ? (
              <section aria-labelledby="saved-selection-stored-heading" className="space-y-1.5">
                <span className={`block ${DIALOG_SECTION_LABEL_CLASS}`} id="saved-selection-stored-heading">
                  {SAVED_SELECTION_STORED_HEADING}
                </span>
                <DialogChecklist facts={storedFacts} label={SAVED_SELECTION_STORED_HEADING} />
              </section>
            ) : null}

            <DialogDetails summary="Details for support">
              <div className="space-y-2">
                <DialogChecklist facts={saveSupportFacts} label="Selection details for support" />
                <div className="space-y-1 px-1 text-[11px] leading-4 text-muted">
                  <p>{SAVED_SELECTION_DIALOG_COPY.descriptions.save}</p>
                  {saveOutcome.kind === 'replace' ? (
                    <p className="break-words">{savedSelectionSlotAddressLine(saveOutcome.slot)}</p>
                  ) : null}
                </div>
              </div>
            </DialogDetails>
          </>
        ) : null}

        {mode === 'save' ? null : options.length === 0 ? (
          <DialogEmptyState
            icon={mode === 'delete' ? Trash2 : MousePointerSquareDashed}
            message={SAVED_SELECTION_DIALOG_COPY.empty}
          />
        ) : (
          <>
            {selected ? (
              <section
                aria-label="Stored selection preview"
                className="flex items-center gap-3 rounded-floating bg-control-fill p-3"
                data-saved-selection-preview-card="true"
              >
                <SelectionMaskThumb
                  alt={mode === 'load' && invert ? `Inverted preview of ${selected.name}` : `Preview of ${selected.name}`}
                  bounds={selected.bounds}
                  canvasHeight={selected.height}
                  canvasWidth={selected.width}
                  dataUrl={selectedPreviewUrl}
                  invert={mode === 'load' && invert}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 truncate text-[13px] font-medium text-primary">{selected.name}</span>
                    {mode === 'load' && invert ? (
                      <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-accent-surface px-2.5 text-[12px] font-medium text-primary">
                        Inverted
                      </span>
                    ) : null}
                  </div>
                  {selectedSizeLine ? (
                    <p className="break-words text-[12px] leading-4 tabular-nums text-secondary">{selectedSizeLine}</p>
                  ) : null}
                </div>
              </section>
            ) : null}

            <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-x-2 gap-y-2.5">
              <span className="text-[12px] text-secondary">Source</span>
              <Select
                className={SELECT_SINGLE_LINE_CLASS}
                label="Stored selection"
                onChange={(value) => {
                  setSelectedId(value);
                  setMessage(null);
                }}
                options={options}
                triggerRef={sourceSelectRef}
                value={selectedId}
              />
              {mode === 'load' ? (
                <>
                  <span className="text-[12px] text-secondary">Combine</span>
                  <div className="min-w-0 overflow-x-auto">
                    <ToggleGroup
                      coarse="floor"
                      items={COMBINE_ITEMS}
                      label="Stored selection combine mode"
                      onValueChange={(value) => setCombineMode(value as SelectionCombineMode)}
                      value={combineMode}
                    />
                  </div>
                </>
              ) : null}
            </div>

            {mode === 'load' ? (
              <Checkbox
                checked={invert}
                id="saved-selection-invert"
                label="Invert the stored selection before combining"
                onChange={(event) => setInvert(event.currentTarget.checked)}
              />
            ) : null}

            {selected ? (
              <DialogDetails summary="Details for support">
                <div className="space-y-2">
                  <DialogChecklist facts={selectedSupportFacts} label="Selection details for support" />
                  <div className="space-y-1 px-1 text-[11px] leading-4 text-muted">
                    <p className="break-words">{savedSelectionSlotAddressLine(selectedIndex + 1)}</p>
                    <p>{SAVED_SELECTION_DIALOG_COPY.descriptions[mode]}</p>
                  </div>
                </div>
              </DialogDetails>
            ) : null}
          </>
        )}

        {message ? (
          <div
            className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary"
            role="alert"
          >
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
            <p className="min-w-0 flex-1">{message}</p>
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
