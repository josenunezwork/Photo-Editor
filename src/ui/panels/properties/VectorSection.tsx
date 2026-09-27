import type { KeyboardEvent } from 'react';

import { clsx } from 'clsx';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Layers, Search, Spline, Trash2 } from 'lucide-react';

import {
  rasterizeVectorLayerDisabledReason,
  vectorPathToSelectionDisabledReason,
  vectorSectionDisabledReason,
} from '@/lib/shell/propertiesPanelState';
import {
  normalizeVectorHexColor,
  primaryVectorShape,
  vectorContentSummary,
  vectorGradientKindOptions,
  vectorLayerKindLabel,
  vectorStrokeAlignOptions,
  vectorStrokeCapOptions,
  vectorStrokeDashFor,
  vectorStrokeDashLength,
  vectorStrokeJoinOptions,
} from '@/lib/vector/vectorLayer';
import { nudgeVectorAnchorInDocument } from '@/lib/vector/vectorAnchorNudge';
import {
  anchorAt,
  convertVectorAnchor,
  deleteVectorAnchor,
  vectorSelectionSummary,
} from '@/lib/vector/vectorPathEdit';
import type { Layer } from '@/model/Layer';
import {
  cloneVectorContent,
  createVectorGradient,
  VECTOR_STROKE_DEFAULT_ALIGN,
  VECTOR_STROKE_DEFAULT_CAP,
  VECTOR_STROKE_DEFAULT_JOIN,
  type VectorContent,
  type VectorGradient,
  type VectorStrokeAlign,
  type VectorStrokeCap,
  type VectorStrokeJoin,
} from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { DraftNumberInput, Select, Tooltip } from '@/ui/primitives';
import { TextActionButton } from './inspectorPrimitives';
import { MULTI_SHAPE_VECTOR_SCOPE, VECTOR_ANCHOR_NAVIGATION_HELP, vectorAnchorRowLabel, vectorAnchorSelectLabel } from './vectorSectionCopy';

/**
 * Live fill/stroke editing for a shape or path layer.
 *
 * Style controls edit shape 0, the only shape either creation path produces today.
 * Anchor controls address every shape, including extra shapes from interchange.
 */
