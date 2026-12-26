import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { MousePointerSquareDashed, TriangleAlert } from 'lucide-react';

import {
  decodeSavedSelectionCoverage,
  EMPTY_SAVED_SELECTIONS,
  type SavedSelection,
} from '@/model/SavedSelection';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { Checkbox, Select, ToggleGroup } from '@/ui/primitives';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { SAVED_SELECTION_DIALOG_COPY, savedSelectionSlotAddressLine } from '@/ui/dialogs/savedSelectionDialogCopy';
import { SAVED_SELECTION_RETURN_COPY } from '@/ui/dialogs/savedSelectionReturn';
import { selectionPreviewInk } from '@/ui/dialogs/selectionPreviewInk';
import { SAVED_SELECTION_LOAD_REVIEW_COPY as COPY } from './savedSelectionLoadReviewCopy';
import type { LoadRow } from './savedSelectionLoadReviewModel';
import { useSavedSelectionLoadWorkflow } from './useSavedSelectionLoadWorkflow';

export interface SavedSelectionLoadReviewProps {
  request: SavedSelectionDialogRequest;
  surfaceRef: RefObject<HTMLElement>;
  actions: HTMLElement | null;
  admit: () => boolean;
  renewed: (request: SavedSelectionDialogRequest) => void;
  loaded: () => void;
}

const PREVIEW_W = 144;
const PREVIEW_H = 108;
const MAX_DECODE_PIXELS = 2_000_000;

const CHECKER_STYLE: CSSProperties = {
  backgroundColor: 'var(--bg-inset)',
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '10px 10px',
};

const SELECT_SINGLE_LINE_CLASS =
  'w-full min-w-0 [&>span:first-child]:min-w-0 [&>span:first-child]:truncate [&>span:first-child]:text-left [&>svg]:shrink-0';

function parseDimensionsFromLabel(label: string): string | null {
  const afterDash = label.split(' — ')[1];
  if (!afterDash) return null;
  const dims = afterDash.split(' · ')[0]?.trim();
  return dims || null;
}

function formatOptionLabel(row: LoadRow, entry: SavedSelection | undefined): string {
  if (entry) return COPY.optionLabel(row.name, entry.bounds.w, entry.bounds.h);
  const dims = parseDimensionsFromLabel(row.label);
  return dims ? `${row.name} · ${dims}` : row.name;
}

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

