import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from 'react';

import { clsx } from 'clsx';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Spline } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';

import { rasterizeVectorLayerDisabledReason, vectorPathToSelectionDisabledReason } from '@/lib/shell/adjustPanelState';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { vectorSectionDisabledReason } from '@/lib/shell/adjustPanelNotes';
import { vectorLayerKindLabel } from '@/lib/vector/vectorLayer';
import { vectorContentSummary } from '@/lib/vector/vectorPanelOptions';
import { nudgeVectorAnchorInDocument } from '@/lib/vector/vectorAnchorNudge';
import { anchorAt, deleteVectorAnchor, sameAnchorRef, type VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import { convertVectorAnchor, vectorSelectionSummary } from '@/lib/vector/vectorAnchorEdit';
import type { Document } from '@/model/Document';
import { createId, findLayerById, type Layer } from '@/model/Layer';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { QrCode, Rasterize } from '@/ui/icons/glyphs/layer';
import { ToSelection } from '@/ui/icons/glyphs/selection';
import { useCodeDialogStore } from '@/ui/dialogs/codeDialogStore';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';
import { BUTTON_CHIP_GHOST } from '@/ui/primitives/buttonStyles';
import { TextActionButton, TooltipButton } from './inspectorPrimitives';
import { AdjustmentDisclosure } from './AdjustmentDisclosure';
import { VectorShapeStyleSection } from './VectorShapeStyleSection';
import { VECTOR_ANCHOR_NAVIGATION_HELP, VECTOR_STYLE_COPY, vectorAnchorRowLabel, vectorAnchorSelectLabel } from './vectorSectionCopy';

/**
 * Live fill/stroke editing for a shape or path layer.
 *
 * Appearance visits are owned by VectorShapeStyleSection. Anchor controls
 * retain their independent positional canvas selection and native actions.
 */
export function VectorSection({ layer: heldLayer }: { layer: Layer }) {
  // The Adjust panel holds the document from before an opacity drag (`useInspectorDocument`). The shape
  // controls check that they still own the live layer, so a held one would make them let go of the shape.
  const layer = useEditorStore((state) => findLayerById(state.document?.layers, heldLayer.id)) ?? heldLayer;
  const rasterizeVectorLayer = useEditorStore((state) => state.rasterizeVectorLayer);
  const updateVectorContent = useEditorStore((state) => state.updateVectorContent);
  const vectorLayerToSelection = useEditorStore((state) => state.vectorLayerToSelection);
  const vectorSelection = useEditorStore((state) => state.vectorSelection);
  const setVectorSelection = useEditorStore((state) => state.setVectorSelection);
  // A run of nudge clicks is one History row, like a run of canvas arrow keys.
  const nudgeRun = useRef<{
    key: string;
    undoDocument: Document;
    layerId: string;
    anchor: VectorAnchorRef;
    lastDocument: Document | null;
  } | null>(null);
  const navigationHelpId = useId();
  const anchorListRef = useRef<HTMLDivElement>(null);
  const content = layer.vector;

  // An anchor picked on the canvas may sit outside the list's window. Only the list moves:
  // scrollIntoView would drag the whole panel along on every canvas click.
  useEffect(() => {
    const list = anchorListRef.current;
    const row = vectorSelection ? list?.querySelector<HTMLElement>('[aria-current="true"]') : null;
    if (!list || !row) return;
    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top < listBox.top) list.scrollTop -= listBox.top - rowBox.top;
    else if (rowBox.bottom > listBox.bottom) list.scrollTop += rowBox.bottom - listBox.bottom;
  }, [vectorSelection]);

  if (!content) {
    return null;
  }

  const multiShape = content.shapes.length > 1;
  const editDisabledReason = vectorSectionDisabledReason(layer);
  const rasterizeDisabledReason = rasterizeVectorLayerDisabledReason(layer);
  const toSelectionDisabledReason = vectorPathToSelectionDisabledReason(layer);
  const editDisabled = editDisabledReason !== null;

  // IMP33 anchor editing: the panel reflects the canvas Direct Selection (A).
  // The ref is positional, so it is only trusted while it still resolves.
  const selectedAnchor = vectorSelection ? anchorAt(content, vectorSelection) : null;
  const selection = selectedAnchor ? vectorSelection : null;
  const anchorRefs = content.shapes.flatMap((candidate, shapeIndex) => (
    candidate.path.subpaths.flatMap((subpath, subpathIndex) => (
      subpath.anchors.map((_, anchorIndex) => ({ shapeIndex, subpathIndex, anchorIndex }))
    ))
  ));
  const selectionDisabledReason = editDisabledReason
    ?? (selection === null ? 'Select an anchor in the navigator first' : null);
  // Delete previews its own refusal so the reason is visible BEFORE the click:
  // the pure op returns null rather than leaving a subpath below its minimum.
  const deletePreview = selection ? deleteVectorAnchor(content, selection) : null;
  const deleteDisabledReason = selectionDisabledReason
    ?? (deletePreview === null ? VECTOR_STYLE_COPY.deleteAnchorBlocked : null);
  const selectedAnchorIsSmooth = Boolean(selectedAnchor && (selectedAnchor.hIn ?? selectedAnchor.hOut));
  const nudgeSelectedAnchor = (dx: number, dy: number) => {
    if (!selection || !selectedAnchor || editDisabled) {
      return;
    }

    // Settle any pending raster commit first, so the snapshot below (and the run's undo target)
    // includes it; flushing inside updateVectorContent would let Undo silently revert it.
    flushPendingRasterCommit();

    // Continue the run only while History's top still carries its key, the layer and anchor are
    // unchanged, and the document is the one the run last wrote; otherwise its pre-run document
    // is stale and must never become an undo target.
    const state = useEditorStore.getState();
    const document = state.document;
    if (!document) return;
    const liveLayer = document.layers.find((candidate) => candidate.id === layer.id);
    const liveContent = liveLayer?.vector;
    if (!liveLayer || !liveContent) return;
    const next = nudgeVectorAnchorInDocument(liveContent, liveLayer, selection, { x: dx, y: dy });

    if (!next || next === liveContent) {
      return;
    }
    const topKey = state.history.undoStack[state.history.undoStack.length - 1]?.coalesceKey ?? null;
    let run = nudgeRun.current;
    if (
      !run
      || run.key !== topKey
      || run.layerId !== layer.id
      || !sameAnchorRef(run.anchor, selection)
      || run.lastDocument !== document
    ) {
      run = { key: createId('vector-nudge'), undoDocument: document, layerId: layer.id, anchor: selection, lastDocument: null };
      nudgeRun.current = run;
    }

    updateVectorContent(layer.id, next, 'Nudge anchor', { coalesceKey: run.key, undoDocument: run.undoDocument });
    run.lastDocument = useEditorStore.getState().document;
  };

  const selectedAnchorPosition = selection
    ? anchorRefs.findIndex((ref) => (
      ref.shapeIndex === selection.shapeIndex
      && ref.subpathIndex === selection.subpathIndex
      && ref.anchorIndex === selection.anchorIndex
    ))
    : -1;
  const selectAdjacentAnchor = (direction: -1 | 1) => {
    const fallback = direction === -1 ? anchorRefs.length - 1 : 0;
    const nextIndex = selectedAnchorPosition === -1 ? fallback : selectedAnchorPosition + direction;
    const next = anchorRefs[nextIndex];

    if (next) {
      setVectorSelection(next);
    }
  };
  const handleAnchorRowKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      return;
    }

    let nextIndex: number;

    if (event.key === 'ArrowUp') {
      nextIndex = Math.max(0, index - 1);
    } else if (event.key === 'ArrowDown') {
      nextIndex = Math.min(anchorRefs.length - 1, index + 1);
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = anchorRefs.length - 1;
    } else {
      return;
    }

    const next = anchorRefs[nextIndex];
    if (!next) return;
    event.preventDefault();
    const list = event.currentTarget.closest('[data-vector-anchor-list]');
    const nextButton = list?.querySelector<HTMLButtonElement>(`[data-vector-anchor-index="${nextIndex}"]`);
    setVectorSelection(next);
    nextButton?.focus();
  };

  const code = content.code;
  if (code) {
    const isQr = code.kind === 'qr';
    const qrLabels: Record<string, string> = { url: 'Link', text: 'Text', wifi: 'Wi-Fi', contact: 'Contact', email: 'Email', phone: 'Phone' };
    const kindText = isQr
      ? (qrLabels[code.qrType ?? 'url'] ?? 'QR code')
      : (code.kind === 'ean13' ? 'EAN-13' : code.kind === 'upca' ? 'UPC-A' : 'Code 128');
    const previewValue = (
      code.fields.url || code.fields.ssid || code.fields.name || code.fields.to
      || code.fields.phone || code.fields.text || code.fields.value || ''
    ).trim();

    return (
      <div className="space-y-2" data-inspector-primary="vector">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold text-primary">{vectorLayerKindLabel(content)}</span>
          <span className="numeric text-[11px] text-secondary">{kindText}</span>
        </div>

        {previewValue ? (
          <p className="truncate rounded bg-inset px-2 py-1.5 font-mono text-[11px] text-secondary" title={previewValue}>
            {previewValue}
          </p>
        ) : null}

        <TooltipButton
          className="btn btn-quiet focus-ring mo-press flex h-8 w-full items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
          disabled={editDisabled}
          label={isQr ? 'Edit QR Code' : 'Edit Barcode'}
          onClick={() => useCodeDialogStore.getState().openEdit(layer.id)}
          tooltip={editDisabledReason ?? (isQr ? 'Change what the QR code holds, its style or logo' : 'Change the barcode value, format or colors')}
        >
          <QrCode aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {isQr ? 'Edit QR Code…' : 'Edit Barcode…'}
        </TooltipButton>

        <div className="flex items-center justify-between">
          <TooltipIconButton
            className="-ml-1.5"
            disabled={toSelectionDisabledReason !== null}
            label="Vector path to selection"
            onClick={() => vectorLayerToSelection(layer.id)}
            side="bottom"
            size="sm"
            tooltip={toSelectionDisabledReason ?? VECTOR_STYLE_COPY.wholeSelection}
          >
            <ToSelection aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          <TooltipButton
            className={BUTTON_CHIP_GHOST}
            disabled={rasterizeDisabledReason !== null}
            label="Rasterize vector layer"
            onClick={() => rasterizeVectorLayer(layer.id)}
            tooltip={rasterizeDisabledReason ?? VECTOR_STYLE_COPY.wholeRasterize}
          >
            <Rasterize aria-hidden="true" className="h-4 w-4" />
            {VECTOR_STYLE_COPY.rasterize}
          </TooltipButton>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2" data-inspector-primary="vector">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold text-primary">{vectorLayerKindLabel(content)}</span>
        <span className="numeric text-[11px] text-secondary">{vectorContentSummary(content)}</span>
      </div>

      <VectorShapeStyleSection layer={layer} selection={vectorSelection} />

      {multiShape ? <p className="text-[11px] leading-4 text-muted">{VECTOR_STYLE_COPY.wholeLayer}</p> : null}
      <div className="flex items-center justify-between">
        <TooltipIconButton
          className="-ml-1.5"
          disabled={toSelectionDisabledReason !== null}
          label="Vector path to selection"
          onClick={() => vectorLayerToSelection(layer.id)}
          side="bottom"
          size="sm"
          tooltip={toSelectionDisabledReason ?? VECTOR_STYLE_COPY.wholeSelection}
        >
          <ToSelection aria-hidden="true" className="h-4 w-4" />
        </TooltipIconButton>
        <TooltipButton
          className={BUTTON_CHIP_GHOST}
          disabled={rasterizeDisabledReason !== null}
          label="Rasterize vector layer"
          onClick={() => rasterizeVectorLayer(layer.id)}
          tooltip={rasterizeDisabledReason ?? VECTOR_STYLE_COPY.wholeRasterize}
        >
          <Rasterize aria-hidden="true" className="h-4 w-4" />
          {VECTOR_STYLE_COPY.rasterize}
        </TooltipButton>
      </div>

      <AdjustmentDisclosure id="vector-points" reveal={selection !== null} title="Points" summary={anchorRefs.length}>
      <div aria-label="Anchor navigator" className="space-y-1" role="group">
        <p className="sr-only" id={navigationHelpId}>{VECTOR_ANCHOR_NAVIGATION_HELP}</p>
        <div className="grid grid-cols-[28px_minmax(0,1fr)_28px] items-center gap-1 [@media(pointer:coarse)]:grid-cols-[44px_minmax(0,1fr)_44px] [@media(pointer:coarse)]:[&>button]:h-11 [@media(pointer:coarse)]:[&>[role=button]]:h-11">
          <TextActionButton
            disabled={anchorRefs.length === 0 || selectedAnchorPosition === 0}
            icon={<ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />}
            label="Previous anchor"
            onClick={() => selectAdjacentAnchor(-1)}
            tooltip="Select the previous anchor"
          />
          <span className="numeric truncate text-center text-[11px] text-secondary">{vectorSelectionSummary(content, selection)}</span>
          <TextActionButton
            disabled={anchorRefs.length === 0 || selectedAnchorPosition === anchorRefs.length - 1}
            icon={<ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />}
            label="Next anchor"
            onClick={() => selectAdjacentAnchor(1)}
            tooltip="Select the next anchor"
          />
        </div>
        <div
          aria-describedby={navigationHelpId}
          aria-label="Anchors"
          className={clsx(
            // Four rows and a cut fifth, so a long path neither buries the controls below nor hides that it scrolls.
            'grid max-h-36 gap-1 overflow-y-auto overscroll-contain p-0.5 [@media(pointer:coarse)]:[&_button]:min-h-11',
            multiShape ? 'grid-cols-1' : 'grid-cols-2',
          )}
          data-vector-anchor-list
          ref={anchorListRef}
          role="list"
        >
          {anchorRefs.map((ref, index) => {
            const anchor = anchorAt(content, ref);
            const spot = anchor && trySourceToDocumentPoint(layer, anchor);
            const selected = selection !== null
              && selection.shapeIndex === ref.shapeIndex
              && selection.subpathIndex === ref.subpathIndex
              && selection.anchorIndex === ref.anchorIndex;
            const tabStop = selectedAnchorPosition === -1 ? index === 0 : selected;
            const label = vectorAnchorSelectLabel(ref, index, anchorRefs.length, multiShape);

            return (
              <div key={`${ref.shapeIndex}-${ref.subpathIndex}-${ref.anchorIndex}`} role="listitem">
                <button
                  aria-current={selected ? 'true' : undefined}
                  aria-label={label}
                  className={clsx(
                    'focus-ring flex w-full items-center rounded px-2 text-[12px] transition-colors duration-150 ease-pro',
                    multiShape ? 'min-h-9 gap-2 py-1' : 'h-7 justify-between',
                    selected ? 'bg-accent-surface font-medium text-primary' : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary',
                  )}
                  data-vector-anchor-index={index}
                  onClick={() => setVectorSelection(ref)}
                  onKeyDown={(event) => handleAnchorRowKeyDown(event, index)}
                  tabIndex={tabStop ? 0 : -1}
                  type="button"
                >
                  <span className={multiShape ? 'min-w-0 flex-1' : 'numeric'}>
                    {multiShape ? null : <span className="sr-only">Anchor </span>}{vectorAnchorRowLabel(ref, index, multiShape)}
                  </span>
                  <span className="numeric shrink-0 text-[11px] text-muted">
                    {spot ? `${Math.round(spot.x).toString()}, ${Math.round(spot.y).toString()}` : ''}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
        <div className="grid grid-cols-4 gap-1 [@media(pointer:coarse)]:[&>button]:h-11 [@media(pointer:coarse)]:[&>[role=button]]:h-11">
          {([
            ['Nudge selected anchor left', ArrowLeft, -1, 0],
            ['Nudge selected anchor up', ArrowUp, 0, -1],
            ['Nudge selected anchor down', ArrowDown, 0, 1],
            ['Nudge selected anchor right', ArrowRight, 1, 0],
          ] as const).map(([label, Icon, dx, dy]) => (
            <TextActionButton
              disabled={selectionDisabledReason !== null}
              icon={<Icon aria-hidden="true" className="h-3.5 w-3.5" />}
              key={label}
              label={label}
              onClick={() => nudgeSelectedAnchor(dx, dy)}
              tooltip={selectionDisabledReason ?? label}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1">
        <VectorCommandButton
          caption={selectedAnchorIsSmooth ? VECTOR_STYLE_COPY.makeCorner : VECTOR_STYLE_COPY.makeSmooth}
          disabled={selectionDisabledReason !== null}
          icon={<Spline aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
          onClick={() => {
            if (!selection) {
              return;
            }

            const next = convertVectorAnchor(content, selection);

            // A degenerate tangent converts to itself; refuse the no-op rather
            // than pushing a History entry that changes nothing.
            if (next !== content) {
              updateVectorContent(layer.id, next, 'Convert anchor');
            }
          }}
          tooltip={selectionDisabledReason
            ?? (selectedAnchorIsSmooth ? 'Drop the anchor’s handles' : 'Give the anchor handles that follow its neighbors')}
        />
        <VectorCommandButton
          caption={VECTOR_STYLE_COPY.deleteAnchor}
          disabled={deleteDisabledReason !== null}
          icon={<Trash2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
          onClick={() => {
            if (!selection || !deletePreview) {
              return;
            }

            updateVectorContent(layer.id, deletePreview, 'Delete anchor');
          }}
          tooltip={deleteDisabledReason ?? 'Delete the selected anchor'}
        />
      </div>
      </AdjustmentDisclosure>
    </div>
  );
}

/** A command that says what it does. `label` is only for a fuller spoken name, which must contain the caption. */
function VectorCommandButton({ caption, disabled, icon, label, onClick, tooltip }: {
  caption: string;
  disabled: boolean;
  icon: ReactNode;
  label?: string;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-disabled={disabled || undefined}
        aria-label={label}
        className="btn btn-quiet focus-ring mo-press flex h-7 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
        onClick={() => { if (!disabled) onClick(); }}
        type="button"
      >
        {icon}
        <span className="truncate">{caption}</span>
      </button>
    </Tooltip>
  );
}
