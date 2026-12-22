import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { SlidersHorizontal } from '@/ui/icons/startupIcons';

import type { ParamSpec } from '@/engine/ops/registry';
import type { EditorCommandParamSpec, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { isSeedLocked } from '@/lib/effect/seedLock';
import {
  formatPhotoActionParamValue,
  photoActionDisplayNumber,
  photoActionOptionLabel,
  photoActionParamLabel,
  photoActionParamUnit,
  photoActionStoredNumber,
  photoActionUnitSuffix,
} from '@/lib/wholeLayerFilterCopy';
import {
  WHOLE_LAYER_FILTER_PARAMS,
  type WholeLayerFilterParamTable,
} from '@/lib/wholeLayerFilterParams';
import type { AdjustmentNode, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { wholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { ParamControlList, type ParamGroupGestureFactory } from '@/ui/panels/properties/ParamControl';
import { itemSpecs, planCustomControls } from '@/ui/panels/properties/custom/customControlRegistry';
import { EffectParameterLabel } from '@/ui/panels/properties/ParameterSliderControls';
import type { EffectGesture, EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';
import { Dialog, DraftNumberInput, Select, Slider, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { rememberPhotoActionValues, rememberedPhotoActionValues } from './photoActionSessionMemory';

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

/** Slider granularity: integers step by 1, floats get ~100 stops across their declared range. */
function sliderStep(spec: Extract<EditorCommandParamSpec, { kind: 'number' }>): number {
  if (spec.integer) return 1;
  const span = spec.max - spec.min;
  if (span <= 1) return 0.01;
  if (span <= 10) return 0.1;
  return 1;
}

/** One row of the settings list: the dialog's own control for one parameter, or a shared custom control for one or more. */
type LayoutRow =
  | { readonly kind: 'own'; readonly spec: EditorCommandParamSpec }
  | { readonly kind: 'custom'; readonly key: string; readonly specs: readonly ParamSpec[] };

/**
 * The shared registry's render plan for this filter's number parameters, so a radius, seed or other parameter the
 * inspector draws with a custom control gets the same control here. Anything the plan leaves plain, every percent
 * parameter (the registry controls show the stored fraction, not a whole percent), every choice and every switch keeps
 * the dialog's own control. Rows keep the table's order; a group sits where its first member sits.
 */
function planLayout(method: string, table: WholeLayerFilterParamTable): readonly LayoutRow[] {
  const sliders: ParamSpec[] = [];
  for (const spec of table.params) {
    const fallback = table.defaults[spec.name];
    if (spec.kind !== 'number' || typeof fallback !== 'number' || photoActionParamUnit(method, spec.name) === 'percent') continue;
    sliders.push({
      defaultValue: fallback,
      kind: 'slider',
      label: photoActionParamLabel(method, spec.name),
      max: spec.max,
      min: spec.min,
      name: spec.name,
      step: sliderStep(spec),
      suffix: photoActionParamUnit(method, spec.name) === 'px' ? ' px' : undefined,
    });
  }
  const customByName = new Map<string, { key: string; specs: ParamSpec[] }>();
  for (const item of planCustomControls(method, sliders)) {
    if (item.control === 'plain') continue;
    const group = { key: item.id, specs: itemSpecs(item) };
    for (const spec of group.specs) customByName.set(spec.name, group);
  }
  const rows: LayoutRow[] = [];
  const placed = new Set<string>();
  for (const spec of table.params) {
    const group = customByName.get(spec.name);
    if (!group) { rows.push({ kind: 'own', spec }); continue; }
    if (placed.has(group.key)) continue;
    placed.add(group.key);
    rows.push({ kind: 'custom', key: group.key, specs: group.specs });
  }
  return rows;
}

/**
 * Gesture factories for the shared controls, writing through the dialog's own values. A drag previews live (the
 * preview host reads `values`), commit keeps what the drag reached and cancel puts back what it started from, so
 * Escape mid-drag undoes the drag without closing the dialog.
 */
function useValueGestures(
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
    const next = { ...latest.current, ...whole } as EditorCommandParameters;
    latest.current = next;
    notify.current(next);
  }, []);
  return useMemo(() => {
    const open = <Value,>(toChanges: (value: Value) => Record<string, AdjustmentParamValue>): EffectGesture<Value> => {
      const start = { ...latest.current };
      const touched = new Set<string>();
      return {
        preview: (value) => {
          const changes = toChanges(value);
          for (const name of Object.keys(changes)) touched.add(name);
          write(changes);
          return true;
        },
        commit: () => true,
        cancel: () => {
          const back: Record<string, AdjustmentParamValue> = {};
          for (const name of touched) back[name] = start[name] as AdjustmentParamValue;
          if (touched.size > 0) write(back);
          return true;
        },
      };
    };
    const parameter = (name: string): EffectGestureFactory<AdjustmentParamValue> => () => open<AdjustmentParamValue>((value) => ({ [name]: value }));
    const group: ParamGroupGestureFactory = () => open<Record<string, AdjustmentParamValue>>((value) => value);
    return { group, parameter, setParam: (name: string, value: AdjustmentParamValue) => write({ [name]: value }) };
  }, [write]);
}

/**
 * Parameter label: wraps rather than truncating if a label is long ('Color restoration').
 * Choice rows use flex `justify-between` so segmented `ToggleGroup` controls size tightly to their
 * content instead of stretching across an empty CSS grid track.
 */
const LABEL_CLASS = 'break-words text-[12px] leading-4 text-secondary';
const CHOICE_ROW_CLASS = 'flex items-center justify-between gap-3';
/** Brings the inspector's 11 px radius and seed rows up to this dialog's 12 px label and unit. */
const CUSTOM_ROW_CLASS = '[&_[data-radius-glyph]_div]:text-[12px] [&_[data-radius-glyph]_div]:text-secondary [&_[role=group]]:text-[12px] [&_[role=group]]:text-secondary';

function ParamControl({
  createGesture,
  defaultValue,
  label,
  method,
  onChange,
  spec,
  value,
}: {
  /** Drives the name of a number row: drag it to scrub, double-click it to reset. */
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
    const unit = photoActionParamUnit(method, spec.name);
    const suffix = photoActionUnitSuffix(unit);
    // A percent field shows and takes whole percents; the stored value stays the 0-1 fraction.
    const percent = unit === 'percent';
    const shown = photoActionDisplayNumber(unit, current, spec.integer);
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
              onCommit={(next) => { setNotice(null); onChange(spec.name, photoActionStoredNumber(unit, next, spec.integer)); }}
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
        <Slider
          label={label}
          max={spec.max}
          min={spec.min}
          onChange={(next) => onChange(spec.name, next)}
          onThumbDoubleClick={() => {
            if (typeof defaultValue === 'number') {
              onChange(spec.name, defaultValue);
            }
          }}
          step={sliderStep(spec)}
          value={current}
          valueText={formatPhotoActionParamValue(method, spec.name, current, spec.integer)}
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
            items={spec.options.map((option) => ({ value: option, label: photoActionOptionLabel(option) }))}
            label={label}
            onValueChange={(next) => onChange(spec.name, next)}
            value={current}
          />
        ) : (
          <div className="min-w-[144px] max-w-[200px]">
            <Select
              label={label}
              onChange={(next) => onChange(spec.name, next)}
              options={spec.options.map((option) => ({ value: option, label: photoActionOptionLabel(option) }))}
              value={current}
            />
          </div>
        )}
      </div>
    );
  }

  return null;
}

