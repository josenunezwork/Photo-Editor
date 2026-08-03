import { useId, useRef, useState } from "react";

import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";

/**
 * Pure-props before/after comparator for one agent checkpoint transition.
 *
 * Everything rendered here is LOCAL text and locally derived rasters: the
 * before/after/heatmap images come from the revision-fenced
 * `checkpointDiffImage` canvas port, and the caption model is validated
 * parameter data humanized by the same rules as the proposal review card.
 * This component never renders model-authored strings, never touches a store,
 * and has no zoom/pan (fixed fit by design).
 */

export type AgentDiffViewerMode = "side-by-side" | "wipe" | "onion-skin" | "heatmap";

/** Validated scalar parameter values only — no objects, no model prose. */
export type AgentDiffViewerScalar = string | number | boolean | null;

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
export const AGENT_DIFF_BEFORE_ALT = "Before local edit";
export const AGENT_DIFF_AFTER_ALT = "After local edit";
export const AGENT_DIFF_HEATMAP_ALT = "Change heatmap";

const WIPE_KEY_STEP = 2;
const WIPE_KEY_STEP_SHIFT = 10;

interface ModeOption {
  readonly value: AgentDiffViewerMode;
  readonly label: string;
}

/** Enum-driven local labels; never model text. */
const MODE_OPTIONS: readonly ModeOption[] = Object.freeze([
  Object.freeze({ value: "side-by-side", label: "Side-by-side" } as const),
  Object.freeze({ value: "wipe", label: "Wipe" } as const),
  Object.freeze({ value: "onion-skin", label: "Onion-skin" } as const),
  Object.freeze({ value: "heatmap", label: "Heatmap" } as const),
]);

/** Same key humanization as the proposal review card. */
export function agentDiffParameterLabel(parameter: string): string {
  if (parameter === "opacityBps") return "Opacity";
  return parameter.replace(/^gimpshop\./, "").replace(/[_-]/g, " ");
}

/**
 * Same value humanization as the proposal review card for scalar values:
 * opacityBps → %, milliDegrees → degrees, pixel-valued keys → px.
 */
export function agentDiffParameterValue(
  parameter: string,
  value: AgentDiffViewerScalar,
): string {
  if (value === null) return "none";
  if (parameter === "opacityBps" && typeof value === "number") return `${value / 100}%`;
  if (parameter === "milliDegrees" && typeof value === "number") return `${value / 1000}°`;
  if (
    ["radius", "width", "height", "fontSize", "x", "y"].includes(parameter) &&
    typeof value === "number"
  )
    return `${value} px`;
  if (parameter === "lineHeight" && typeof value === "number") return `${value}×`;
  if (typeof value === "string") return value;
  return String(value);
}

