import { useCallback, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';

import { clsx } from 'clsx';
import { InspectorMetricCell } from './InspectorMetricCell';
import { ArrowLeft, ArrowRight } from 'lucide-react';

import { heldStepKeyRun } from '@/lib/history/stepKeyRun';
import { vectorSectionDisabledReason } from '@/lib/shell/adjustPanelNotes';
import { normalizeVectorHexColor } from '@/lib/vector/vectorLayer';
import {
  vectorGradientKindOptions,
  vectorStrokeAlignOptions,
  vectorStrokeCapOptions,
  vectorStrokeDashFor,
  vectorStrokeDashLength,
  vectorStrokeJoinOptions,
} from '@/lib/vector/vectorPanelOptions';
import { maxCornerRadius, rectPathWithRadius, roundedRectOf } from '@/lib/vector/rectCorners';
import { anchorAt, type VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import type { Document } from '@/model/Document';
import { createId, findLayerById, type Layer } from '@/model/Layer';
import {
  createVectorGradient, VECTOR_STROKE_DEFAULT_ALIGN, VECTOR_STROKE_DEFAULT_CAP,
  VECTOR_STROKE_DEFAULT_JOIN, type VectorGradient, type VectorStrokeAlign,
  type VectorStrokeCap, type VectorStrokeJoin,
} from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { ColorSwatch, DraftNumberInput, Select, Tooltip } from '@/ui/primitives';
import { SwitchFace } from '@/ui/primitives/Switch';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { Dial, type DialGesture } from '@/ui/primitives/Dial';

import { LineHeadsSegment, pathDirection, pathTakesHeads } from '@/ui/layout/LineHeadsSegment';

import { undoColorPick } from './undoColorPick';
import { useVectorStyleTarget, type VectorStyleGesture } from './useVectorStyleTarget';
import { VECTOR_STYLE_COPY as COPY, vectorAppearancePosition, vectorStyleToggleLabel, vectorStyleToggleTooltip, vectorStyleColorLabel } from './vectorSectionCopy';

export function VectorShapeStyleSection({ layer, selection }: { layer: Layer; selection: VectorAnchorRef | null }) {
  const layerId = layer.id;
  const target = useVectorStyleTarget(layer);
  const headingRef = useRef<HTMLParagraphElement>(null);
  const lostControlRef = useRef<LostControl | null>(null);
  const ordinalRef = useRef<HTMLInputElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  // Why a typed shape number, stroke width or dash became its min or max: shown under that
  // field until its next commit.
  const [clampNotice, setClampNotice] = useState(null as { field: 'ordinal' | 'width' | 'dash' | 'radius'; visit: number; text: string } | null);
  const focusedRequestRef = useRef(0);
  useLayoutEffect(() => {
    if (focusedRequestRef.current === focusRequest) return;
    focusedRequestRef.current = focusRequest;
    ordinalRef.current?.focus();
  }, [focusRequest, target.chooserVisit]);
  const content = layer.vector;
  if (!content) return null;
  const selectedShape = selection && anchorAt(content, selection) ? selection.shapeIndex : null;
  const editDisabledReason = vectorSectionDisabledReason(layer);
  const { shape, apply } = target;
  const editDisabled = editDisabledReason !== null || shape === null;
  const rect = shape ? roundedRectOf(shape.path) : null;
  const gradient = shape?.fill.gradient ?? null;
  const gradientStart = gradient?.stops[0]?.color ?? shape?.fill.color ?? '#3b82f6';
  const gradientEnd = gradient?.stops[gradient.stops.length - 1]?.color ?? '#000000';
  // The Dash field writes one even dash and gap; anything richer is about to be replaced by it.
  const dash = shape?.stroke.dash;
  const customDash = dash !== undefined && (dash.offset !== 0 || dash.pattern.some((length) => length !== dash.pattern[0]));
  const count = content.shapes.length;
  // The shape chooser starts a new visit on the very commit it explains, so only the style
  // fields are tied to the visit their figure was typed in.
  const noticeFor = (field: 'ordinal' | 'width' | 'dash' | 'radius') =>
    (clampNotice?.field === field && (field === 'ordinal' || clampNotice.visit === target.visit) ? clampNotice.text : null);
  const clampHandler = (field: 'ordinal' | 'width' | 'dash' | 'radius', label: string) => (typed: number, committed: number) =>
    setClampNotice({ field, visit: target.visit, text: clampNoticeText(label, typed, committed) });
  const buttonClass = 'btn btn-quiet focus-ring mo-press flex min-h-8 min-w-0 items-center justify-center gap-1 rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

  return (
    <div className="space-y-2">
      <div aria-label={COPY.targetGroup} className="space-y-2" role="group">
        {/* One shape needs no position; the line stays as the place focus returns to. */}
        <p aria-live="polite" className={clsx('focus-ring text-[11px] text-secondary', count === 1 && target.ordinal !== null && 'sr-only')} ref={headingRef} role="status" tabIndex={-1}>
          {target.ordinal === null ? (count === 0 ? COPY.empty : COPY.choose) : vectorAppearancePosition(target.ordinal, count)}
        </p>
        {count > 1 ? (
          <>
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1">
              <Tooltip content={COPY.previous} side="top">
                <button aria-label={COPY.previous} className={buttonClass}
                  aria-disabled={target.ordinal === 0 || count === 0}
                  onClick={() => { if (target.ordinal !== 0 && count > 0) target.choose(target.ordinal === null ? count - 1 : target.ordinal - 1); }}
                  onPointerDown={() => { if (target.ordinal !== 0 && count > 0) target.abandonDrafts(); }} type="button">
                  <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
              <div onPointerDownCapture={() => target.abandonDrafts(false)}
                onKeyDownCapture={event => {
                  if (event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'Escape')) {
                    event.stopPropagation();
                  } else if (event.key === 'Enter') {
                    setFocusRequest(previous => previous + 1);
                  }
                }}>
                <DraftNumberInput key={'ordinal-' + target.chooserVisit} inputRef={ordinalRef} label={COPY.ordinal}
                  disabled={target.ordinal === null} disabledTooltip={COPY.chooseTooltip}
                  max={count} min={1} step={1} value={target.ordinal === null ? 1 : target.ordinal + 1}
                  onClamp={clampHandler('ordinal', COPY.ordinal)}
                  onCommit={value => { setClampNotice(null); target.choose(Math.round(value) - 1); }} />
              </div>
              <Tooltip content={COPY.next} side="top">
                <button aria-label={COPY.next} className={buttonClass}
                  aria-disabled={target.ordinal === count - 1 || count === 0}
                  onClick={() => { if (target.ordinal !== count - 1 && count > 0) target.choose(target.ordinal === null ? 0 : target.ordinal + 1); }}
                  onPointerDown={() => { if (target.ordinal !== count - 1 && count > 0) target.abandonDrafts(); }} type="button">
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </div>
            <ClampNotice text={noticeFor('ordinal')} />
            <p className="text-[11px] leading-4 text-muted">{COPY.scope}</p>
          </>
        ) : null}
        {count > 0 && target.ordinal === null ? (
          <button className={buttonClass + ' w-full'} onClick={() => target.choose(0)}
            onPointerDown={() => target.abandonDrafts()} type="button">{COPY.chooseFirst}</button>
        ) : null}
        {count > 1 ? (
          <button aria-disabled={selectedShape === null} className={buttonClass + ' w-full whitespace-normal'}
            onClick={() => {
              const state = useEditorStore.getState();
              const anchor = state.vectorSelection;
              const vector = findLayerById(state.document?.layers, layerId)?.vector;
              if (anchor && vector && anchorAt(vector, anchor)) target.choose(anchor.shapeIndex);
            }}
            onPointerDown={() => { if (selectedShape !== null) target.abandonDrafts(); }} type="button">{COPY.useAnchor}</button>
        ) : null}
      </div>
      <p aria-live="polite" className="text-[11px] leading-4 text-secondary empty:sr-only" role="status">{target.refusal}</p>
      {shape ? <StyleDraftRegion focusTarget={headingRef} key={target.visit} lostControl={lostControlRef}>
          <div className="grid grid-cols-2 gap-2">
            <VectorStyleToggle
              checked={shape?.fill.enabled ?? false}
              disabled={editDisabled}
              disabledReason={editDisabledReason}
              label={COPY.fill}
              onChange={(enabled) => apply((target) => { target.fill.enabled = enabled; }, enabled ? COPY.enableFill : COPY.disableFill)}
            />
            <VectorColorField
              color={shape?.fill.color ?? '#3b82f6'}
              disabled={editDisabled}
              label={COPY.fillColor}
              // The store validates all-or-nothing and silently no-ops on a color it
              // cannot parse, so every value is normalized to #rrggbb on the way in.
              onChange={(color, gesture) => apply(
                (target) => { target.fill.color = normalizeVectorHexColor(color, target.fill.color); },
                COPY.editFillColor,
                gesture,
              )}
            />
          </div>

          {shape.fill.enabled ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <VectorStyleToggle
                  checked={gradient !== null}
                  disabled={editDisabled}
                  disabledReason={editDisabledReason}
                  label={COPY.gradient}
                  onChange={(enabled) => apply(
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
                    enabled ? COPY.enableGradient : COPY.disableGradient,
                  )}
                />
                {gradient ? (
                  <Select
                    disabled={editDisabled}
                    label={COPY.gradientKind}
                    onChange={(value) => apply(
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
                      COPY.editGradientKind,
                    )}
                    options={vectorGradientKindOptions()}
                    value={gradient.kind}
                  />
                ) : null}
              </div>

              {gradient ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <VectorColorField
                      color={gradientStart}
                      disabled={editDisabled}
                      label={COPY.gradientStart}
                      onChange={(color, gesture) => apply(
                        (target) => {
                          const stop = target.fill.gradient?.stops[0];

                          if (stop) {
                            stop.color = normalizeVectorHexColor(color, stop.color);
                          }
                        },
                        COPY.editGradientStart,
                        gesture,
                      )}
                    />
                    <VectorColorField
                      color={gradientEnd}
                      disabled={editDisabled}
                      label={COPY.gradientEnd}
                      onChange={(color, gesture) => apply(
                        (target) => {
                          const stops = target.fill.gradient?.stops;
                          const stop = stops?.[stops.length - 1];

                          if (stop) {
                            stop.color = normalizeVectorHexColor(color, stop.color);
                          }
                        },
                        COPY.editGradientEnd,
                        gesture,
                      )}
                    />
                  </div>

                  {gradient.kind === 'linear' ? (
                    <div className="flex items-center gap-2">
                      <Dial
                        createGesture={() => angleGesture(gradient.angleDeg, (angle, gesture) => apply(
                          (target) => { if (target.fill.gradient?.kind === 'linear') target.fill.gradient.angleDeg = angle % 360; },
                          COPY.editGradientAngle,
                          gesture,
                        ), target.takeBack)}
                        defaultValue={0}
                        disabled={editDisabled}
                        label={COPY.gradientAngle + ' dial'}
                        max={360}
                        min={0}
                        size="row"
                        turns="clockwise"
                        value={gradient.angleDeg}
                      />
                      <div className="min-w-0 flex-1"><InspectorMetricCell disabled={editDisabled}>
                      <DraftNumberInput
                        className="!text-primary"
                        variant="inline"
                        disabled={editDisabled}
                        label={COPY.gradientAngle}
                        math
                        unit="deg"
                        onCommit={(angle) => apply(
                          (target) => {
                            const current = target.fill.gradient;

                            if (current?.kind === 'linear') {
                              // Leave the field unbounded so its draft reaches this modulo intact.
                              current.angleDeg = ((angle % 360) + 360) % 360;
                            }
                          },
                          COPY.editGradientAngle,
                        )}
                        step={1}
                        value={gradient.angleDeg}
                      />
                      </InspectorMetricCell></div>
                    </div>
                  ) : null}
                </>
              ) : null}
              {gradient && gradient.stops.length > 2 ? <p className="text-[11px] leading-4 text-muted">{COPY.gradientScope}</p> : null}
            </>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <VectorStyleToggle
              checked={shape?.stroke.enabled ?? false}
              disabled={editDisabled}
              disabledReason={editDisabledReason}
              label={COPY.stroke}
              onChange={(enabled) => apply((target) => { target.stroke.enabled = enabled; }, enabled ? COPY.enableStroke : COPY.disableStroke)}
            />
            <VectorColorField
              color={shape?.stroke.color ?? '#ececf0'}
              disabled={editDisabled}
              label={COPY.strokeColor}
              onChange={(color, gesture) => apply(
                (target) => { target.stroke.color = normalizeVectorHexColor(color, target.stroke.color); },
                COPY.editStrokeColor,
                gesture,
              )}
            />
          </div>

          {shape.stroke.enabled ? (
            <>
              <InspectorMetricCell disabled={editDisabled}>
                <DraftNumberInput
                  className="!text-primary"
                  variant="inline"
                  disabled={editDisabled}
                  label={COPY.strokeWidth}
                  math
                  unit="px"
                  max={512}
                  min={0}
                  onClamp={clampHandler('width', COPY.strokeWidth)}
                  onCommit={(width) => { setClampNotice(null); apply(
                    (target) => { target.stroke.width = Math.max(0, width); },
                    COPY.editStrokeWidth,
                  ); }}
                  step={1}
                  value={shape?.stroke.width ?? 0}
                />
              </InspectorMetricCell>
              <ClampNotice text={noticeFor('width')} />

              {pathTakesHeads(shape.path) ? (
                <div className="flex items-center justify-between gap-2">
                  <span aria-hidden="true" className="text-[12px] text-secondary">{COPY.heads}</span>
                  <LineHeadsSegment
                    direction={pathDirection(shape.path, layer.rotation)}
                    disabled={editDisabled}
                    onChange={(heads) => apply((target) => {
                      if (heads === 'none') delete target.stroke.heads;
                      else target.stroke.heads = heads;
                    }, COPY.editHeads)}
                    value={shape.stroke.heads ?? 'none'}
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-3 gap-2">
                <div className="min-w-0 space-y-1">
                  <span aria-hidden="true" className="block text-[11px] text-muted">{COPY.align}</span>
                  <Select
                    disabled={editDisabled}
                    label={COPY.strokeAlign}
                    onChange={(value) => apply(
                      (target) => { target.stroke.align = value as VectorStrokeAlign; },
                      COPY.editStrokeAlign,
                    )}
                    options={vectorStrokeAlignOptions()}
                    value={shape?.stroke.align ?? VECTOR_STROKE_DEFAULT_ALIGN}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <span aria-hidden="true" className="block text-[11px] text-muted">{COPY.cap}</span>
                  <Select
                    disabled={editDisabled}
                    label={COPY.strokeCap}
                    onChange={(value) => apply(
                      (target) => { target.stroke.cap = value as VectorStrokeCap; },
                      COPY.editStrokeCap,
                    )}
                    options={vectorStrokeCapOptions()}
                    value={shape?.stroke.cap ?? VECTOR_STROKE_DEFAULT_CAP}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <span aria-hidden="true" className="block text-[11px] text-muted">{COPY.join}</span>
                  <Select
                    disabled={editDisabled}
                    label={COPY.strokeJoin}
                    onChange={(value) => apply(
                      (target) => { target.stroke.join = value as VectorStrokeJoin; },
                      COPY.editStrokeJoin,
                    )}
                    options={vectorStrokeJoinOptions()}
                    value={shape?.stroke.join ?? VECTOR_STROKE_DEFAULT_JOIN}
                  />
                </div>
              </div>

              <InspectorMetricCell disabled={editDisabled}>
                <DraftNumberInput
                  className="!text-primary"
                  variant="inline"
                  disabled={editDisabled}
                  label={COPY.strokeDash}
                  math
                  unit="px"
                  max={512}
                  min={0}
                  onClamp={clampHandler('dash', COPY.strokeDash)}
                  onCommit={(length) => { setClampNotice(null); apply(
                    (target) => {
                      const dash = vectorStrokeDashFor(Math.max(0, length));

                      if (dash) {
                        target.stroke.dash = dash;
                      } else {
                        delete target.stroke.dash;
                      }
                    },
                    COPY.editStrokeDash,
                  ); }}
                  step={1}
                  value={vectorStrokeDashLength(shape?.stroke ?? {})}
                />
              </InspectorMetricCell>
              <ClampNotice text={noticeFor('dash')} />

              {customDash ? <p className="text-[11px] leading-4 text-muted">{COPY.dashScope}</p> : null}
            </>
          ) : null}

          {rect ? (
            <>
              <InspectorMetricCell disabled={editDisabled}>
                <DraftNumberInput
                  className="!text-primary"
                  variant="inline"
                  disabled={editDisabled}
                  label={COPY.cornerRadius}
                  math
                  unit="px"
                  max={Math.floor(maxCornerRadius(rect))}
                  min={0}
                  onClamp={clampHandler('radius', COPY.cornerRadius)}
                  onCommit={(radius) => { setClampNotice(null); apply(
                    (target) => { target.path = rectPathWithRadius(rect, radius); },
                    COPY.editCornerRadius,
                  ); }}
                  step={1}
                  value={Math.round(rect.radius)}
                />
              </InspectorMetricCell>
              <ClampNotice text={noticeFor('radius')} />
            </>
          ) : null}
      </StyleDraftRegion> : null}
    </div>
  );
}

interface LostControl { readonly name: string; readonly index: number; readonly count: number }
const CONTROLS = 'button, input, [role="slider"]';
const controlName = (control: Element): string => {
  const label = control.getAttribute('aria-label') ?? (control instanceof HTMLInputElement ? control.labels?.[0]?.textContent : null);
  // A switch says whether it is on in its own name, which is what Undo changes.
  return control.tagName + ' ' + (label ?? control.textContent ?? '').replace(/ (enabled|disabled)$/, '');
};

function StyleDraftRegion({ children, focusTarget, lostControl }: {
  children: ReactNode;
  focusTarget: RefObject<HTMLParagraphElement>;
  /** Outlives the region: the control that had focus when the last one went away. */
  lostControl: MutableRefObject<LostControl | null>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const heading = focusTarget.current;
    // Undo and Redo draw the fields anew. The key was pressed on one of them, and the next key is meant for it too.
    const lost = lostControl.current;
    lostControl.current = null;
    if (lost && root && heading && root.ownerDocument.activeElement === heading) {
      const controls = [...root.querySelectorAll<HTMLElement>(CONTROLS)];
      const control = controls.find((candidate) => controlName(candidate) === lost.name)
        ?? (controls.length === lost.count ? controls[lost.index] : undefined);
      control?.focus({ preventScroll: true });
    }
    return () => {
      const focused = root?.ownerDocument.activeElement;
      if (root && focused && root.contains(focused) && heading?.isConnected
        && heading.getClientRects().length > 0) {
        const controls = [...root.querySelectorAll(CONTROLS)];
        lostControl.current = { name: controlName(focused), index: controls.indexOf(focused), count: controls.length };
        heading.focus();
      }
    };
  }, [focusTarget, lostControl]);
  return (
    <div className="space-y-2" ref={rootRef} onKeyDownCapture={event => {
      if (event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'Escape')) event.stopPropagation();
    }}>{children}</div>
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
    <Tooltip content={disabledReason ?? vectorStyleToggleTooltip(label, checked)} side="bottom">
      <button
        aria-label={vectorStyleToggleLabel(label, checked, disabled ? disabledReason : null)}
        aria-pressed={checked}
        className={clsx(
          'focus-ring mo-press flex h-7 items-center justify-between rounded pr-1.5 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11',
          checked ? 'text-primary' : 'text-secondary',
          disabled ? 'cursor-default opacity-dim' : 'hover:text-primary',
        )}
        aria-disabled={disabled || undefined}
        onClick={() => { if (!disabled) onChange(!checked); }}
        type="button"
      >
        <span>{label}</span>
        <SwitchFace on={checked} />
      </button>
    </Tooltip>
  );
}

/** The dial's last run of step keys: the angle it began on, for the taps that join it. */
let angleKeyRun: { readonly key: string; readonly start: number } | null = null;

/** One drag of the gradient's dial, or one run of taps: every tick is live on the photo and joins one History step; ending where it began leaves none. */
function angleGesture(start: number, write: (angle: number, gesture: VectorStyleGesture) => void, undoStep: typeof undoColorPick): DialGesture | null {
  const undoDocument = useEditorStore.getState().document;
  if (!undoDocument) return null;
  const stepKeys = heldStepKeyRun();
  const key = stepKeys ?? createId('vector-angle-gesture');
  const joins = stepKeys !== undefined && angleKeyRun?.key === stepKeys
    && useEditorStore.getState().history.undoStack.at(-1)?.coalesceKey === stepKeys;
  if (stepKeys !== undefined && !joins) angleKeyRun = { key: stepKeys, start };
  const runStart = joins ? angleKeyRun!.start : start;
  let last = start;
  let written: Document | null = null;
  const takeBack = () => undoStep(written && { key, document: written });
  return {
    preview: (angle) => {
      const { document, history } = useEditorStore.getState();
      // Another edit, an undo or a reload in between ends the drag.
      if (written && (document !== written || history.undoStack.at(-1)?.coalesceKey !== key)) return false;
      write(angle, { key, undoDocument });
      written = useEditorStore.getState().document;
      last = angle;
      return true;
    },
    commit: () => { if (last === runStart) takeBack(); },
    // The run's earlier taps are already kept; only this one goes back.
    cancel: () => { if (joins && start !== runStart) write(start, { key, undoDocument }); else takeBack(); },
  };
}

/**
 * The in-app picker reports every tick of a drag, so each pick is one gesture: the
 * first tick opens it with the pre-pick document, and closing the picker ends it. A tick joins the open gesture only while its row is still the top of History and
 * the document is the one it last wrote; any other edit, undo, clear or reload in between
 * starts a new gesture from the current document, so a stale pre-pick document can never
 * become an undo target.
 */
function VectorColorField({
  color,
  disabled,
  label,
  onChange,
}: {
  color: string;
  disabled: boolean;
  label: string;
  onChange: (color: string, gesture: VectorStyleGesture) => void;
}) {
  const gesture = useRef<(VectorStyleGesture & { lastDocument: Document | null }) | null>(null);
  const [picking, setPicking] = useState(false);
  const pickColors = useRef<{ start: string; latest: string } | null>(null);
  // A remount must not reuse the previous mount's first key.
  const [instanceId] = useState(() => createId('vector-color-gesture'));
  const gestureCount = useRef(0);

  const endGesture = useCallback(() => {
    gesture.current = null;
    pickColors.current = null;
  }, []);
  const cancelPick = () => {
    const open = gesture.current;
    endGesture();
    undoColorPick(open && { key: open.key, document: open.lastDocument });
  };
  /** A pick that ends on the color it started from is not an edit. */
  const settlePick = () => {
    const colors = pickColors.current;
    if (colors && colors.latest.toLowerCase() === colors.start.toLowerCase()) cancelPick();
    else endGesture();
  };

  const write = (next: string) => {
    const state = useEditorStore.getState();
    const document = state.document;
    const topKey = state.history.undoStack[state.history.undoStack.length - 1]?.coalesceKey ?? null;
    if (gesture.current && (gesture.current.key !== topKey || gesture.current.lastDocument !== document)) endGesture();
    if (!gesture.current) {
      if (!document) return;
      gestureCount.current += 1;
      gesture.current = { key: instanceId + ':' + gestureCount.current.toString(), undoDocument: document, lastDocument: null };
    }
    const open = gesture.current;
    pickColors.current = { start: pickColors.current?.start ?? color, latest: next };
    onChange(next, { key: open.key, undoDocument: open.undoDocument });
    open.lastDocument = useEditorStore.getState().document;
  };

  return (
    // Focus inside the picker reaches this trigger through the portal; an open tooltip would then take the first Escape.
    <Tooltip content={vectorStyleColorLabel(label, color)} open={picking ? false : undefined} side="bottom">
      <div
        className={clsx(
          'flex h-7 items-center gap-2 rounded bg-control-fill px-2 text-[12px] text-secondary',
          disabled && 'cursor-default text-muted',
        )}
      >
        <ColorSwatch disabled={disabled} hideLabel label={label} onCancel={cancelPick} onChange={write} onOpenChange={(open) => { setPicking(open); if (!open) settlePick(); }} value={color} />
        <span className="numeric truncate">{color.toUpperCase()}</span>
      </div>
    </Tooltip>
  );
}