export function PhotoActionDialog({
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
  const table = WHOLE_LAYER_FILTER_PARAMS[method];
  const layout = useMemo(() => (table ? planLayout(method, table) : []), [method, table]);
  const gestures = useValueGestures(table, values, onValuesChange);
  // Once per open: the caller seeds the defaults, and the dialog puts back what was last applied for this filter in
  // this session. Reset still returns to the defaults; Cancel never changes what is remembered.
  const restoredFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!open) { restoredFor.current = null; return; }
    if (restoredFor.current === method) return;
    restoredFor.current = method;
    const remembered = rememberedPhotoActionValues(method);
    if (remembered && Object.keys(remembered).some((name) => remembered[name] !== values[name])) onValuesChange(remembered);
  }, [method, onValuesChange, open, values]);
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
    onValuesChange({ ...values, [name]: value });
  };

  // A locked seed is kept through Reset, as the lock says.
  const keepsSeed = (name: string) => name === 'seed' && isSeedLocked(node.id);
  const atDefaults = table.params.every((spec) => keepsSeed(spec.name) || values[spec.name] === table.defaults[spec.name]);
  const subtitle = activeLayer ? `Layer “${activeLayer.name}”` : 'No layer selected';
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
      footer={footer}
      icon={SlidersHorizontal}
      initialFocusRef={initialFocusRef}
      onOpenChange={onOpenChange}
      open={open}
      scrollHint
      subtitle={subtitle}
      subtitleTitle={subtitle}
      title={title ?? label}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        // The fields clamp and round on commit themselves; the browser's step check would refuse an in-range
        // decimal (or an Alt fine-step) on a field that steps by whole numbers and silently block Apply Filter.
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (selectionMissesLayer) return;
          rememberPhotoActionValues(method, values);
          onSubmit();
        }}
      >
        {preview}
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
          <div className="space-y-3" ref={paramsRef}>
            {layout.map((row) => row.kind === 'custom' ? (
              <div className={CUSTOM_ROW_CLASS} key={row.key}>
                <ParamControlList
                  createGesture={gestures.parameter}
                  createGroupGesture={gestures.group}
                  histogram={null}
                  node={node}
                  setParam={gestures.setParam}
                  specs={row.specs}
                />
              </div>
            ) : (
              <ParamControl
                createGesture={gestures.parameter(row.spec.name)}
                defaultValue={table.defaults[row.spec.name]}
                key={row.spec.name}
                label={photoActionParamLabel(method, row.spec.name)}
                method={method}
                onChange={setValue}
                spec={row.spec}
                value={values[row.spec.name]}
              />
            ))}
          </div>
        </div>

        {/*
          Keeps native Enter-to-submit and DraftNumberInput's clamp-before-submit guard active
          while the visible primary button stays pinned in Dialog's footer band.
        */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit disabled={selectionMissesLayer} tabIndex={-1} type="submit" />

        <p className="text-[11px] leading-4 text-muted">
          {!liveDocument?.selection
            ? "Changes this layer's pixels. Undo once to put them back."
            : table.selectionClippable
              ? 'Changes only the selected part of this layer. Undo once to put it back.'
              : 'Changes the whole layer, not just the selection. Undo once to put it back.'}
        </p>
      </form>
    </Dialog>
  );
}
