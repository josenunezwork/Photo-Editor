import { useEffect, useRef } from 'react';

import { clsx } from 'clsx';

import { hexToRgba } from '@/lib/color/color';
import { colorContrastRatio } from '@/lib/color/colorContrast';
import { rotateUV, sampleTip, type BrushTip } from '@/tools/paint/brushTip';
import { brushFalloff } from '@/ui/canvas/overlay/brushRingShapes';

export interface BrushStrokeLook {
  /** Absent for the round tip, which takes its edge from Hardness. */
  readonly tip?: BrushTip;
  readonly hardness: number;
  readonly spacing: number;
  /** Degrees, as in the options bar. */
  readonly angle: number;
  readonly followsStroke: boolean;
}

/** One shallow wave, `diameter` px thick, as 0..1 coverage: what a drag at Flow 100% lays down. */
export function strokePreviewCoverage(look: BrushStrokeLook, width: number, height: number, diameter: number): Float32Array {
  const coverage = new Float32Array(width * height);
  const radius = diameter / 2;
  const reach = Math.ceil(look.tip ? radius * Math.SQRT2 : radius);
  const start = radius + 1;
  const span = width - 2 * start;
  const swing = Math.max(0, height / 2 - radius - 1);
  const at = (t: number) => ({ x: start + span * t, y: height / 2 - swing * Math.sin(t * Math.PI * 2) });
  const edge = look.tip ? Math.max(look.tip.width, look.tip.height) : 1;
  const pitch = Math.max(0.5, diameter * Math.max(1, look.spacing) / 100);
  let previous = at(0);
  let carried = pitch;
  const steps = Math.max(1, Math.ceil(span * 2));
  for (let step = 0; step <= steps; step += 1) {
    const centre = at(step / steps);
    const next = at(Math.min(1, (step + 1) / steps));
    carried += Math.hypot(centre.x - previous.x, centre.y - previous.y);
    previous = centre;
    if (carried < pitch) continue;
    carried -= pitch;
    const turn = look.angle * Math.PI / 180 + (look.followsStroke ? Math.atan2(next.y - centre.y, next.x - centre.x) : 0);
    for (let y = Math.max(0, Math.floor(centre.y - reach)); y <= Math.min(height - 1, Math.ceil(centre.y + reach)); y += 1) {
      for (let x = Math.max(0, Math.floor(centre.x - reach)); x <= Math.min(width - 1, Math.ceil(centre.x + reach)); x += 1) {
        const dx = (x + 0.5 - centre.x) / diameter;
        const dy = (y + 0.5 - centre.y) / diameter;
        let amount: number;
        if (look.tip) {
          const [u, v] = rotateUV(0.5 + dx, 0.5 + dy, -turn);
          amount = sampleTip(look.tip, 0.5 + (u - 0.5) * edge / look.tip.width, 0.5 + (v - 0.5) * edge / look.tip.height);
        } else {
          amount = brushFalloff(Math.hypot(dx, dy) * 2, look.hardness);
        }
        const index = y * width + x;
        if (amount > coverage[index]!) coverage[index] = amount;
      }
    }
  }
  return coverage;
}

/** One dab of the tip in the middle of a square tile, as 0..1 coverage. */
function dabCoverage({ tip, hardness, angle }: BrushStrokeLook, edge: number, diameter: number): Float32Array {
  const coverage = new Float32Array(edge * edge);
  const longest = tip ? Math.max(tip.width, tip.height) : 1;
  for (let index = 0; index < coverage.length; index += 1) {
    const dx = (index % edge + 0.5 - edge / 2) / diameter;
    const dy = (Math.floor(index / edge) + 0.5 - edge / 2) / diameter;
    if (tip) {
      const [u, v] = rotateUV(0.5 + dx, 0.5 + dy, -angle * Math.PI / 180);
      coverage[index] = sampleTip(tip, 0.5 + (u - 0.5) * longest / tip.width, 0.5 + (v - 0.5) * longest / tip.height);
    } else {
      coverage[index] = brushFalloff(Math.hypot(dx, dy) * 2, hardness);
    }
  }
  return coverage;
}

/** What a tool that lays no paint draws its previews in. */
const NEUTRAL_INK = '#ececf0';
const DARK_GROUND = '#121212';

function drawCoverage(canvas: HTMLCanvasElement | null, width: number, height: number, ink: string, cover: (scale: number, width: number, height: number) => Float32Array): void {
  if (!canvas) return;
  const scale = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = context.createImageData(canvas.width, canvas.height);
  const { r, g, b } = hexToRgba(ink);
  cover(scale, canvas.width, canvas.height).forEach((amount, index) => image.data.set([r * 255, g * 255, b * 255, Math.round(amount * 255)], index * 4));
  context.putImageData(image, 0, 0);
}

/** A dark paint is shown on a light ground, everything else on the dark one. */
function groundClass(ink: string): string {
  return colorContrastRatio(ink, DARK_GROUND) < 3 ? 'bg-[var(--brush-ground-light)]' : 'bg-[var(--brush-ground-dark)]';
}

interface PreviewInk {
  /** The paint, or null for a tool that lays none. */
  readonly color: string | null;
  readonly className?: string;
}

/** The tip as a stroke in the present color, at one readable thickness: a single dab does not say what a drag with it looks like. */
export function BrushStrokePreview({ color, className, width, height, diameter, ...look }: BrushStrokeLook & PreviewInk & {
  readonly width: number;
  readonly height: number;
  readonly diameter: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { tip, hardness, spacing, angle, followsStroke } = look;
  const ink = color ?? NEUTRAL_INK;
  useEffect(() => {
    drawCoverage(ref.current, width, height, ink, (scale, pixelWidth, pixelHeight) => strokePreviewCoverage(
      { ...(tip ? { tip } : {}), hardness, spacing, angle, followsStroke }, pixelWidth, pixelHeight, diameter * scale));
  }, [tip, hardness, spacing, angle, followsStroke, ink, width, height, diameter]);
  return <canvas aria-hidden="true" className={clsx('shrink-0 rounded', groundClass(ink), className)} ref={ref} style={{ width, height }} />;
}

/** One dab as large as it lands on the photo at the present zoom; a brush larger than the tile fills it. */
export function BrushDabPreview({ color, className, edge, diameter, ...look }: BrushStrokeLook & PreviewInk & {
  readonly edge: number;
  readonly diameter: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { tip, hardness, spacing, angle, followsStroke } = look;
  const ink = color ?? NEUTRAL_INK;
  useEffect(() => {
    drawCoverage(ref.current, edge, edge, ink, (scale, pixels) => dabCoverage(
      { ...(tip ? { tip } : {}), hardness, spacing, angle, followsStroke }, pixels, Math.max(1, diameter) * scale));
  }, [tip, hardness, spacing, angle, followsStroke, ink, edge, diameter]);
  return <canvas aria-hidden="true" className={clsx('shrink-0 rounded', groundClass(ink), className)} ref={ref} style={{ width: edge, height: edge }} />;
}
