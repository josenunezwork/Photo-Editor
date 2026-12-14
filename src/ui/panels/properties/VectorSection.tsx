import { type KeyboardEvent, useRef } from 'react';

import { clsx } from 'clsx';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Layers, Search, Spline, Trash2 } from 'lucide-react';

import {
  rasterizeVectorLayerDisabledReason,
  vectorPathToSelectionDisabledReason,
  vectorSectionDisabledReason,
} from '@/lib/shell/propertiesPanelState';
import {
  vectorContentSummary,
  vectorLayerKindLabel,
} from '@/lib/vector/vectorLayer';
import { nudgeVectorAnchorInDocument } from '@/lib/vector/vectorAnchorNudge';
import {
  anchorAt,
  convertVectorAnchor,
  deleteVectorAnchor,
  sameAnchorRef,
  type VectorAnchorRef,
  vectorSelectionSummary,
} from '@/lib/vector/vectorPathEdit';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { TextActionButton } from './inspectorPrimitives';
import { VectorShapeStyleSection } from './VectorShapeStyleSection';
import { VECTOR_ANCHOR_NAVIGATION_HELP, VECTOR_STYLE_COPY, vectorAnchorRowLabel, vectorAnchorSelectLabel } from './vectorSectionCopy';

/**
 * Live fill/stroke editing for a shape or path layer.
 *
 * Appearance visits are owned by VectorShapeStyleSection. Anchor controls
 * retain their independent positional canvas selection and native actions.
 */
export function VectorSection({ layer }: { layer: Layer }) {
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
  const content = layer.vector;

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

  return (
    <div className="space-y-2 rounded border border-border bg-input p-3" data-inspector-primary="vector">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-normal text-muted">{vectorLayerKindLabel(content)}</span>
        <span className="numeric text-[10px] text-muted">{vectorContentSummary(content)}</span>
      </div>

      <VectorShapeStyleSection layer={layer} selection={vectorSelection} />

      <p className="text-[11px] leading-4 text-muted">{VECTOR_STYLE_COPY.wholeLayer}</p>
      <div className="grid grid-cols-2 gap-1">
        <TextActionButton
          disabled={toSelectionDisabledReason !== null}
          icon={<Search aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Vector path to selection"
          onClick={() => vectorLayerToSelection(layer.id)}
          tooltip={toSelectionDisabledReason ?? VECTOR_STYLE_COPY.wholeSelection}
        />
        <TextActionButton
          disabled={rasterizeDisabledReason !== null}
          icon={<Layers aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Rasterize vector layer"
          onClick={() => rasterizeVectorLayer(layer.id)}
          tooltip={rasterizeDisabledReason ?? VECTOR_STYLE_COPY.wholeRasterize}
        />
      </div>

      <div className="flex items-center justify-between pt-1">
        <span className="text-[11px] text-muted">Anchor</span>
        <span className="numeric text-[10px] text-muted">{vectorSelectionSummary(content, selection)}</span>
      </div>

      <div aria-label="Anchor navigator" className="space-y-1" role="group">
        <p className="text-[11px] text-muted">{VECTOR_ANCHOR_NAVIGATION_HELP}</p>
        <div className="grid grid-cols-2 gap-1 [@media(pointer:coarse)]:[&>button]:h-11 [@media(pointer:coarse)]:[&>[role=button]]:h-11">
          <TextActionButton
            disabled={anchorRefs.length === 0 || selectedAnchorPosition === 0}
            icon={<ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />}
            label="Previous anchor"
            onClick={() => selectAdjacentAnchor(-1)}
            tooltip="Select the previous anchor"
          />
          <TextActionButton
            disabled={anchorRefs.length === 0 || selectedAnchorPosition === anchorRefs.length - 1}
            icon={<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />}
            label="Next anchor"
            onClick={() => selectAdjacentAnchor(1)}
            tooltip="Select the next anchor"
          />
        </div>
        <div
          className={clsx(
            'grid gap-1 [@media(pointer:coarse)]:[&_button]:min-h-11',
            multiShape ? 'grid-cols-1' : 'grid-cols-2',
          )}
          data-vector-anchor-list
          role="list"
        >
          {anchorRefs.map((ref, index) => {
            const anchor = anchorAt(content, ref);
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
                    'focus-ring flex w-full items-center rounded border px-2 text-[11px] transition-colors duration-150 ease-pro',
                    multiShape ? 'min-h-9 gap-2 py-1' : 'h-7 justify-between',
                    selected ? 'border-accent bg-active text-primary' : 'border-border bg-panel text-secondary hover:bg-hover hover:text-primary',
                  )}
                  data-vector-anchor-index={index}
                  onClick={() => setVectorSelection(ref)}
                  onKeyDown={(event) => handleAnchorRowKeyDown(event, index)}
                  tabIndex={tabStop ? 0 : -1}
                  type="button"
                >
                  <span className={multiShape ? 'min-w-0 flex-1' : undefined}>
                    {vectorAnchorRowLabel(ref, index, multiShape)}
                  </span>
                  <span className="numeric shrink-0 text-[10px] text-muted">
                    {anchor ? `${Math.round(anchor.x).toString()}, ${Math.round(anchor.y).toString()}` : ''}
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
        <TextActionButton
          disabled={selectionDisabledReason !== null}
          icon={<Spline aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Convert anchor"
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
            ?? (selectedAnchorIsSmooth ? 'Convert the selected anchor to a corner' : 'Convert the selected anchor to a smooth point')}
        />
        <TextActionButton
          disabled={deleteDisabledReason !== null}
          icon={<Trash2 aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Delete anchor"
          onClick={() => {
            if (!selection || !deletePreview) {
              return;
            }

            updateVectorContent(layer.id, deletePreview, 'Delete anchor');
          }}
          tooltip={deleteDisabledReason ?? 'Delete the selected anchor'}
        />
      </div>
    </div>
  );
}
