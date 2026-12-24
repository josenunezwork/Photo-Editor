import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import * as SliderPrimitive from '@radix-ui/react-slider';

import {
  blendIfStopAriaLabel,
  blendIfTrackGradient,
  BLEND_IF_BANDS,
  BLEND_IF_BAND_LABEL,
  BLEND_IF_CHANNEL_LABEL,
  blendIfRangeToStops,
  stopsToBlendIfRange,
  type BlendIfBand,
} from '@/lib/shell/blendIfMeta';
import {
  BLEND_IF_CHANNELS,
  DEFAULT_BLEND_IF,
  isDefaultBlendIf,
  OPEN_BLEND_IF_RANGE,
  type BlendIf,
  type BlendIfChannel,
  type Layer,
} from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { Select } from '@/ui/primitives/Select';
import { BlendIfReviewLauncher } from './BlendIfReviewLauncher';
import { createLayerPropertyGesture } from './layerPropertyGesture';

const CHANNEL_OPTIONS = BLEND_IF_CHANNELS.map((channel) => ({
  value: channel,
  label: BLEND_IF_CHANNEL_LABEL[channel],
}));

type BlendIfPointerGesture = {
  readonly index: number;
  readonly lastValue: number;
  readonly pointerId: number;
  readonly rootWidth: number;
  readonly startClientX: number;
  readonly startValue: number;
  readonly stops: readonly number[];
};

/**
 * One four-stop band. Radix's Slider is natively multi-thumb and keeps its value array sorted, so
 * the ascending stop order the shader treats as a precondition is maintained by the control itself
 * rather than re-derived on every change. Overlapping thumbs are legal and are exactly what an
 * un-split (hard-cut) Photoshop stop means.
 *
 * Photoshop hides the second half of each pair until you Alt-drag. Both halves are always shown and
 * always focusable here: the split state is the whole point of the control, and an Alt-only affordance
 * is neither discoverable nor reachable from a keyboard.
 */
