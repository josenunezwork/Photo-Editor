import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { SlidersHorizontal } from '@/ui/icons/startupIcons';

import type { ParamSpec } from '@/engine/ops/registry';
import type { EditorCommandParamSpec, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { isSeedLocked } from '@/lib/effect/seedLock';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import {
  formatFilterParamValue,
  filterDisplayNumber,
  filterOptionLabel,
  filterParamLabel,
  filterParamUnit,
  filterStoredNumber,
  filterUnitSuffix,
} from '@/lib/wholeLayerFilterCopy';
import {
  WHOLE_LAYER_FILTER_PARAMS,
  filterParamsInOrder,
  type WholeLayerFilterParamTable,
} from '@/lib/wholeLayerFilterParams';
import type { AdjustmentNode, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { wholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { ParamControlList } from '@/ui/panels/adjust/ParamControl';
import { EffectDraftSlider, EffectParameterLabel } from '@/ui/panels/adjust/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/adjust/useEffectDraftGesture';
import { Dialog, DraftNumberInput, Select, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { sliderKindOfParam } from '@/ui/primitives/sliderArt';

import { LOUPE_FILTERS } from './filterDialogLoupePlan';
import { filterDialogPresets } from './filterDialogPresets';
import { beginFilterApply, rememberFilterDialogValues, rememberedFilterDialogValues } from './filterDialogSessionMemory';
import { ownFilterValues } from './ownFilterValues';
import { FilterDialogValuesContext } from './filterDialogSharedState';
import { filterStartValues, markGrowth } from './filterPatternSize';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from './photoSheet';

/**
 * The one dialog for every parameterised photo action (IMP32).
 *
 * ONE dialog, not twenty-one. The controls are rendered from the filter's own descriptors in
 * `wholeLayerFilterParams.ts`, so adding a parameter to a filter is a one-line change to a table
 * and never a new component. If this file ever grows a `switch (method)`, the milestone has failed
 * its own design.
 *
 * Everything here is presentation. It resolves values and hands them to the caller; it does not
 * read pixels, mutate the store, or commit anything.
 */

/**
 * The first control a ParamControl can render: a Radix slider thumb, a toggle
 * button, or a Select trigger. None of the three forwards a ref today, so the
 * focus target is resolved from the rendered subtree instead — which keeps the
 * real control focused, so arrow keys drive it, rather than parking focus on an
 * inert wrapper that swallows them. Never a bare `button`: a row's name is a reset
 * button that comes before its slider, and Enter on it would reset instead of apply.
 */
const FIRST_PARAM_CONTROL_SELECTOR = '[role="slider"], [role="radio"][aria-checked="true"], [role="combobox"]';

function useFirstParamControlRef(container: RefObject<HTMLElement>): RefObject<HTMLElement> {
  return useMemo(
    () => ({
      get current(): HTMLElement | null {
        return container.current?.querySelector<HTMLElement>(FIRST_PARAM_CONTROL_SELECTOR) ?? null;
      },
    }),
    [container],
  );
}

/**
 * The sheet stands over the panels, so closing it leaves a still pointer on whatever is under Apply: a Look there would
 * preview itself over the filter's result. A clear patch stays under the pointer until the hand really moves.
 */
function holdPointerUntilItMoves(at: { readonly x: number; readonly y: number }): void {
  const patch = document.createElement('div');
  patch.setAttribute('aria-hidden', 'true');
  patch.className = 'fixed z-dialog h-4 w-4 -translate-x-1/2 -translate-y-1/2';
  patch.style.left = `${String(at.x)}px`;
  patch.style.top = `${String(at.y)}px`;
  const move = (event: PointerEvent) => {
    if (Math.hypot(event.clientX - at.x, event.clientY - at.y) <= 3) return;
    patch.remove();
    window.removeEventListener('pointermove', move, true);
  };
  window.addEventListener('pointermove', move, true);
  document.body.append(patch);
}

/** Slider granularity: integers step by 1, floats get ~100 stops across their declared range. */
function sliderStep(spec: Extract<EditorCommandParamSpec, { kind: 'number' }>): number {
  if (spec.integer) return 1;
  const span = spec.max - spec.min;
  if (span <= 2) return 0.01;
  if (span <= 10) return 0.1;
  return 1;
}

/** A low and a high limit that make an empty band once they cross, so moving one past the other takes the other along. */
const LIMIT_PAIRS: Readonly<Record<string, readonly [low: string, high: string]>> = { pixelSortImage: ['low', 'high'] };

function withLimitsInOrder(method: string, next: EditorCommandParameters, moved: readonly string[]): EditorCommandParameters {
  const pair = LIMIT_PAIRS[method];
  if (!pair) return next;
  const [low, high] = pair;
  const from = next[low];
  const to = next[high];
  if (typeof from !== 'number' || typeof to !== 'number' || from <= to) return next;
  return moved.includes(high) ? { ...next, [low]: to } : { ...next, [high]: from };
}

/** Most tracks are even; one whose default sits in its lowest fifth gives that end the room, so small values can be picked. */
function hasEasedTrack(spec: Extract<EditorCommandParamSpec, { kind: 'number' }>, defaultValue: unknown): boolean {
  const span = spec.max - spec.min;
  return typeof defaultValue === 'number' && span / sliderStep(spec) > 20 && (defaultValue - spec.min) / span < 0.2;
}

/** The shared seed control's descriptor: a seed is a figure with a dice and a lock, not a place on a track. */
function seedSpec(method: string, table: WholeLayerFilterParamTable, spec: EditorCommandParamSpec): ParamSpec | null {
  const fallback = table.defaults[spec.name];
  if (spec.name !== 'seed' || spec.kind !== 'number' || typeof fallback !== 'number') return null;
  return { defaultValue: fallback, kind: 'slider', label: filterParamLabel(method, spec.name), max: spec.max, min: spec.min, name: spec.name, step: 1 };
}

/**
 * Gesture factory for the seed control, the draggable row names and the tracks, writing through the dialog's own values. A drag previews live (the
 * preview host reads `values`), commit keeps what the drag reached and cancel puts back what it started from, so
 * Escape mid-drag undoes the drag without closing the dialog.
 */
function useValueGestures(
  method: string,
  table: WholeLayerFilterParamTable | undefined,
  values: EditorCommandParameters,
  onValuesChange: (next: EditorCommandParameters) => void,
) {
  const latest = useRef(values);
  latest.current = values;
  const notify = useRef(onValuesChange);
  notify.current = onValuesChange;
  const integers = useRef(new Set<string>());
  integers.current = new Set((table?.params ?? []).filter((spec) => spec.kind === 'number' && spec.integer).map((spec) => spec.name));
  const write = useCallback((changes: Record<string, AdjustmentParamValue>) => {
    // A shared control can fine-step with Alt by a tenth; an integer parameter still only ever holds a whole number.
    const whole = Object.fromEntries(Object.entries(changes).map(([name, value]) => [
      name,
      integers.current.has(name) && typeof value === 'number' ? Math.round(value) : value,
    ]));
    const next = withLimitsInOrder(method, { ...latest.current, ...whole } as EditorCommandParameters, Object.keys(changes));
    latest.current = next;
    notify.current(next);
  }, [method]);
  return useMemo(() => {
    const open = <Value,>(toChanges: (value: Value) => Record<string, AdjustmentParamValue>): EffectGesture<Value> => {
      const start = { ...latest.current };
      let moved = false;
      return {
        preview: (value) => {
          moved = true;
          write(toChanges(value));
          return true;
        },
        commit: () => true,
        cancel: () => {
          // Everything goes back, not only the dragged value: a limit may have taken its partner along.
          if (moved) write(start as Record<string, AdjustmentParamValue>);
          return true;
        },
      };
    };
    const parameter = (name: string): EffectGestureFactory<AdjustmentParamValue> => () => open<AdjustmentParamValue>((value) => ({ [name]: value }));
    return { parameter, setParam: (name: string, value: AdjustmentParamValue) => write({ [name]: value }) };
  }, [write]);
}

/**
 * Parameter label: wraps rather than truncating if a label is long ('Color restoration').
 * Choice rows use flex `justify-between` so segmented `ToggleGroup` controls size tightly to their
 * content instead of stretching across an empty CSS grid track.
 */
const LABEL_CLASS = 'break-words text-[12px] leading-4 text-secondary';
const CHOICE_ROW_CLASS = 'flex items-center justify-between gap-3';
/** Brings the inspector's 11 px seed row up to this dialog's 12 px label and unit. */
const CUSTOM_ROW_CLASS = '[&_[role=group]]:text-[12px] [&_[role=group]]:text-secondary';

/** The preview's height by what it holds: neither, presets, a 100% view, both. */
const PREVIEW_ROOM = [
  'min-h-7', 'min-h-[114px]',
  'min-h-[224px] [@media(max-height:779px)]:min-h-[180px]', 'min-h-[310px] [@media(max-height:779px)]:min-h-[266px]',
] as const;

/** On a low window Ink Sketch's line and tone pairs share a row, so all five sliders show without scrolling. */
const PARAM_ROWS: Readonly<Record<string, string>> = {
  inkSketch: 'space-y-3 [@media(max-height:779px)]:grid [@media(max-height:779px)]:grid-cols-2 [@media(max-height:779px)]:gap-x-4 [@media(max-height:779px)]:gap-y-3 [@media(max-height:779px)]:space-y-0 [@media(max-height:779px)]:[&>:nth-child(3)]:col-span-2',
};

function ParamControl({
  createGesture,
  defaultValue,
  label,
  method,
  onChange,
  spec,
  value,
}: {
  /** Drives a number row's name (drag to scrub, double-click to reset) and its track; Escape puts either drag back. */
  readonly createGesture: EffectGestureFactory<AdjustmentParamValue>;
  readonly defaultValue: boolean | number | string | undefined;
  readonly label: string;
  readonly method: string;
  readonly onChange: (name: string, value: boolean | number | string) => void;
  readonly spec: EditorCommandParamSpec;
  readonly value: boolean | number | string | undefined;
}) {
  // Why a typed number was moved into range, shown only while the field still holds that number.
  const [notice, setNotice] = useState<HeldClampNotice | null>(null);
  if (spec.kind === 'number') {
    const current = typeof value === 'number' ? value : spec.min;
    const unit = filterParamUnit(method, spec.name);
    const suffix = filterUnitSuffix(unit);
    // A percent field shows and takes whole percents; the stored value stays the 0-1 fraction.
    const percent = unit === 'percent';
    const shown = filterDisplayNumber(unit, current, spec.integer);
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className={LABEL_CLASS}>
            <EffectParameterLabel
              createGesture={createGesture}
              defaultValue={typeof defaultValue === 'number' ? defaultValue : undefined}
              label={label}
              scrub={{ max: spec.max, min: spec.min, step: sliderStep(spec) }}
              value={current}
            />
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            <DraftNumberInput
              aria-label={`${label} value`}
              label=""
              max={percent ? Math.round(spec.max * 100) : spec.max}
              min={percent ? Math.round(spec.min * 100) : spec.min}
              // The field clamps to min/max; an integer parameter also never takes a typed fraction.
              onClamp={(typed, committed) => setNotice(heldClampNotice(label, typed, committed, suffix))}
              onCommit={(next) => { setNotice(null); onChange(spec.name, filterStoredNumber(unit, next, spec.integer)); }}
              step={percent ? 1 : sliderStep(spec)}
              value={shown}
              flush={!suffix}
              variant="inline"
            />
            {suffix ? (
              <span aria-hidden="true" className="text-[12px] tabular-nums text-muted" data-testid={`photo-action-unit-${spec.name}`}>
                {suffix}
              </span>
            ) : null}
          </div>
        </div>
        <EffectDraftSlider
          createGesture={createGesture}
          defaultValue={typeof defaultValue === 'number' ? defaultValue : undefined}
          kind={sliderKindOfParam(spec.name)}
          eased={hasEasedTrack(spec, defaultValue)}
          label={label}
          max={spec.max}
          min={spec.min}
          origin={spec.min < 0 && spec.max > 0 ? 0 : undefined}
          onThumbDoubleClick={() => {
            if (typeof defaultValue === 'number') {
              onChange(spec.name, defaultValue);
            }
          }}
          step={sliderStep(spec)}
          value={current}
          valueText={formatFilterParamValue(method, spec.name, current, spec.integer)}
        />
        <ClampNotice text={heldClampText(notice, { [label]: shown })} />
      </div>
    );
  }

  if (spec.kind === 'boolean') {
    const current = value === true;
    return (
      <div className={CHOICE_ROW_CLASS}>
        <span className={LABEL_CLASS}>{label}</span>
        <ToggleGroup
          coarse="floor"
          items={[
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' },
          ]}
          label={label}
          onValueChange={(next) => onChange(spec.name, next === 'on')}
          value={current ? 'on' : 'off'}
        />
      </div>
    );
  }

  if (spec.kind === 'enum') {
    const current = typeof value === 'string' ? value : (spec.options[0] ?? '');
    // Three or fewer reads better as a visible segmented control than as a collapsed menu.
    return (
      <div className={CHOICE_ROW_CLASS}>
        <span className={LABEL_CLASS}>{label}</span>
        {spec.options.length <= 3 ? (
          <ToggleGroup
            coarse="floor"
            items={spec.options.map((option) => ({ value: option, label: filterOptionLabel(option) }))}
            label={label}
            onValueChange={(next) => onChange(spec.name, next)}
            value={current}
          />
        ) : (
          <div className="min-w-[144px] max-w-[200px]">
            <Select
              label={label}
              onChange={(next) => onChange(spec.name, next)}
              options={spec.options.map((option) => ({ value: option, label: filterOptionLabel(option) }))}
              value={current}
            />
          </div>
        )}
      </div>
    );
  }

  return null;
}

export function FilterDialog({
  label,
  method,
  onOpenChange,
  onSubmit,
  onValuesChange,
  open,
  preview,
  title,
  values,
}: {
  /** The filter's plain label, e.g. "Non-local means denoise". */
  readonly label: string;
  /** Registry method key — the join to the descriptor table. */
  readonly method: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: () => void;
  readonly onValuesChange: (values: EditorCommandParameters) => void;
  readonly open: boolean;
  /** Optional live preview slot owned by the caller so this dialog stays pure presentation. */
  readonly preview?: ReactNode;
  /** The dialog heading only; defaults to `label`. History text and the preview keep using `label`. */
  readonly title?: string;
  readonly values: EditorCommandParameters;
}) {
  const formId = useId();
  const selectionNoticeId = useId();
  const paramsRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useFirstParamControlRef(paramsRef);
  const liveDocument = useEditorStore((state) => state.document);
  const editTarget = useEditorStore((state) => state.activeEditTarget);
  const growth = markGrowth(liveDocument);
  // Reset, the default mark and the presets all mean the size that suits this photo.
  const table = useMemo(() => {
    const plain = WHOLE_LAYER_FILTER_PARAMS[method];
    return plain && { ...plain, defaults: filterStartValues(method, growth) };
  }, [growth, method]);
  const seat = usePhotoSheetOverPanels(open);
  const valuesPort = useMemo(() => ({ onValuesChange, values }), [onValuesChange, values]);
  const gestures = useValueGestures(method, table, values, onValuesChange);
  useEffect(() => {
    if (!open) return;
    let pointer: { x: number; y: number } | null = null;
    const follow = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; };
    window.addEventListener('pointermove', follow, true);
    return () => {
      window.removeEventListener('pointermove', follow, true);
      if (pointer) holdPointerUntilItMoves(pointer);
    };
  }, [open]);
  // Once per open: the caller seeds the defaults, and the dialog puts back what was last applied for this filter in
  // this session. Reset still returns to the defaults; Cancel never changes what is remembered.
  const restoredFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!open) { restoredFor.current = null; return; }
    if (restoredFor.current === method) return;
    restoredFor.current = method;
    const remembered = rememberedFilterDialogValues(method, growth);
    if (remembered && Object.keys(remembered).some((name) => remembered[name] !== values[name])) onValuesChange(remembered);
  }, [growth, method, onValuesChange, open, values]);
  // The registry controls read one node; this one only carries the dialog's values and a seed-lock key.
  const node = useMemo(
    () => ({ enabled: true, id: `photo-action:${method}`, params: values as Record<string, AdjustmentParamValue>, type: method }) as unknown as AdjustmentNode,
    [method, values],
  );
  const activeLayer = activeLayerOf(liveDocument);
  // Memoised on document/layer/selection identity so slider drags on a 24 MP selection never
  // re-scan 24 M pixels on every render tick.
  const selectionMissesLayer = useMemo(() => Boolean(
    table?.clipsToSelection
    && liveDocument?.selection
    && activeLayer
    && activeLayer.type === 'raster'
    && wholeLayerFilterCoverage(
      method,
      'selection',
      activeLayer,
      { width: layerSourceSize(activeLayer).w, height: layerSourceSize(activeLayer).h },
      liveDocument.selection,
    ) === 'none',
  ), [activeLayer, liveDocument?.selection, method, table?.clipsToSelection]);
  if (!table || table.params.length === 0) return null;

  const setValue = (name: string, value: boolean | number | string) => {
    onValuesChange(withLimitsInOrder(method, { ...values, [name]: value }, [name]));
  };

  // A locked seed is kept through Reset, as the lock says.
  const keepsSeed = (name: string) => name === 'seed' && isSeedLocked(node.id);
  const atDefaults = table.params.every((spec) => keepsSeed(spec.name) || values[spec.name] === table.defaults[spec.name]);
  // With a hidden layer or a mask being edited the filter still changes the layer's pixels, so the heading says so.
  const hidden = Boolean(liveDocument && activeLayer && !effectivelyVisibleLayers(liveDocument).some((layer) => layer.id === activeLayer.id));
  const editingMask = Boolean(activeLayer?.hasMask && editTarget?.kind === 'mask' && editTarget.layerId === activeLayer.id);
  const notes = [hidden ? 'hidden' : '', editingMask ? 'not its mask' : ''].filter(Boolean).join(', ');
  const subtitle = activeLayer ? `Layer “${activeLayer.name}”${notes ? ` (${notes})` : ''}` : 'No layer selected';
  const resetToDefaults = () => onValuesChange({ ...table.defaults, ...Object.fromEntries(table.params.filter((spec) => keepsSeed(spec.name) && values[spec.name] !== undefined).map((spec) => [spec.name, values[spec.name]])) });

  const footer = (
    <>
      <button
        aria-disabled={atDefaults || undefined}
        className={DIALOG_RESET_BUTTON_CLASS}
        onClick={() => { if (!atDefaults) resetToDefaults(); }}
        type="button"
      >
        Reset
      </button>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={() => onOpenChange(false)}
        type="button"
      >
        Cancel
      </button>
      <button
        aria-describedby={selectionMissesLayer ? selectionNoticeId : undefined}
        className={DIALOG_SUBMIT_BUTTON_CLASS}
        data-dialog-form-submit
        disabled={selectionMissesLayer}
        form={formId}
        type="submit"
      >
        Apply Filter
      </button>
    </>
  );

  return (
    <Dialog
      // A press on the photo compares; it must not throw the settings away. Escape, Cancel and the cross still close.
      dismissable={false}
      escapeDismissable
      footer={footer}
      icon={SlidersHorizontal}
      initialFocusRef={initialFocusRef}
      onOpenChange={onOpenChange}
      open={open}
      scrollHint
      subtitle={subtitle}
      subtitleTitle={subtitle}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceStyle={seat}
      surfaceWidthClass="w-[min(21.25rem,calc(100vw-24px))]"
      title={title ?? label}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        // The fields clamp and round on commit themselves; the browser's step check would refuse an in-range
        // decimal (or an Alt fine-step) on a field that steps by whole numbers and silently block Apply Filter.
        noValidate
        // The dialog opens on its first slider, where Enter does nothing by itself; a field already applies on Enter.
        // On the preset already chosen, a second Enter would only choose it again, so it applies too.
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.repeat || event.defaultPrevented || event.nativeEvent.isComposing
            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
            || !(event.target as HTMLElement).matches('[role="slider"], [aria-label="Presets"] > [aria-pressed="true"]')) return;
          event.preventDefault();
          event.currentTarget.requestSubmit();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (selectionMissesLayer) return;
          rememberFilterDialogValues(method, ownFilterValues(method, values), growth);
          beginFilterApply();
          onSubmit();
        }}
      >
        {preview ? (
          <FilterDialogValuesContext.Provider value={valuesPort}>
            {/* Holds the room its pictures will take, so the sliders do not move when they arrive. */}
            <div className={PREVIEW_ROOM[(LOUPE_FILTERS[method] ? 2 : 0) + (filterDialogPresets(method).length > 0 ? 1 : 0)]}>{preview}</div>
          </FilterDialogValuesContext.Provider>
        ) : null}
        {selectionMissesLayer ? (
          <p
            className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary"
            id={selectionNoticeId}
            role="status"
          >
            The active selection does not overlap this layer. Clear or move the selection to apply.
          </p>
        ) : null}
        <div className="space-y-3">
          <div className={PARAM_ROWS[method] ?? 'space-y-3'} ref={paramsRef}>
            {filterParamsInOrder(method).map((spec) => {
              const seed = seedSpec(method, table, spec);
              return seed ? (
                <div className={CUSTOM_ROW_CLASS} key={spec.name}>
                  <ParamControlList createGesture={gestures.parameter} histogram={null} node={node} setParam={gestures.setParam} specs={[seed]} />
                </div>
              ) : (
                <ParamControl
                  createGesture={gestures.parameter(spec.name)}
                  defaultValue={table.defaults[spec.name]}
                  key={spec.name}
                  label={filterParamLabel(method, spec.name)}
                  method={method}
                  onChange={setValue}
                  spec={spec}
                  value={values[spec.name]}
                />
              );
            })}
          </div>
        </div>

        {/*
          Keeps native Enter-to-submit and DraftNumberInput's clamp-before-submit guard active
          while the visible primary button stays pinned in Dialog's footer band.
        */}
        {liveDocument?.selection ? (
          <p className="text-[11px] leading-4 text-secondary">
            {table.selectionClippable ? 'Changes only the selected part of this layer.' : 'Changes the whole layer, not just the selection.'}
          </p>
        ) : null}
        {title && label && title.toLowerCase() !== label.toLowerCase() ? (
          <p className="text-[11px] leading-4 text-muted" data-testid="filter-technical-name">
            {label}
          </p>
        ) : null}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit disabled={selectionMissesLayer} tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}
