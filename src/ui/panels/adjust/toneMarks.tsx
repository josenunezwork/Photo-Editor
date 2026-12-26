import { useLayoutEffect, useRef, useState } from 'react';

import { CHANNEL_LABELS } from '@/engine/ops/registry';
import type { CurveChannel, LevelsChannel } from '@/model/AdjustmentNode';
import type { HistogramData } from '@/model/Histogram';
import { ToggleGroup } from '@/ui/primitives';

import './toneMarks.css';
import { RANGE_ADJUSTMENT_COPY } from './rangeAdjustmentCopy';
import { formatToneLevel } from './useCurvePointEditing';

export type ToneChannel = CurveChannel | LevelsChannel;

export const TONE_CHANNELS: ToneChannel[] = ['value', 'red', 'green', 'blue', 'alpha'];

/** The color a channel is drawn in, wherever it is drawn. */
export function graphColorForChannel(channel: ToneChannel): string {
  if (channel === 'red') return 'var(--graph-red)';
  if (channel === 'green') return 'var(--graph-green)';
  if (channel === 'blue') return 'var(--graph-blue)';
  return 'var(--graph-neutral)';
}

/** All colors together are three lights that overlap; one color is one light; transparency is half a checker. */
function ChannelGlyph({ channel, edited }: { channel: ToneChannel; edited: boolean }) {
  return (
    <svg aria-hidden="true" className="h-4 w-4 overflow-visible" viewBox="0 0 16 16">
      {channel === 'value' ? (
        <g style={{ isolation: 'isolate' }}>
          {([['red', 8, 4.25], ['green', 5.5, 8.5], ['blue', 10.5, 8.5]] as const).map(([light, x, y]) => (
            <circle cx={x} cy={y} fill={graphColorForChannel(light)} key={light} r="3.5" style={{ mixBlendMode: 'screen' }} />
          ))}
        </g>
      ) : channel === 'alpha' ? <>
        <circle cx="8" cy="7" fill="none" r="4.25" stroke="currentColor" strokeWidth="1.25" />
        <path d="M8 2.75A4.25 4.25 0 0 0 3.75 7H8ZM8 7H12.25A4.25 4.25 0 0 1 8 11.25Z" fill="currentColor" />
      </> : <circle cx="8" cy="7" fill={graphColorForChannel(channel)} r="4.75" />}
      <circle className="tone-channel-mark" cx="8" cy="14.5" data-on={edited ? '' : undefined} fill="currentColor" r="1.75" />
    </svg>
  );
}

/** The channel, picked by its color. A dot under a channel says its tones no longer pass straight through. */
export function ToneChannelPicker({ channels = TONE_CHANNELS, combined, edited, label, onChange, value }: {
  channels?: readonly ToneChannel[];
  /** What the three colors together are called here. */
  combined: string;
  edited?: (channel: ToneChannel) => boolean;
  label: string;
  onChange: (channel: ToneChannel) => void;
  value: ToneChannel;
}) {
  return <span className="inline-flex" data-tone-channels="">
    <ToggleGroup
      coarse="floor"
      items={channels.map(channel => {
        const isEdited = edited?.(channel) ?? false;
        return {
          value: channel, iconOnly: true, icon: <ChannelGlyph channel={channel} edited={isEdited} />,
          label: (channel === 'value' ? combined : CHANNEL_LABELS[channel]) + (isEdited ? RANGE_ADJUSTMENT_COPY.editedSuffix : ''),
        };
      })}
      label={label}
      onValueChange={next => onChange(next as ToneChannel)}
      value={value}
    />
  </span>;
}

/** A tone as the channel shows it: a grey, or that much of one color. */
function toneColor(channel: ToneChannel, tone: number): string {
  const level = Math.round(Math.min(1, Math.max(0, tone)) * 255);
  if (channel === 'red') return `rgb(${level} 0 0)`;
  if (channel === 'green') return `rgb(0 ${level} 0)`;
  if (channel === 'blue') return `rgb(0 0 ${level})`;
  return `rgb(${level} ${level} ${level})`;
}

const PLATE_GAP_PX = 10;
const PLATE_EDGE_PX = 3;

export interface ToneReading {
  /** Where the tone sits, in px from the graph's top left corner. */
  x: number;
  y: number;
  input: number;
  output: number;
}

/**
 * The tone under the pointer and what it becomes, up and to the left of its place: a rising curve leaves that side free,
 * and so does the hand. At the left edge it slides over the place instead of changing sides, so it never jumps. It stays
 * mounted and keeps its last reading while it fades.
 */