function buildSelectionPreviewDataUrl(entry: SavedSelection | undefined, invert: boolean): string | null {
  if (!entry || entry.width <= 0 || entry.height <= 0) return null;
  if (entry.bounds.w * entry.bounds.h > MAX_DECODE_PIXELS) return null;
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

  const coverage = decodeSavedSelectionCoverage(entry);
  if (!coverage) return null;

  const rect = fitRect(entry.width, entry.height, PREVIEW_W, PREVIEW_H);
  const image = context.createImageData(PREVIEW_W, PREVIEW_H);
  const data = image.data;
  const { x: bx, y: by, w: bw, h: bh } = entry.bounds;
  const alphaGrid = new Uint8Array(rect.w * rect.h);
  const [red, green, blue] = selectionPreviewInk();

  for (let py = 0; py < rect.h; py += 1) {
    const sy = Math.min(entry.height - 1, Math.floor(((py + 0.5) * entry.height) / rect.h));
    for (let px = 0; px < rect.w; px += 1) {
      const sx = Math.min(entry.width - 1, Math.floor(((px + 0.5) * entry.width) / rect.w));
      let cov = 0;
      if (sx >= bx && sx < bx + bw && sy >= by && sy < by + bh) {
        cov = coverage[(sy - by) * bw + (sx - bx)] ?? 0;
      }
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

  // Emphasize the selection boundary by 1 px so subtle or full-frame edges read at thumbnail size.
  for (let py = 0; py < rect.h; py += 1) {
    for (let px = 0; px < rect.w; px += 1) {
      const idx = py * rect.w + px;
      if (alphaGrid[idx] !== 1) continue;
      const onEdge =
        px === 0 ||
        py === 0 ||
        px === rect.w - 1 ||
        py === rect.h - 1 ||
        alphaGrid[idx - 1] === 0 ||
        alphaGrid[idx + 1] === 0 ||
        alphaGrid[idx - rect.w] === 0 ||
        alphaGrid[idx + rect.w] === 0;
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

function SelectionPreviewThumb({
  entry,
  invert,
  name,
}: {
  entry: SavedSelection | undefined;
  invert: boolean;
  name: string;
}) {
  const dataUrl = useMemo(() => buildSelectionPreviewDataUrl(entry, invert), [entry, invert]);
  const alt = COPY.previewAlt(name, invert);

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

  if (entry && entry.width > 0 && entry.height > 0) {
    const rect = fitRect(entry.width, entry.height, 72, 54);
    const sx = rect.x + (entry.bounds.x / entry.width) * rect.w;
    const sy = rect.y + (entry.bounds.y / entry.height) * rect.h;
    const sw = Math.max(2, (entry.bounds.w / entry.width) * rect.w);
    const sh = Math.max(2, (entry.bounds.h / entry.height) * rect.h);
    const invertedPath =
      `M ${rect.x} ${rect.y} H ${rect.x + rect.w} V ${rect.y + rect.h} H ${rect.x} Z ` +
      `M ${sx} ${sy} H ${sx + sw} V ${sy + sh} H ${sx} Z`;

    return (
      <div
        className="flex h-[54px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded ring-1 ring-inset ring-hairline"
        data-selection-preview-thumb="svg"
        style={CHECKER_STYLE}
      >
        <svg aria-label={alt} className="block h-full w-full" role="img" viewBox="0 0 72 54">
          {invert ? (
            <path d={invertedPath} fill="var(--accent)" fillOpacity={0.5} fillRule="evenodd" stroke="var(--accent)" strokeLinejoin="round" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ) : (
            <rect
              fill="var(--accent)"
              fillOpacity={0.5}
              height={sh}
              stroke="var(--accent)"
              strokeLinejoin="round"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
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

/** Choosers contain detached metadata only; Apply is the sole native mutation gesture. */
export function SavedSelectionLoadReview(props: SavedSelectionLoadReviewProps) {
  const { view, change, showCurrent, apply } = useSavedSelectionLoadWorkflow(props);
  const entries = props.request?.entries?.deref?.() ?? EMPTY_SAVED_SELECTIONS;
  const entryById = useMemo(() => {
    const map = new Map<string, SavedSelection>();
    for (const entry of entries) map.set(entry.id, entry);
    return map;
  }, [entries]);

  const selected = view.rows.find((row) => row.id === view.sourceId);
  const selectedEntry = selected ? entryById.get(selected.id) : undefined;
  // With nothing stored there is nothing to choose, combine or invert: the
  // empty state says why and how to store one, and Apply is not offered.
  const hasRows = view.rows.length > 0;
  // Choosing changes only this dialog, so it goes on while the window is away; Load itself waits for `view.ready`.
  const live = view.ready || view.hold === 'away';

  // The host focuses Cancel while this review loads. Enter should load the selection, so hand that focus to Apply
  // once it exists; focus the person has moved since stays where they put it.
  const applyRef = useRef<HTMLButtonElement>(null);
  const handedFocusRef = useRef(false);
  const actions = props.actions;
  const offersApply = Boolean(actions) && live && selected !== undefined;
  useEffect(() => {
    if (!offersApply || handedFocusRef.current) return;
    handedFocusRef.current = true;
    if (actions?.parentElement?.contains(globalThis.document.activeElement)) applyRef.current?.focus();
  }, [actions, offersApply]);

  // Load can be switched off or replaced under the keyboard: go on at the button that is there now, or at the choice.
  const sourceRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const active = globalThis.document.activeElement;
    if (!handedFocusRef.current || (active !== globalThis.document.body && !active?.matches(':disabled'))) return;
    const button = applyRef.current;
    (button && !button.disabled ? button : sourceRef.current?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
  }, [view.hold, view.sourceId, view.rows]);

  const options = view.rows.map((row) => {
    const label = formatOptionLabel(row, entryById.get(row.id));
    return { value: row.id, label, title: label };
  });

  const selectedSizeLine = selectedEntry
    ? dimensionText(selectedEntry.bounds.w, selectedEntry.bounds.h)
      + (selectedEntry.feather > 0 ? ` · ${COPY.featherValue(selectedEntry.feather)}` : '')
    : selected
      ? parseDimensionsFromLabel(selected.label) ?? ''
      : '';

  const currentSelectionSummary = view.bounds
    ? dimensionText(view.bounds.w, view.bounds.h)
    : view.hasSelection
      ? COPY.empty
      : COPY.none;

  const hasStatus = Boolean(view.applyOutcome || view.message);
  const statusIsWarn = view.hold === 'busy' || view.hold === 'person';

  return (
    <div className="space-y-4">
      {hasRows ? (
        <>
          {selected ? (
            <section
              aria-label={COPY.sourceLabel}
              className="flex items-center gap-3 rounded-floating bg-control-fill p-3"
              data-saved-selection-preview-card="true"
            >
              <SelectionPreviewThumb entry={selectedEntry} invert={view.invert} name={selected.name} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 truncate text-[13px] font-medium text-primary">{selected.name}</span>
                  {view.invert ? (
                    <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-accent-surface px-2.5 text-[12px] font-medium text-primary">
                      {COPY.invertedBadge}
                    </span>
                  ) : null}
                </div>
                {selectedSizeLine ? (
                  <p className="break-words text-[12px] leading-4 tabular-nums text-secondary">{selectedSizeLine}</p>
                ) : null}
                <p className="break-words text-[11px] leading-4 tabular-nums text-muted">
                  {`${live ? COPY.current : COPY.lastReviewed} · ${currentSelectionSummary}`}
                </p>
              </div>
            </section>
          ) : null}

          <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-x-2 gap-y-2.5" ref={sourceRef}>
            <span className="text-[12px] text-secondary">{COPY.source}</span>
            <Select
              className={SELECT_SINGLE_LINE_CLASS}
              disabled={!live}
              label={COPY.sourceLabel}
              onChange={(sourceId) => change({ sourceId })}
              options={options}
              value={view.sourceId}
            />
            <span className="text-[12px] text-secondary">{COPY.combine}</span>
            <div className="min-w-0 overflow-x-auto">
              <ToggleGroup
                coarse="floor"
                label={COPY.combineLabel}
                value={view.mode}
                items={SAVED_SELECTION_DIALOG_COPY.combineItems.map((item) => ({ ...item, disabled: !live }))}
                onValueChange={(value) => {
                  if (value === 'replace' || value === 'add' || value === 'subtract' || value === 'intersect') {
                    change({ mode: value });
                  }
                }}
              />
            </div>
          </div>

          <Checkbox
            checked={view.invert}
            disabled={!live}
            id="continuing-saved-selection-invert"
            label={COPY.invert}
            onChange={(event) => change({ invert: event.currentTarget.checked })}
          />

          <DialogDetails summary={COPY.detailsSummary}>
            <div className="space-y-1 px-1 text-[11px] leading-4 text-muted">
              <p>{SAVED_SELECTION_DIALOG_COPY.loadDescription}</p>
              {selected ? <p className="break-words">{savedSelectionSlotAddressLine(selected.slot)}</p> : null}
            </div>
          </DialogDetails>
        </>
      ) : (
        <DialogEmptyState spot="selection" message={SAVED_SELECTION_DIALOG_COPY.empty} />
      )}

      <div
        aria-atomic="true"
        className={
          hasStatus
            ? 'flex items-start gap-2 rounded-floating px-3 py-2 text-[12px] leading-5 text-primary ' +
              (statusIsWarn ? 'bg-warn-surface' : 'bg-control-fill')
            : '!mt-0 sr-only'
        }
        role="status"
      >
        {statusIsWarn ? (
          <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
        ) : null}
        <div className="min-w-0 flex-1 break-words">
          {view.applyOutcome ? <p>{view.applyOutcome}</p> : null}
          {view.message ? <p>{view.message}</p> : null}
        </div>
      </div>

      {props.actions && (hasRows || view.hold === 'person')
        ? createPortal(
            <>
              {view.hold !== 'person' ? (
                <button
                  className={DIALOG_SUBMIT_BUTTON_CLASS}
                  disabled={!selected || view.hold === 'busy'}
                  ref={applyRef}
                  type="button"
                  onClick={() => apply(view.decision)}
                >
                  {COPY.apply}
                </button>
              ) : (
                <button className={DIALOG_SUBMIT_BUTTON_CLASS} ref={applyRef} type="button" onClick={showCurrent}>
                  {SAVED_SELECTION_RETURN_COPY.show}
                </button>
              )}
            </>,
            props.actions,
          )
        : null}
    </div>
  );
}
