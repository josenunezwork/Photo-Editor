import { useEffect, useRef } from 'react';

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

const WIDTH = 104;
const HEIGHT = 32;
const DIAMETER = 14;

/** The tip as a stroke: a single dab does not say what a drag with it looks like. */
export function BrushStrokePreview(look: BrushStrokeLook) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { tip, hardness, spacing, angle, followsStroke } = look;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const scale = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    canvas.width = Math.round(WIDTH * scale);
    canvas.height = Math.round(HEIGHT * scale);
    const context = canvas.getContext('2d');
    if (!context) return;
    const image = context.createImageData(canvas.width, canvas.height);
    const coverage = strokePreviewCoverage({ ...(tip ? { tip } : {}), hardness, spacing, angle, followsStroke }, canvas.width, canvas.height, DIAMETER * scale);
    // The same ink as the tip thumbnails, on their dark ground in either appearance.
    coverage.forEach((amount, index) => image.data.set([236, 236, 240, Math.round(amount * 255)], index * 4));
    context.putImageData(image, 0, 0);
  }, [tip, hardness, spacing, angle, followsStroke]);
  return <canvas aria-hidden="true" className="ml-auto shrink-0 rounded bg-canvas" ref={ref} style={{ width: WIDTH, height: HEIGHT }} />;
}
