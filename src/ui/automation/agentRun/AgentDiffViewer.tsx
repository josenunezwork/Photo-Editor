import { useId, useRef, useState } from 'react';

import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';

import { AGENT_DIFF_COMPARISON_DETAIL_COPY } from '@/ui/automation/agentRun/workspace/copy';
import {
  agentProposalParameterLabel,
  agentProposalScalarValue,
  type AgentProposalScalar,
} from './agentProposalHumanization';

/**
 * Pure-props before/after comparator for one agent checkpoint transition.
 *
 * Everything rendered here is LOCAL text and locally derived rasters: the
 * before/after/heatmap images come from the revision-fenced
 * `checkpointDiffImage` canvas port, and the caption model is validated
 * parameter data humanized by the same rules as the proposal review card.
 * This component never renders model-authored strings, never touches a store,
 * and has no zoom/pan (fixed fit by design).
 *
 * IMP30 lane D presentation. This is the evidence a Keep/Undo decision rests
 * on, so the four comparison modes became one segmented control instead of
 * four loose buttons, the before/after frames are labelled rather than
 * captioned in passing, and each parameter delta is its own chip so a person
 * can read "what actually changed" without parsing a run-on line. The
 * measurement, the mode set, the alt texts, and every string are unchanged.
 */

export type AgentDiffViewerMode = 'side-by-side' | 'wipe' | 'onion-skin' | 'heatmap';

/** Validated scalar parameter values only — no objects, no model prose. */
export type AgentDiffViewerScalar = AgentProposalScalar;

export interface AgentDiffViewerParameterDelta {
  /** Machine parameter key from the validated proposal, e.g. `opacityBps`. */
  readonly parameter: string;
  /** Value before the edit; omit when the prior value is unknown. */
  readonly beforeValue?: AgentDiffViewerScalar;
  readonly afterValue: AgentDiffViewerScalar;
}

export interface AgentDiffViewerProps {
  readonly beforeDataUrl: string;
  readonly afterDataUrl: string;
  /** Delta heatmap raster; when absent the Heatmap mode is unavailable. */
  readonly heatmapDataUrl?: string | null;
  /** Validated parameter deltas rendered as a plain local caption. */
  readonly parameterDeltas?: readonly AgentDiffViewerParameterDelta[];
  /** Raster pixel size, used only to fix the stage aspect ratio. */
  readonly width?: number;
  readonly height?: number;
}

/** Exact alt texts are part of the contract (alpha-only changes included). */
export const AGENT_DIFF_BEFORE_ALT = 'Before local edit';
export const AGENT_DIFF_AFTER_ALT = 'After local edit';
export const AGENT_DIFF_HEATMAP_ALT = 'Change heatmap';

const WIPE_KEY_STEP = 2;
const WIPE_KEY_STEP_SHIFT = 10;

/**
 * Below this container width the two-up grid stacks (see `.cq-grid-pair` in
 * `src/index.css` — keep the two numbers identical; the sync is pinned by
 * `containerQueryLayout.test.ts`). This component lives in the resizable
 * Agent Run column (380–640px), where viewport breakpoints are always true,
 * so the branch is on the width the evidence actually has. The initial mode
 * stays "side-by-side" at every width: the e2e comparator contract pins the
 * default, and the segmented control keeps Wipe one click away when the
 * frames are stacked.
 */
export const AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX = 480;

interface ModeOption {
  readonly value: AgentDiffViewerMode;
  readonly label: string;
}

/** Enum-driven local labels; never model text. */
const MODE_OPTIONS: readonly ModeOption[] = Object.freeze([
  Object.freeze({ value: 'side-by-side', label: 'Side-by-side' } as const),
  Object.freeze({ value: 'wipe', label: 'Wipe' } as const),
  Object.freeze({ value: 'onion-skin', label: 'Onion-skin' } as const),
  Object.freeze({ value: 'heatmap', label: 'Heatmap' } as const),
]);

/** The shared review-card humanization rules, re-exported under this surface's names. */
export {
  agentProposalParameterLabel as agentDiffParameterLabel,
  agentProposalScalarValue as agentDiffParameterValue,
};

