import { useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { RotateCcw, SlidersHorizontal } from 'lucide-react';

import type { EditorCommandParamSpec, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { dimensionText } from '@/lib/shell/copyFormat';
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
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DraftNumberInput, Select, Slider, ToggleGroup, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogChecklist,
  DialogDetails,
  type DialogFact,
} from '@/ui/primitives/dialogParts';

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
 * read pixels, mutate the store, or commit anything.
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
 * Parameter label: wraps rather than truncating if a label is long ('Color restoration').
 * Choice rows use flex `justify-between` so segmented `ToggleGroup` controls size tightly to their
 * content instead of stretching across an empty CSS grid track.
 */
const LABEL_CLASS = 'break-words text-[12px] leading-4 text-secondary';
const CHOICE_ROW_CLASS = 'flex items-center justify-between gap-3';

function ParamControl({
  defaultValue,
  label,
  method,
  onChange,
  spec,
  value,
}: {
  readonly defaultValue: boolean | number | string | undefined;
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
        <div className="flex items-center justify-between gap-2">
          <span className={LABEL_CLASS}>{label}</span>
          <div className="flex shrink-0 items-center gap-0.5">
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
              setNotice(null);
              onChange(spec.name, defaultValue);
            }
          }}
          step={sliderStep(spec)}
          value={current}
          valueText={formatPhotoActionParamValue(method, spec.name, current, spec.integer)}
        />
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
  const formId = useId();
  const paramsRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useFirstParamControlRef(paramsRef);
  const liveDocument = useEditorStore((state) => state.document);
  const table = WHOLE_LAYER_FILTER_PARAMS[method];
  if (!table || table.params.length === 0) return null;

  const setValue = (name: string, value: boolean | number | string) => {
    onValuesChange({ ...values, [name]: value });
  };

  const atDefaults = table.params.every((spec) => values[spec.name] === table.defaults[spec.name]);
  const historyLabel = photoActionHistoryLabel(method, label, values);
  const subtitle = liveDocument
    ? `${liveDocument.name.trim() || 'Untitled'} · ${dimensionText(liveDocument.width, liveDocument.height, '')} · Active layer`
    : 'Applies to the active layer';

  const detailFacts: DialogFact[] = [
    {
      label: historyLabel,
      tone: 'muted',
      value: 'History',
    },
    {
      label: table.selectionClippable ? 'Respects active selection' : 'Runs on full layer',
      tone: table.selectionClippable ? 'success' : 'muted',
      value: table.selectionClippable ? 'Selection' : 'Whole layer',
    },
    {
      label: 'Bakes pixels into active layer',
      tone: 'warn',
      value: 'One Undo step',
    },
  ];

  const footer = (
    <>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={() => onOpenChange(false)}
        type="button"
      >
        Cancel
      </button>
      <button
        className={DIALOG_SUBMIT_BUTTON_CLASS}
        data-dialog-form-submit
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
      title={label}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {preview}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>Settings</span>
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
          <div className="space-y-3" ref={paramsRef}>
            {table.params.map((spec) => (
              <ParamControl
                defaultValue={table.defaults[spec.name]}
                key={spec.name}
                label={photoActionParamLabel(method, spec.name)}
                method={method}
                onChange={setValue}
                spec={spec}
                value={values[spec.name]}
              />
            ))}
          </div>
        </div>

        {/*
          The History entry uses the exact string History will record, tucked into Details so the
          main view stays uncluttered while keeping the full consequence readable on demand.
        */}
        <DialogDetails summary="Details">
          <DialogChecklist facts={detailFacts} label="Filter details" />
        </DialogDetails>

        {/*
          Keeps native Enter-to-submit and DraftNumberInput's clamp-before-submit guard active
          while the visible primary button stays pinned in Dialog's footer band.
        */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}
