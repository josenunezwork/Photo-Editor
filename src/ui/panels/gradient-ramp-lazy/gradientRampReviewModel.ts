import type { GradientRamp } from '@/model/AdjustmentNode';

export type RampStop = GradientRamp['stops'][number];
export interface RampFields { readonly offset: string; readonly opacity: string; readonly color: string; }

export function rampNumber(text: string): number | null {
  const value = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}
export function reviewedStop(stop: RampStop, fields: RampFields): RampStop | null {
  const offset = rampNumber(fields.offset);
  const opacity = rampNumber(fields.opacity);
  return offset !== null && opacity !== null && /^#[0-9a-f]{6}$/i.test(fields.color)
    ? { ...stop, offset, opacity, color: fields.color } : null;
}
export function replaceRampStop(ramp: GradientRamp, next: RampStop): GradientRamp {
  return { stops: ramp.stops.map((stop) => stop.id === next.id ? next : stop).sort((left, right) => left.offset - right.offset) };
}
export function rampPreview(ramp: GradientRamp): string {
  const colors = ramp.stops.map((stop) => {
    const red = Number.parseInt(stop.color.slice(1, 3), 16);
    const green = Number.parseInt(stop.color.slice(3, 5), 16);
    const blue = Number.parseInt(stop.color.slice(5, 7), 16);
    return `rgba(${red}, ${green}, ${blue}, ${stop.opacity}) ${stop.offset * 100}%`; // eslint-disable-line display/rounded-percent -- a CSS gradient stop
  });
  return `linear-gradient(90deg, ${colors.join(', ')}), repeating-conic-gradient(var(--bg-hover) 0% 25%, var(--bg-input) 0% 50%)`;
}