/** One caption line, e.g. `Opacity: 40% → 60%`. */
export function agentDiffCaptionLine(delta: AgentDiffViewerParameterDelta): string {
  const label = agentDiffParameterLabel(delta.parameter);
  const after = agentDiffParameterValue(delta.parameter, delta.afterValue);
  if (delta.beforeValue === undefined) return `${label}: ${after}`;
  return `${label}: ${agentDiffParameterValue(delta.parameter, delta.beforeValue)} → ${after}`;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function AgentDiffViewer({
  beforeDataUrl,
  afterDataUrl,
  heatmapDataUrl,
  parameterDeltas,
  width,
  height,
}: AgentDiffViewerProps) {
  const groupId = useId();
  const [mode, setMode] = useState<AgentDiffViewerMode>("side-by-side");
  const [wipePercent, setWipePercent] = useState(50);
  const [onionOpacityPercent, setOnionOpacityPercent] = useState(50);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const hasHeatmap = typeof heatmapDataUrl === "string" && heatmapDataUrl.length > 0;
  // If the heatmap raster disappears while Heatmap mode is active, fall back
  // to the always-available side-by-side rendering instead of a blank stage.
  const activeMode: AgentDiffViewerMode =
    mode === "heatmap" && !hasHeatmap ? "side-by-side" : mode;

  const aspectRatio =
    typeof width === "number" && typeof height === "number" && width > 0 && height > 0
      ? `${width} / ${height}`
      : "16 / 9";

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
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = wipePercent - step;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = wipePercent + step;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = 100;
    if (next === null) return;
    event.preventDefault();
    setWipePercent(clampPercent(next));
  };

  const overlayStage = (children: ReactNode) => (
    <div
      className="relative mt-3 w-full overflow-hidden rounded border border-border bg-canvas"
      ref={stageRef}
      style={{ aspectRatio }}
    >
      {children}
    </div>
  );

  return (
    <section aria-labelledby={`${groupId}-title`} className="rounded border border-border bg-panel p-3">
      <h3 className="text-[13px] font-medium text-primary" id={`${groupId}-title`}>
        Checkpoint Visual Diff
      </h3>
      <p className="mt-1 text-[11px] leading-4 text-muted">
        Local before/after comparison of the last applied edit. Rendered on this device; nothing here is sent anywhere.
      </p>
      <div aria-label="Comparison mode" className="mt-2 flex flex-wrap gap-1" role="group">
        {MODE_OPTIONS.map((option) => {
          const unavailable = option.value === "heatmap" && !hasHeatmap;
          return (
            <button
              aria-pressed={mode === option.value}
              className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-secondary hover:bg-hover hover:text-primary aria-pressed:bg-active aria-pressed:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              disabled={unavailable}
              key={option.value}
              onClick={() => setMode(option.value)}
              title={unavailable ? "No heatmap was produced for this checkpoint" : undefined}
              type="button"
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {activeMode === "side-by-side" ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <figure className="min-w-0">
            <img
              alt={AGENT_DIFF_BEFORE_ALT}
              className="w-full rounded border border-border bg-canvas object-contain"
              src={beforeDataUrl}
              style={{ aspectRatio }}
            />
            <figcaption className="mt-1 text-[11px] text-muted">Before</figcaption>
          </figure>
          <figure className="min-w-0">
            <img
              alt={AGENT_DIFF_AFTER_ALT}
              className="w-full rounded border border-border bg-canvas object-contain"
              src={afterDataUrl}
              style={{ aspectRatio }}
            />
            <figcaption className="mt-1 text-[11px] text-muted">After</figcaption>
          </figure>
        </div>
      ) : null}

      {activeMode === "wipe" ? (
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
                style={{ clipPath: `inset(0 0 0 ${wipePercent}%)` }}
              />
              <div
                aria-label="Wipe divider position"
                aria-orientation="vertical"
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={wipePercent}
                aria-valuetext={`${wipePercent}% before, ${100 - wipePercent}% after`}
                className="focus-ring absolute inset-y-0 flex w-11 -translate-x-1/2 cursor-ew-resize touch-none items-stretch justify-center"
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
                <span aria-hidden="true" className="w-0.5 bg-accent shadow-sm shadow-black/20" />
              </div>
            </>,
          )}
          <p className="mt-1 text-[11px] text-muted">
            Drag the divider or use arrow keys (2% steps, Shift for 10%). Left of the divider is before; right is after.
          </p>
        </>
      ) : null}

      {activeMode === "onion-skin" ? (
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
          <label className="mt-2 flex min-h-11 items-center gap-2 text-[11px] text-secondary">
            <span className="whitespace-nowrap">After opacity</span>
            <input
              aria-label="After-image opacity"
              className="focus-ring min-h-11 w-full accent-accent"
              max="100"
              min="0"
              onChange={(event) => setOnionOpacityPercent(clampPercent(Number(event.target.value)))}
              step="1"
              type="range"
              value={onionOpacityPercent}
            />
            <span className="w-9 text-right tabular-nums">{onionOpacityPercent}%</span>
          </label>
        </>
      ) : null}

      {activeMode === "heatmap" && hasHeatmap ? (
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
          <p className="mt-1 text-[11px] text-muted">
            Colored pixels changed; brighter means a larger change (alpha-only changes included). Unchanged pixels stay clear.
          </p>
        </>
      ) : null}

      {parameterDeltas && parameterDeltas.length > 0 ? (
        <ul
          aria-label="Changed parameters"
          className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-secondary"
        >
          {parameterDeltas.map((delta) => (
            <li className="tabular-nums" key={delta.parameter}>
              {agentDiffCaptionLine(delta)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
