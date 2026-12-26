import type { GradientColorMode, GradientStop } from '@/model/ToolValueTypes';

/** What a drag would lay down with this choice of colors. */
export function gradientModeStops(mode: GradientColorMode, custom: GradientStrip['stops'], foreground: string, background: string): string {
  return mode === 'custom' ? gradientPreviewStops(custom) : foreground + ', ' + (mode === 'fg-transparent' ? foreground + '00' : background);
}

interface GradientStrip { readonly stops: readonly Omit<GradientStop, 'id'>[] }

export function gradientPreviewStops(stops: GradientStrip['stops']): string {
  return stops
    .map((stop) => `${stop.color}${Math.round(stop.opacity * 255).toString(16).padStart(2, '0')} ${stop.offset * 100}%`) // eslint-disable-line display/rounded-percent -- a CSS gradient stop
    .join(', ');
}

/** A ramp over the checkerboard, so transparent parts read as transparent. */
export function GradientStrip({ className, reverse = false, stops }: { className: string; reverse?: boolean; stops: string }) {
  return (
    <span aria-hidden="true" className={'checkerboard-sm block overflow-hidden border border-border ' + className} data-gradient-strip="">
      <span className="block h-full w-full" style={{ backgroundImage: `linear-gradient(${reverse ? '270deg' : '90deg'}, ${stops})` }} />
    </span>
  );
}