function BlendIfBandTrack({
  band,
  channel,
  layer,
  onCancel,
  onChange,
  onCommit: commitRun,
}: {
  band: BlendIfBand;
  channel: BlendIfChannel;
  layer: Layer;
  onCancel: () => void;
  onChange: (band: BlendIfBand, stops: readonly number[]) => void;
  onCommit: () => void;
}) {
  const range = layer.blendIf?.[band] ?? OPEN_BLEND_IF_RANGE;
  const stops = blendIfRangeToStops(range);
  const pointerGesture = useRef<BlendIfPointerGesture | null>(null);
  // `live`: this band has a preview to cancel. `escaped`: Escape ended it while the pointer or key is still
  // down, so the rest of that press changes nothing.
  const slide = useRef({ live: false, escaped: false, pointerDown: false });
  const onSlide = (next: readonly number[]) => {
    if (slide.current.escaped) return;
    slide.current.live = true;
    onChange(band, next);
  };
  const onCommit = useCallback(() => {
    slide.current.live = false;
    commitRun();
  }, [commitRun]);
  // The stop whose value bubble shows: the one being dragged, else the keyboard-focused one.
  const [dragging, setDragging] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const bubbleIndex = dragging ?? focused;
  // Why a typed stop became a different number, shown while that stop still holds it.
  const [clamped, setClamped] = useState<{ index: number; kept: number; text: string } | null>(null);
  const keepBetweenNeighbours = (index: number, typed: number): number => {
    const lower = index === 0 ? 0 : stops[index - 1] as number;
    const upper = index === stops.length - 1 ? 255 : stops[index + 1] as number;
    return Math.min(upper, Math.max(lower, Math.round(typed)));
  };
  const noteClamp = (index: number, typed: number, kept: number) => {
    setClamped(kept === Math.round(typed) ? null
      : { index, kept, text: clampNoticeText(blendIfStopAriaLabel(band, index), typed, kept) });
  };

  useEffect(() => {
    // On the window: Radix can replace the focused thumb mid-drag, and Escape would then miss the track.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !slide.current.live) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      slide.current.live = false;
      slide.current.escaped = true;
      setDragging(null);
      onCancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel]);

  const endPointerGesture = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = pointerGesture.current;

    if (!gesture) {
      return;
    }

    if (gesture.pointerId !== event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    pointerGesture.current = null;
    setDragging(null);
    if (event.currentTarget.hasPointerCapture(gesture.pointerId)) {
      event.currentTarget.releasePointerCapture(gesture.pointerId);
    }
    onCommit();
  }, [onCommit]);
  const releasePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointerGesture.current || pointerGesture.current.pointerId === event.pointerId) slide.current.pointerDown = false;
    endPointerGesture(event);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-secondary">{BLEND_IF_BAND_LABEL[band]}</span>
      </div>
      <SliderPrimitive.Root
        className="relative flex h-5 w-full cursor-ew-resize touch-none select-none items-center [@media(pointer:coarse)]:h-[88px]"
        data-blend-if-track={band}
        max={255}
        min={0}
        minStepsBetweenThumbs={0}
        onBlur={(event) => {
          // A key released after focus left the track never reaches it, so leaving ends the nudge.
          if (!slide.current.pointerDown && !event.currentTarget.contains(event.relatedTarget)) onCommit();
        }}
        onKeyDownCapture={(event) => { if (!event.repeat) slide.current.escaped = false; }}
        onKeyUp={(event) => {
          // Radix can replace the controlled thumb after onValueChange, which detaches the element
          // the keyup would otherwise land on. Commit from the surviving root so a keyboard nudge
          // always closes its coalesced run — the same fix `Slider` carries.
          if (['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home'].includes(event.key)) {
            onCommit();
          }
        }}
        onValueChange={onSlide}
        onValueCommit={onCommit}
        onLostPointerCaptureCapture={releasePointer}
        onPointerCancelCapture={releasePointer}
        onPointerDownCapture={(event) => {
          if (pointerGesture.current && pointerGesture.current.pointerId !== event.pointerId) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          slide.current.pointerDown = true;
          slide.current.escaped = false;
        }}
        onPointerMoveCapture={(event) => {
          const gesture = pointerGesture.current;
          if (!gesture) {
            return;
          }

          if (gesture.pointerId !== event.pointerId) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }

          event.preventDefault();
          event.stopPropagation();
          const lower = gesture.index === 0 ? 0 : gesture.stops[gesture.index - 1] as number;
          const upper = gesture.index === gesture.stops.length - 1
            ? 255
            : gesture.stops[gesture.index + 1] as number;
          const candidate = Math.min(upper, Math.max(lower, Math.round(
            gesture.startValue + ((event.clientX - gesture.startClientX) * 255) / gesture.rootWidth,
          )));

          if (candidate === gesture.lastValue) {
            return;
          }

          pointerGesture.current = { ...gesture, lastValue: candidate };
          const next = [...gesture.stops];
          next[gesture.index] = candidate;
          onSlide(next);
        }}
        onPointerUpCapture={releasePointer}
        step={1}
        value={[...stops]}
      >
        <SliderPrimitive.Track
          className="relative h-2.5 grow overflow-hidden rounded border border-strong"
          style={{ backgroundImage: blendIfTrackGradient(channel) }}
        >
          {/*
            Radix's own Range spans the lowest thumb to the highest, which for four stops is very
            nearly the whole track and says nothing. The informative span is the FULLY OPAQUE core
            between the two inner stops, so it is drawn directly. The outer spans are the ramps.
          */}
          <span
            aria-hidden="true"
            className="absolute inset-y-0 border-x-2 border-accent"
            style={{
              left: `${((stops[1] / 255) * 100).toString()}%`,
              width: `${(((stops[2] - stops[1]) / 255) * 100).toString()}%`,
            }}
          />
        </SliderPrimitive.Track>
        {bubbleIndex === null ? null : (
          // Decorative echo of the thumb's own aria-valuetext, so it is hidden from assistive tech.
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-full z-10 mb-0.5 -translate-x-1/2 rounded border border-strong bg-elevated px-1 py-px text-[11px] leading-4 tabular-nums text-primary shadow-sm"
            data-blend-if-bubble={bubbleIndex.toString()}
            style={{ left: `${((stops[bubbleIndex] as number) / 255 * 100).toString()}%` }}
          >
            {stops[bubbleIndex]}
          </span>
        )}
        {stops.map((stop, index) => {
          // Pair members occupy adjacent coarse lanes while their visual marks retain one exact x.
          const hitHalf = index % 2 === 0
            ? '[@media(pointer:coarse)]:before:bottom-1/2'
            : '[@media(pointer:coarse)]:before:top-1/2';

          return (
            <SliderPrimitive.Thumb
              aria-label={blendIfStopAriaLabel(band, index)}
              aria-valuetext={stop.toString()}
              className={`focus-ring relative block h-5 w-2.5 -translate-y-0 rounded-[3px] border border-strong bg-primary shadow-sm ring-2 ring-[color:var(--bg-inset)] transition-transform duration-150 ease-pro hover:scale-110 active:scale-110 motion-reduce:transition-none [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:h-11 [@media(pointer:coarse)]:before:w-11 [@media(pointer:coarse)]:before:-translate-x-1/2 [@media(pointer:coarse)]:before:content-[''] ${hitHalf}`}
              data-blend-if-stop={index.toString()}
              key={`${band}-${index.toString()}`}
              onBlur={() => setFocused(null)}
              onPointerDown={(event) => {
                const root = event.currentTarget.closest<HTMLElement>('[data-blend-if-track]');

                if (!root || event.button > 0) {
                  return;
                }

                if (pointerGesture.current !== null) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }

                const width = root.getBoundingClientRect().width;
                if (width <= 0) {
                  return;
                }

                // Radix maps the raw pointer position on every move. A widened coarse target would
                // therefore jump from its edge; retain the press value and move by relative distance.
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.focus({ preventScroll: true });
                root.setPointerCapture(event.pointerId);
                setDragging(index);
                pointerGesture.current = {
                  index,
                  lastValue: stops[index] as number,
                  pointerId: event.pointerId,
                  rootWidth: width,
                  startClientX: event.clientX,
                  startValue: stops[index] as number,
                  stops: [...stops],
                };
              }}
              onKeyDown={(event) => {
                // A key press (not a mouse focus) is what shows the bubble outside a drag.
                setFocused(index);
                if (event.key !== 'Home' && event.key !== 'End') {
                  return;
                }

                event.preventDefault();
                const next = [...stops];
                // Preserve the focused stop's identity. The four values are normalized in ascending
                // order, so an unconstrained Home or End would sort through its neighbors and move
                // a differently named stop instead of this thumb.
                next[index] = event.key === 'Home'
                  ? (index === 0 ? 0 : stops[index - 1] as number)
                  : (index === stops.length - 1 ? 255 : stops[index + 1] as number);
                onChange(band, next);
                onCommit();
              }}
            />
          );
        })}
      </SliderPrimitive.Root>
      {/*
        Two rows of a stop PAIR rather than four peers, because that is the mental model: each row
        is one Photoshop stop, and "from"/"to" being different is what splits it into a ramp.
        `NumberInput` renders its visible label in a fixed 32px span, so the visible text stays two
        short words and the full description goes to `aria-label`. A typed number commits once, on
        Enter or blur, and stays between its named neighbours like a drag or Home/End does: committing
        every keystroke re-sorted all four stops on the first digit.
      */}
      {([['Black', 0], ['White', 2]] as const).map(([pairLabel, first]) => (
        <div className="grid grid-cols-[38px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1 [@media(pointer:coarse)]:[&_input]:h-11" key={`${band}-${pairLabel}`}>
          <span className="text-[11px] text-muted">{pairLabel}</span>
          {[first, first + 1].map((index) => (
            <DraftNumberInput
              aria-label={blendIfStopAriaLabel(band, index)}
              key={`${band}-input-${index.toString()}`}
              label={index === first ? 'from' : 'to'}
              max={255}
              min={0}
              onClamp={(typed, committed) => noteClamp(index, typed, keepBetweenNeighbours(index, committed))}
              onCommit={(typed) => {
                const kept = keepBetweenNeighbours(index, typed);
                noteClamp(index, typed, kept);
                if (kept === stops[index]) return;
                const next = [...stops];
                next[index] = kept;
                onChange(band, next);
                onCommit();
              }}
              step={1}
              value={stops[index]}
            />
          ))}
        </div>
      ))}
      <ClampNotice text={clamped && stops[clamped.index] === clamped.kept ? clamped.text : null} />
    </div>
  );
}