/** One caption line, e.g. `Opacity: 40% → 60%`. */
export function agentDiffCaptionLine(delta: AgentDiffViewerParameterDelta): string {
  const label = agentProposalParameterLabel(delta.parameter);
  const after = agentProposalScalarValue(delta.parameter, delta.afterValue);
  if (delta.beforeValue === undefined) return `${label}: ${after}`;
  return `${label}: ${agentProposalScalarValue(delta.parameter, delta.beforeValue)} → ${after}`;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Shared frame for the two-up figures and the single overlay stage. */
const STAGE_FRAME = 'rounded border border-border bg-canvas';
/** Explanatory body under a stage — read to decide, so never metadata-sized. */
const STAGE_NOTE = 'mt-2 text-[12px] leading-5 text-muted';

export function AgentDiffViewer({
  beforeDataUrl,
  afterDataUrl,
  heatmapDataUrl,
  parameterDeltas,
  width,
  height,
}: AgentDiffViewerProps) {
  const groupId = useId();
  const [mode, setMode] = useState<AgentDiffViewerMode>('side-by-side');
  const [wipePercent, setWipePercent] = useState(50);
  const [onionOpacityPercent, setOnionOpacityPercent] = useState(50);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const hasHeatmap = typeof heatmapDataUrl === 'string' && heatmapDataUrl.length > 0;
  // If the heatmap raster disappears while Heatmap mode is active, fall back
  // to the always-available side-by-side rendering instead of a blank stage.
  const activeMode: AgentDiffViewerMode =
    mode === 'heatmap' && !hasHeatmap ? 'side-by-side' : mode;

  const aspectRatio =
    typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0
      ? `${width} / ${height}`
      : '16 / 9';

  const wipeFromClientX = (clientX: number): void => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    setWipePercent(clampPercent(((clientX - rect.left) / rect.width) * 100));
  };

  const onDividerPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    draggingRef.current = true;
    try {
      // Route subsequent moves to the handle even when the pointer leaves it.
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is a browser enhancement; jsdom does not implement it.
    }
    wipeFromClientX(event.clientX);
  };

  const onDividerPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    wipeFromClientX(event.clientX);
  };

  const endDividerDrag = (): void => {
    draggingRef.current = false;
  };

  const onDividerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? WIPE_KEY_STEP_SHIFT : WIPE_KEY_STEP;
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = wipePercent - step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = wipePercent + step;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 100;
    if (next === null) return;
    event.preventDefault();
    setWipePercent(clampPercent(next));
  };

  // Shared by onion-skin and heatmap, which have no drag handle. Wipe renders
  // its own two-layer wrapper below instead: the drag maths reads `stageRef`,
  // which wipe binds to an unclipped outer wrapper so the 44px slider handle
  // survives at 0%/100% (inside this `overflow-hidden` stage, half the handle
  // was clipped away at the extremes — under WCAG 2.2 SC 2.5.8's 24px floor).
  const overlayStage = (children: ReactNode) => (
    <div
      className={`relative mt-3 w-full overflow-hidden ${STAGE_FRAME}`}
      style={{ aspectRatio }}
    >
      {children}
    </div>
  );

  return (
    <section
      aria-labelledby={`${groupId}-title`}
      className="cq-inline rounded border border-border bg-panel p-4"
    >
      <h3 className="text-[13px] font-medium text-primary" id={`${groupId}-title`}>
        Checkpoint Visual Diff
      </h3>
      <p className="mt-2 text-[12px] leading-5 text-muted">
        {AGENT_DIFF_COMPARISON_DETAIL_COPY}
      </p>
      {/*
        One segmented control instead of four loose buttons. The hairlines are
        the container's own background showing through a 1 px gap rather than
        per-button borders, so the seams stay correct when the row wraps in a
        narrow column — which is also why this may wrap at all: a four-mode
        control that scrolls sideways, or truncates "Side-by-side", is worse
        than a two-row control.
      */}
      <div
        aria-label="Comparison mode"
        className="mt-3 inline-flex flex-wrap gap-px overflow-hidden rounded border border-border bg-border"
        role="group"
      >
        {MODE_OPTIONS.map((option) => {
          const unavailable = option.value === 'heatmap' && !hasHeatmap;
          return (
            <button
              aria-pressed={mode === option.value}
              className="focus-ring min-h-11 bg-panel px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:bg-active aria-pressed:font-medium aria-pressed:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-panel"
              disabled={unavailable}
              key={option.value}
              onClick={() => setMode(option.value)}
              title={unavailable ? 'No heatmap was produced for this checkpoint' : undefined}
              type="button"
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {activeMode === 'side-by-side' ? (
        /*
          Container-driven, not viewport-driven: `sm:grid-cols-2` here was
          always true beside the canvas, so the Keep/Undo evidence rendered
          two-up even at the column's 380px minimum (~166px per frame).
          `.cq-grid-pair` (src/index.css) goes two-up only when THIS section
          is at least 480px wide, stacked otherwise.
        */
        <div className="cq-grid-pair mt-3 grid gap-3">
          <figure className="min-w-0">
            <figcaption className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">
              Before
            </figcaption>
            <img
              alt={AGENT_DIFF_BEFORE_ALT}
              className={`w-full object-contain ${STAGE_FRAME}`}
              src={beforeDataUrl}
              style={{ aspectRatio }}
            />
          </figure>
          <figure className="min-w-0">
            <figcaption className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">
              After
            </figcaption>
            <img
              alt={AGENT_DIFF_AFTER_ALT}
              className={`w-full object-contain ${STAGE_FRAME}`}
              src={afterDataUrl}
              style={{ aspectRatio }}
            />
          </figure>
        </div>
      ) : null}

      {activeMode === 'wipe' ? (
        <>
          {/*
            AX33 two-layer wipe stage. The drag maths (`wipeFromClientX`) reads
            THIS wrapper's rect, so it must stay exactly as wide as the clipped
            image stage inside it: full width, zero padding, zero border — any
            `p-*` or `border` here silently offsets every drag with no unit
            failure. The rasters keep `overflow-hidden` (their own inner stage,
            below) so they stay inside the rounded frame, while the 44px slider
            handle is that stage's SIBLING: as a child of the overflow-hidden
            stage it was clipped to 22px at 0%/100% — exactly where a person
            parks the divider to see one frame whole, and under WCAG 2.2
            SC 2.5.8's 24x24 minimum. Do NOT clamp `left` instead: that would
            detach the handle from the clipPath edge it rides.
          */}
          <div className="relative mt-3 w-full" ref={stageRef}>
            <div
              className={`relative w-full overflow-hidden ${STAGE_FRAME}`}
              style={{ aspectRatio }}
            >
              <img
                alt={AGENT_DIFF_BEFORE_ALT}
                className="absolute inset-0 h-full w-full object-contain"
                src={beforeDataUrl}
              />
              <img
                alt={AGENT_DIFF_AFTER_ALT}
                className="absolute inset-0 h-full w-full object-contain"
                src={afterDataUrl}
                style={{ clipPath: `inset(0 0 0 ${wipePercent}%)` }}
              />
            </div>
            <div
              aria-label="Wipe divider position"
              aria-orientation="horizontal"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={wipePercent}
              aria-valuetext={`${wipePercent}% before, ${100 - wipePercent}% after`}
              className="focus-ring absolute inset-y-0 flex w-11 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center"
              onKeyDown={onDividerKeyDown}
              onLostPointerCapture={endDividerDrag}
              onPointerCancel={endDividerDrag}
              onPointerDown={onDividerPointerDown}
              onPointerMove={onDividerPointerMove}
              onPointerUp={endDividerDrag}
              role="slider"
              style={{ left: `${wipePercent}%` }}
              tabIndex={0}
            >
              <span
                aria-hidden="true"
                className="h-full w-0.5 bg-accent shadow-sm shadow-black/20"
              />
              {/* Grab affordance: the 2 px line alone reads as decoration. */}
              <span
                aria-hidden="true"
                className="absolute left-1/2 h-6 w-3 -translate-x-1/2 rounded border border-strong bg-panel-raised shadow-sm shadow-black/30"
              />
            </div>
          </div>
          <p className={STAGE_NOTE}>
            Drag the divider or use arrow keys (2% steps, Shift for 10%). Left of the divider is before; right is after.
          </p>
        </>
      ) : null}

      {activeMode === 'onion-skin' ? (
        <>
          {overlayStage(
            <>
              <img
                alt={AGENT_DIFF_BEFORE_ALT}
                className="absolute inset-0 h-full w-full object-contain"
                src={beforeDataUrl}
              />
              <img
                alt={AGENT_DIFF_AFTER_ALT}
                className="absolute inset-0 h-full w-full object-contain"
                src={afterDataUrl}
                style={{ opacity: onionOpacityPercent / 100 }}
              />
            </>,
          )}
          <label className="mt-2 flex min-h-11 items-center gap-3 text-[12px] text-secondary">
            <span className="whitespace-nowrap">After opacity</span>
            <input
              aria-label="After opacity"
              className="focus-ring min-h-11 w-full accent-accent"
              max="100"
              min="0"
              onChange={(event) => setOnionOpacityPercent(clampPercent(Number(event.target.value)))}
              step="1"
              type="range"
              value={onionOpacityPercent}
            />
            <span className="numeric w-10 text-right">{onionOpacityPercent}%</span>
          </label>
        </>
      ) : null}

      {activeMode === 'heatmap' && hasHeatmap ? (
        <>
          {overlayStage(
            <>
              <img
                alt={AGENT_DIFF_AFTER_ALT}
                className="absolute inset-0 h-full w-full object-contain"
                src={afterDataUrl}
              />
              <img
                alt={AGENT_DIFF_HEATMAP_ALT}
                className="absolute inset-0 h-full w-full object-contain"
                src={heatmapDataUrl ?? undefined}
              />
            </>,
          )}
          <p className={STAGE_NOTE}>
            Colored pixels changed; brighter means a larger change (alpha-only changes included). Unchanged pixels stay clear.
          </p>
        </>
      ) : null}

      {parameterDeltas && parameterDeltas.length > 0 ? (
        <ul
          aria-label="Changed parameters"
          className="mt-3 flex flex-wrap gap-2"
        >
          {parameterDeltas.map((delta) => (
            <li
              className="numeric rounded border border-border bg-panel-raised px-2 py-1 text-[12px] leading-5 text-secondary"
              key={delta.parameter}
            >
              {agentDiffCaptionLine(delta)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
