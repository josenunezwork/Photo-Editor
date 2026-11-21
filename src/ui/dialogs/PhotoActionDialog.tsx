import { useMemo, useRef, type ReactNode, type RefObject } from 'react';

import type { EditorCommandParamSpec, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { photoActionParamLabel } from '@/lib/wholeLayerFilterCopy';
import {
  WHOLE_LAYER_FILTER_PARAMS,
  photoActionHistoryLabel,
} from '@/lib/wholeLayerFilterParams';
import { Dialog, DialogButtons, Select, Slider, ToggleGroup } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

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

/** Trims float noise for display without rounding a value the user deliberately set. */
function displayValue(value: number, integer: boolean): string {
  return integer ? Math.round(value).toString() : parseFloat(value.toFixed(2)).toString();
}

function ParamControl({
  label,
  onChange,
  spec,
  value,
}: {
  readonly label: string;
  readonly onChange: (name: string, value: boolean | number | string) => void;
  readonly spec: EditorCommandParamSpec;
  readonly value: boolean | number | string | undefined;
}) {
  if (spec.kind === 'number') {
    const current = typeof value === 'number' ? value : spec.min;
    return (
      <div className="grid grid-cols-[92px_1fr_44px] items-center gap-2">
        <span className="truncate text-[11px] text-secondary">{label}</span>
        <Slider
          label={label}
          max={spec.max}
          min={spec.min}
          onChange={(next) => onChange(spec.name, next)}
          step={sliderStep(spec)}
          value={current}
          valueText={displayValue(current, spec.integer)}
        />
        <span className="numeric text-right text-[11px] text-primary">
          {displayValue(current, spec.integer)}
        </span>
      </div>
    );
  }

  if (spec.kind === 'boolean') {
    const current = value === true;
    return (
      <div className="grid grid-cols-[92px_1fr] items-center gap-2">
        <span className="truncate text-[11px] text-secondary">{label}</span>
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
      <div className="grid grid-cols-[92px_1fr] items-center gap-2">
        <span className="truncate text-[11px] text-secondary">{label}</span>
        {spec.options.length <= 3 ? (
          <ToggleGroup
            coarse="floor"
            items={spec.options.map((option) => ({ value: option, label: option }))}
            label={label}
            onValueChange={(next) => onChange(spec.name, next)}
            value={current}
          />
        ) : (
          <Select
            label={label}
            onChange={(next) => onChange(spec.name, next)}
            options={spec.options.map((option) => ({ value: option, label: option }))}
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
        <div className="space-y-2" ref={paramsRef}>
          {table.params.map((spec) => (
            <ParamControl key={spec.name} label={photoActionParamLabel(method, spec.name)} onChange={setValue} spec={spec} value={values[spec.name]} />
          ))}
        </div>

        {/*
          The result guide is deliberately the SAME string the History entry will carry. A dialog
          that previews one wording and records another teaches people not to trust either, and this
          filter bakes pixels — the History row is the only record of what was decided.
        */}
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">History entry</div>
          <div className="numeric break-words text-primary">
            {photoActionHistoryLabel(method, label, values)}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 basis-48 text-[11px] leading-4 text-muted">
            This bakes pixels into the layer. Undo from History is the way back.
          </p>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40`}
            disabled={atDefaults}
            onClick={() => onValuesChange({ ...table.defaults })}
            title={atDefaults ? 'Already at defaults' : 'Restore this filter’s shipped values'}
            type="button"
          >
            Reset to defaults
          </button>
        </div>

        <DialogButtons actionLabel="Apply" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