export function VectorSection({ layer }: { layer: Layer }) {
  const rasterizeVectorLayer = useEditorStore((state) => state.rasterizeVectorLayer);
  const updateVectorContent = useEditorStore((state) => state.updateVectorContent);
  const vectorLayerToSelection = useEditorStore((state) => state.vectorLayerToSelection);
  const vectorSelection = useEditorStore((state) => state.vectorSelection);
  const setVectorSelection = useEditorStore((state) => state.setVectorSelection);
  const content = layer.vector;

  if (!content) {
    return null;
  }

  const multiShape = content.shapes.length > 1;
  const shape = primaryVectorShape(content);
  const editDisabledReason = vectorSectionDisabledReason(layer);
  const rasterizeDisabledReason = rasterizeVectorLayerDisabledReason(layer);
  const toSelectionDisabledReason = vectorPathToSelectionDisabledReason(layer);
  const editDisabled = editDisabledReason !== null || shape === null;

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
    ?? (deletePreview === null ? 'Refused: an open subpath needs at least 2 anchors and a closed one needs 3' : null);
  const selectedAnchorIsSmooth = Boolean(selectedAnchor && (selectedAnchor.hIn ?? selectedAnchor.hOut));
  const gradient = shape?.fill.gradient ?? null;
  const gradientStart = gradient?.stops[0]?.color ?? shape?.fill.color ?? '#3b82f6';
  const gradientEnd = gradient?.stops[gradient.stops.length - 1]?.color ?? '#000000';

  const applyToPrimaryShape = (
    patch: (current: NonNullable<ReturnType<typeof primaryVectorShape>>) => void,
    label: string,
  ) => {
    if (editDisabled) {
      return;
    }

    const next: VectorContent = cloneVectorContent(content);
    const target = next.shapes[0];

    if (!target) {
      return;
    }

    patch(target);
    updateVectorContent(layer.id, next, label);
  };

  const nudgeSelectedAnchor = (dx: number, dy: number) => {
    if (!selection || !selectedAnchor || editDisabled) {
      return;
    }

    const next = nudgeVectorAnchorInDocument(content, layer, selection, { x: dx, y: dy });

    if (next && next !== content) {
      updateVectorContent(layer.id, next, 'Nudge anchor');
    }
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

      {multiShape ? (
        <p className="text-[11px] leading-4 text-muted">
          {MULTI_SHAPE_VECTOR_SCOPE}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <VectorStyleToggle
          checked={shape?.fill.enabled ?? false}
          disabled={editDisabled}
          disabledReason={editDisabledReason}
          label="Fill"
          onChange={(enabled) => applyToPrimaryShape((target) => { target.fill.enabled = enabled; }, enabled ? 'Enable vector fill' : 'Disable vector fill')}
        />
        <VectorStyleToggle
          checked={shape?.stroke.enabled ?? false}
          disabled={editDisabled}
          disabledReason={editDisabledReason}
          label="Stroke"
          onChange={(enabled) => applyToPrimaryShape((target) => { target.stroke.enabled = enabled; }, enabled ? 'Enable vector stroke' : 'Disable vector stroke')}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <VectorColorField
          color={shape?.fill.color ?? '#3b82f6'}
          disabled={editDisabled}
          label="Fill color"
          // The store validates all-or-nothing and silently no-ops on a color it
          // cannot parse, so every value is normalized to #rrggbb on the way in.
          onChange={(color) => applyToPrimaryShape(
            (target) => { target.fill.color = normalizeVectorHexColor(color, target.fill.color); },
            'Edit vector fill color',
          )}
        />
        <VectorColorField
          color={shape?.stroke.color ?? '#ececf0'}
          disabled={editDisabled}
          label="Stroke color"
          onChange={(color) => applyToPrimaryShape(
            (target) => { target.stroke.color = normalizeVectorHexColor(color, target.stroke.color); },
            'Edit vector stroke color',
          )}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <VectorStyleToggle
          checked={gradient !== null}
          disabled={editDisabled}
          disabledReason={editDisabledReason}
          label="Gradient"
          onChange={(enabled) => applyToPrimaryShape(
            (target) => {
              // Turning the gradient off leaves `color` exactly as it was: it
              // is the declared solid fallback the whole time, not a value the
              // gradient overwrote.
              if (enabled) {
                target.fill.gradient = createVectorGradient(target.fill.color);
              } else {
                delete target.fill.gradient;
              }
            },
            enabled ? 'Enable vector gradient' : 'Disable vector gradient',
          )}
        />
        <Select
          disabled={editDisabled || gradient === null}
          label="Gradient kind"
          onChange={(value) => applyToPrimaryShape(
            (target) => {
              const current = target.fill.gradient;

              if (!current || current.kind === value) {
                return;
              }

              // Re-seed the geometry for the new kind and carry the authored
              // stops across, so switching kinds never silently drops a ramp.
              const next = createVectorGradient(target.fill.color, value as VectorGradient['kind']);
              target.fill.gradient = { ...next, stops: current.stops.map((stop) => ({ ...stop })) };
            },
            'Edit vector gradient kind',
          )}
          options={vectorGradientKindOptions()}
          value={gradient?.kind ?? 'linear'}
        />
      </div>

      {gradient ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <VectorColorField
              color={gradientStart}
              disabled={editDisabled}
              label="Gradient start"
              onChange={(color) => applyToPrimaryShape(
                (target) => {
                  const stop = target.fill.gradient?.stops[0];

                  if (stop) {
                    stop.color = normalizeVectorHexColor(color, stop.color);
                  }
                },
                'Edit vector gradient start',
              )}
            />
            <VectorColorField
              color={gradientEnd}
              disabled={editDisabled}
              label="Gradient end"
              onChange={(color) => applyToPrimaryShape(
                (target) => {
                  const stops = target.fill.gradient?.stops;
                  const stop = stops?.[stops.length - 1];

                  if (stop) {
                    stop.color = normalizeVectorHexColor(color, stop.color);
                  }
                },
                'Edit vector gradient end',
              )}
            />
          </div>

          {gradient.kind === 'linear' ? (
            <div className="grid grid-cols-[64px_1fr] items-center gap-2">
              <span className="text-[11px] text-muted">Angle</span>
              <DraftNumberInput
                disabled={editDisabled}
                label="Gradient angle"
                onCommit={(angle) => applyToPrimaryShape(
                  (target) => {
                    const current = target.fill.gradient;

                    if (current?.kind === 'linear') {
                      // Leave the field unbounded so its draft reaches this modulo intact.
                      current.angleDeg = ((angle % 360) + 360) % 360;
                    }
                  },
                  'Edit vector gradient angle',
                )}
                step={1}
                value={gradient.angleDeg}
              />
            </div>
          ) : null}
        </>
      ) : null}

      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Width</span>
        <DraftNumberInput
          disabled={editDisabled}
          label="Stroke width"
          max={512}
          min={0}
          onCommit={(width) => applyToPrimaryShape(
            (target) => { target.stroke.width = Math.max(0, width); },
            'Edit vector stroke width',
          )}
          step={1}
          value={shape?.stroke.width ?? 0}
        />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Select
          disabled={editDisabled}
          label="Stroke align"
          onChange={(value) => applyToPrimaryShape(
            (target) => { target.stroke.align = value as VectorStrokeAlign; },
            'Edit vector stroke align',
          )}
          options={vectorStrokeAlignOptions()}
          value={shape?.stroke.align ?? VECTOR_STROKE_DEFAULT_ALIGN}
        />
        <Select
          disabled={editDisabled}
          label="Stroke cap"
          onChange={(value) => applyToPrimaryShape(
            (target) => { target.stroke.cap = value as VectorStrokeCap; },
            'Edit vector stroke cap',
          )}
          options={vectorStrokeCapOptions()}
          value={shape?.stroke.cap ?? VECTOR_STROKE_DEFAULT_CAP}
        />
        <Select
          disabled={editDisabled}
          label="Stroke join"
          onChange={(value) => applyToPrimaryShape(
            (target) => { target.stroke.join = value as VectorStrokeJoin; },
            'Edit vector stroke join',
          )}
          options={vectorStrokeJoinOptions()}
          value={shape?.stroke.join ?? VECTOR_STROKE_DEFAULT_JOIN}
        />
      </div>

      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Dash</span>
        <DraftNumberInput
          disabled={editDisabled}
          label="Stroke dash"
          max={512}
          min={0}
          onCommit={(length) => applyToPrimaryShape(
            (target) => {
              const dash = vectorStrokeDashFor(Math.max(0, length));

              if (dash) {
                target.stroke.dash = dash;
              } else {
                delete target.stroke.dash;
              }
            },
            'Edit vector stroke dash',
          )}
          step={1}
          value={vectorStrokeDashLength(shape?.stroke ?? {})}
        />
      </div>

      <div className="grid grid-cols-2 gap-1">
        <TextActionButton
          disabled={toSelectionDisabledReason !== null}
          icon={<Search aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Vector path to selection"
          onClick={() => vectorLayerToSelection(layer.id)}
          tooltip={toSelectionDisabledReason ?? 'Convert the rendered vector alpha into a live selection'}
        />
        <TextActionButton
          disabled={rasterizeDisabledReason !== null}
          icon={<Layers aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Rasterize vector layer"
          onClick={() => rasterizeVectorLayer(layer.id)}
          tooltip={rasterizeDisabledReason ?? 'Keep the pixels and stop editing this as vector geometry'}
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

function VectorStyleToggle({
  checked,
  disabled,
  disabledReason,
  label,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  disabledReason: string | null;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Tooltip content={disabledReason ?? (checked ? 'Turn ' + label.toLowerCase() + ' off' : 'Turn ' + label.toLowerCase() + ' on')} side="bottom">
      <button
        aria-label={label + (checked ? ' enabled' : ' disabled') + (disabled && disabledReason ? '. ' + disabledReason : '')}
        aria-pressed={checked}
        className={clsx(
          'focus-ring flex h-7 items-center justify-between rounded border px-2 text-[11px] transition-colors duration-150 ease-pro',
          checked ? 'border-accent bg-active text-primary' : 'border-border bg-panel text-secondary hover:bg-hover hover:text-primary',
          disabled && 'cursor-not-allowed opacity-40 hover:bg-panel hover:text-secondary',
        )}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        type="button"
      >
        <span>{label}</span>
        <span className="numeric text-[10px] text-muted">{checked ? 'On' : 'Off'}</span>
      </button>
    </Tooltip>
  );
}

function VectorColorField({
  color,
  disabled,
  label,
  onChange,
}: {
  color: string;
  disabled: boolean;
  label: string;
  onChange: (color: string) => void;
}) {
  return (
    <Tooltip content={label + ' — ' + color.toUpperCase()} side="bottom">
      <label
        aria-label={label + ' ' + color.toUpperCase()}
        className={clsx(
          'flex h-7 items-center gap-2 rounded border border-border bg-panel px-2 text-[11px] text-secondary',
          disabled && 'cursor-not-allowed opacity-40',
        )}
      >
        <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-sm border border-strong" style={{ backgroundColor: color }} />
        <span className="numeric truncate">{color.toUpperCase()}</span>
        <input
          aria-label={label}
          className="h-full w-0 min-w-0 flex-1 cursor-pointer opacity-0"
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.value)}
          type="color"
          value={color}
        />
      </label>
    </Tooltip>
  );
}
