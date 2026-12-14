import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { RotateCcw } from 'lucide-react';

import type { EditorCommandParamSpec, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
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
  photoActionHistoryLabel,
} from '@/lib/wholeLayerFilterParams';
import { Dialog, DialogButtons, DraftNumberInput, Select, Slider, ToggleGroup, TooltipIconButton } from '@/ui/primitives';

import { ClampNotice, clampNoticeText } from './SizeOnlyDialog';

/**
 * The one dialog for every parameterised photo action (IMP32).
 *
 * ONE dialog, not twenty-one. The controls are rendered from the filter's own descriptors in
 * `wholeLayerFilterParams.ts`, so adding a parameter to a filter is a one-line change to a table
 * and never a new component. If this file ever grows a `switch (method)`, the milestone has failed
 * its own design.
 *
 * Everything here is presentation. It resolves values and hands them to the caller; it does not
 * read pixels, touch the store, or commit anything.
 */

/**
 * The first control a ParamControl can render: a Radix slider thumb, a toggle
 * button, or a Select trigger. None of the three forwards a ref today, so the
 * focus target is resolved from the rendered subtree instead — which keeps the
 * real control focused, so arrow keys drive it, rather than parking focus on an
 * inert wrapper that swallows them.
 */
const FIRST_PARAM_CONTROL_SELECTOR = '[role="slider"], button:not([disabled]), select';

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

/**
 * Label column: wide enough for the longest label at 11px ('Color restoration'), and wrapping
 * rather than truncating if a future label is longer. The last column holds the unit after the
 * number field and is always present, so fields line up across rows with and without a unit.
 */
const LABEL_CLASS = 'break-words text-[11px] leading-tight text-secondary';
const NUMBER_ROW_CLASS = 'grid grid-cols-[112px_1fr_64px_16px] items-center gap-2';
const CHOICE_ROW_CLASS = 'grid grid-cols-[112px_1fr] items-center gap-2';

function ParamControl({
  label,
  method,
  onChange,
  spec,
  value,
}: {
  readonly label: string;
  readonly method: string;
  readonly onChange: (name: string, value: boolean | number | string) => void;
  readonly spec: EditorCommandParamSpec;
  readonly value: boolean | number | string | undefined;
}) {
  // Why a typed number was moved into range; cleared by the next commit.
  const [notice, setNotice] = useState<string | null>(null);
  if (spec.kind === 'number') {
    const current = typeof value === 'number' ? value : spec.min;
    const unit = photoActionParamUnit(method, spec.name);
    const suffix = photoActionUnitSuffix(unit);
    // A percent field shows and takes whole percents; the stored value stays the 0-1 fraction.
    const percent = unit === 'percent';
    return (
      <div className="space-y-1">
      <div className={NUMBER_ROW_CLASS}>
        <span className={LABEL_CLASS}>{label}</span>
        <Slider
          label={label}
          max={spec.max}
          min={spec.min}
          onChange={(next) => onChange(spec.name, next)}
          step={sliderStep(spec)}
          value={current}
          valueText={formatPhotoActionParamValue(method, spec.name, current, spec.integer)}
        />
        <DraftNumberInput
          aria-label={`${label} value`}
          label=""
          max={percent ? Math.round(spec.max * 100) : spec.max}
          min={percent ? Math.round(spec.min * 100) : spec.min}
          // The field clamps to min/max; an integer parameter also never takes a typed fraction.
          onClamp={(typed, committed) => setNotice(clampNoticeText(label, typed, committed, suffix || undefined))}
          onCommit={(next) => { setNotice(null); onChange(spec.name, photoActionStoredNumber(unit, next, spec.integer)); }}
          step={percent ? 1 : sliderStep(spec)}
          value={photoActionDisplayNumber(unit, current, spec.integer)}
        />
        {suffix ? (
          <span aria-hidden="true" className="text-[11px] text-muted" data-testid={`photo-action-unit-${spec.name}`}>
            {suffix}
          </span>
        ) : (
          <span aria-hidden="true" />
        )}
      </div>
      <ClampNotice text={notice} />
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
    // Three or fewer reads better as a visible row than as a collapsed menu.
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
          <Select
            label={label}
            onChange={(next) => onChange(spec.name, next)}
            options={spec.options.map((option) => ({ value: option, label: photoActionOptionLabel(option) }))}
            value={current}
          />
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
  readonly values: EditorCommandParameters;
}) {
  const paramsRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useFirstParamControlRef(paramsRef);
  const table = WHOLE_LAYER_FILTER_PARAMS[method];
  if (!table || table.params.length === 0) return null;

  const setValue = (name: string, value: boolean | number | string) => {
    onValuesChange({ ...values, [name]: value });
  };

  const atDefaults = table.params.every((spec) => values[spec.name] === table.defaults[spec.name]);
  const historyLabel = photoActionHistoryLabel(method, label, values);

  return (
    <Dialog initialFocusRef={initialFocusRef} onOpenChange={onOpenChange} open={open} title={label}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {preview}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">Settings</span>
            <TooltipIconButton
              disabled={atDefaults}
              label="Reset to defaults"
              onClick={() => onValuesChange({ ...table.defaults })}
              side="left"
              size="sm"
              tooltip={atDefaults ? 'Already at defaults' : 'Reset to defaults'}
            >
              <RotateCcw aria-hidden="true" size={14} />
            </TooltipIconButton>
          </div>
          {/* Outside the header so initial focus lands on the first parameter, never on Reset. */}
          <div className="space-y-2" ref={paramsRef}>
            {table.params.map((spec) => (
              <ParamControl key={spec.name} label={photoActionParamLabel(method, spec.name)} method={method} onChange={setValue} spec={spec} value={values[spec.name]} />
            ))}
          </div>
        </div>

        {/*
          The result guide is deliberately the SAME string the History entry will carry. A dialog
          that previews one wording and records another teaches people not to trust either, and this
          filter bakes pixels — the History row is the only record of what was decided.
        */}
        <p className="truncate text-[11px] leading-4 text-muted" title={historyLabel}>
          History: <span className="numeric text-secondary">{historyLabel}</span>
        </p>

        <DialogButtons actionLabel="Apply Filter" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