export function TonePlate({ channel, reading }: { channel: ToneChannel; reading: ToneReading | null }) {
  const plate = useRef<HTMLSpanElement | null>(null);
  const last = useRef<ToneReading | null>(reading);
  if (reading) last.current = reading;
  const shown = last.current;
  useLayoutEffect(() => {
    const element = plate.current;
    if (!element || !shown) return;
    const { offsetWidth, offsetHeight } = element;
    const left = shown.x - PLATE_GAP_PX - offsetWidth;
    const top = shown.y - PLATE_GAP_PX - offsetHeight;
    const cornered = left < PLATE_EDGE_PX && top < PLATE_EDGE_PX;
    element.style.transform = `translate(${cornered ? shown.x + PLATE_GAP_PX : Math.max(PLATE_EDGE_PX, left)}px, ${Math.max(PLATE_EDGE_PX, top)}px)`;
  });
  if (!shown) return null;
  return (
    <span aria-hidden="true" className="tone-plate" data-shown={reading ? '' : undefined} data-tone-reading="" ref={plate}>
      <span className="tone-chip" style={{ background: `linear-gradient(90deg, ${toneColor(channel, shown.input)} 50%, ${toneColor(channel, shown.output)} 50%)` }} />
      {formatToneLevel(shown.input)}
      <ToneArrow />
      {formatToneLevel(shown.output)}
    </span>
  );
}

export function ToneArrow() {
  return <svg aria-hidden="true" className="h-2 w-2.5 shrink-0" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.25" viewBox="0 0 10 8"><path d="M1 4H9M6.25 1.25L9 4L6.25 6.75" /></svg>;
}

export type CurvePointMarkKind = 'untouched' | 'height' | 'both';

/** `height` is an end point: only its height is a value, so its mark is one line. */
export function CurvePointMark({ added, color, held, kind, leaving, selected, x, y }: {
  added: boolean; color: string; held: boolean; kind: CurvePointMarkKind; leaving: boolean; selected: boolean; x: number; y: number;
}) {
  return (
    <g className="tone-point" data-curve-point-dot={selected ? 'selected' : 'idle'} data-held={held ? '' : undefined} data-leaving={leaving ? '' : undefined}
      style={{ transform: `translate(${x}px, ${y}px)` }}>
      <g className={added ? 'tone-pop' : undefined}>
        <circle className="tone-ring" r="9" stroke={color} strokeWidth="1.75" />
        <circle className="tone-body" r="6" />
        <path className="tone-mark" d={kind === 'untouched' ? 'M0 0h.01' : kind === 'height' ? 'M-2.5 0H2.5' : 'M-2.5 0H2.5M0 -2.5V2.5'}
          data-dot={kind === 'untouched' ? '' : undefined} strokeWidth={kind === 'untouched' ? 3.25 : 1} />
      </g>
    </g>
  );
}

const HANDLE_SHAPE = 'M5.5 .9Q6 .9 6.4 1.3L9.7 4.7Q10.25 5.3 10.25 6.1V13.5A2.25 2.25 0 0 1 8 15.75H3A2.25 2.25 0 0 1 .75 13.5V6.1Q.75 5.3 1.3 4.7L4.6 1.3Q5 .9 5.5 .9Z';
const HANDLE_LEFT_HALF = 'M5.5 .9Q5 .9 4.6 1.3L1.3 4.7Q.75 5.3 .75 6.1V13.5A2.25 2.25 0 0 0 3 15.75H5.5Z';

/** The slider's thumb with a point, in the tone it sets: black, white, or the middle where the two meet. */
export function LevelsHandleMark({ tone, untouched }: { tone: 'black' | 'middle' | 'white'; untouched: boolean }) {
  const ink = tone === 'black' ? 'white' : 'black';
  return (
    <svg aria-hidden="true" className="h-4 w-[11px]" viewBox="0 0 11 16">
      <path className="tone-handle-ring" d={HANDLE_SHAPE} />
      <path className="tone-handle-ring" d={HANDLE_SHAPE} data-gap="" />
      <path d={HANDLE_SHAPE} fill={tone === 'black' ? 'black' : 'white'} />
      {tone === 'middle' ? <path d={HANDLE_LEFT_HALF} fill="black" /> : null}
      <path className="tone-handle-edge" d={HANDLE_SHAPE} />
      {untouched ? <circle cx="5.5" cy="10" fill={tone === 'middle' ? 'var(--graph-guide)' : ink} fillOpacity={tone === 'white' ? 0.8 : 1} r="1.75" />
        : tone === 'middle' ? null : <path d="M5.5 7V13" stroke={ink} strokeLinecap="round" strokeOpacity="0.7" />}
    </svg>
  );
}

/** How long the last tones stay up while the next ones are read. */
const HOLD_MS = 300;

/**
 * The tones to draw. While the photo is read again there are none for a moment; the last ones stay until then, so the
 * graph flows from the old to the new instead of dropping to the floor between them. Draw with it, never measure.
 */
export function useSteadyHistogram(histogram: HistogramData | null, owner: string | undefined): HistogramData | null {
  const last = useRef<{ histogram: HistogramData; owner: string | undefined } | null>(null);
  const [, expire] = useState(0);
  if (histogram) last.current = { histogram, owner };
  else if (last.current && last.current.owner !== owner) last.current = null;
  useLayoutEffect(() => {
    if (histogram || !last.current) return undefined;
    const timer = window.setTimeout(() => { last.current = null; expire(count => count + 1); }, HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [histogram, owner]);
  return histogram ?? last.current?.histogram ?? null;
}