export function BlendIfWidget({ layer, active = false, documentId = null, previewConflict = () => false }: {
  layer: Layer;
  active?: boolean;
  documentId?: string | null;
  previewConflict?: () => boolean;
}) {
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const setLayerBlendIf = useEditorStore((state) => state.setLayerBlendIf);
  const blendIf = layer.blendIf ?? DEFAULT_BLEND_IF;
  // One drag or key press: previews live, one History entry when it ends, none when Escape cancels it.
  const run = useRef<ReturnType<typeof createLayerPropertyGesture> | null>(null);

  const commit = useCallback(() => {
    const open = run.current;
    run.current = null;
    open?.commit();
  }, []);

  const cancel = useCallback(() => {
    const open = run.current;
    run.current = null;
    open?.cancel();
  }, []);

  // Leaving mid-gesture keeps the edit, as letting go would, and never strands an open preview.
  useEffect(() => commit, [commit]);

  const writeNow = (next: BlendIf) => {
    commit();
    setLayerBlendIf(layer.id, next);
  };

  const changeBand = useCallback((band: BlendIfBand, stops: readonly number[]) => {
    run.current ??= createLayerPropertyGesture(layer.id, { kind: 'blend-if' });
    run.current.preview({ ...blendIf, [band]: stopsToBlendIfRange(stops) });
  }, [blendIf, layer.id]);

  return (
    <div className="space-y-3 p-3" ref={sectionRef}>
      <div className="grid grid-cols-[minmax(0,1fr)_110px] items-center gap-2">
        <span className="text-[11px] text-secondary">Channel</span>
        <Select
          label="Blend If channel"
          onChange={(value) => writeNow({ ...blendIf, channel: value as BlendIfChannel })}
          options={CHANNEL_OPTIONS}
          value={blendIf.channel}
        />
      </div>
      {BLEND_IF_BANDS.map((band) => (
        <BlendIfBandTrack
          band={band}
          channel={blendIf.channel}
          key={band}
          layer={layer}
          onCancel={cancel}
          onChange={changeBand}
          onCommit={commit}
        />
      ))}
      <BlendIfReviewLauncher
        active={active}
        documentId={documentId}
        layerId={layer.id}
        previewConflict={previewConflict}
        resetButton={(
          <button
            className="btn btn-quiet focus-ring mo-press h-7 min-h-7 w-full rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            disabled={isDefaultBlendIf(layer.blendIf)}
            onClick={() => writeNow(DEFAULT_BLEND_IF)}
            type="button"
          >
            Reset
          </button>
        )}
        sectionRef={sectionRef}
      />
      <p className="text-[11px] text-muted">Drag the halves of a stop apart to soften the edge.</p>
    </div>
  );
}
