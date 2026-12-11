import { median } from '@/lib/marketplace/color';

export interface CatalogueMeasurement {
  readonly width: number;
  readonly height: number;
  readonly background: number | null;
  readonly brightness: number | null;
  readonly framing: { readonly fill: number; readonly x: number; readonly y: number } | null;
  readonly clipped: number | null;
  readonly busy: boolean;
  /** Several pieces on a plain backdrop, but the extras are small marks in a frame corner. */
  readonly cornerLogo?: boolean;
  readonly subjectReason: string | null;
  /** Roll of a rectilinear product in degrees (positive: turned clockwise); null when it cannot be measured. */
  readonly tiltDegrees?: number | null;
}

export type CatalogueFindingKind = 'background' | 'small-product' | 'edge-to-edge' | 'off-centre' | 'dark'
  | 'light' | 'shape' | 'small-photo' | 'busy' | 'corner-logo' | 'tilted';

/** A product turned further than this off level reads as tilted; below it, edge measurement noise and lens lean. */
export const TILTED_DEGREES = 0.7;

export type CatalogueFinding = { readonly kind: CatalogueFindingKind; readonly ids: readonly string[] };
type MeasuredPhoto = { readonly id: string; readonly measurement: CatalogueMeasurement | null };

function peerBand(values: number[], tolerance: number) {
  if (values.length < 3) return null;
  const middle = median(values);
  const spread = median(values.map(value => Math.abs(value - middle)));
  const radius = Math.max(tolerance, 3 * spread);
  return { low: middle - radius, high: middle + radius };
}

export function catalogueFindings(photos: readonly MeasuredPhoto[]) {
  const measured = photos.flatMap(({ id, measurement }) => measurement ? [{ id, ...measurement }] : []);
  const brightness = peerBand(measured.flatMap(photo => photo.brightness ?? []), 0.085);
  const shape = peerBand(measured.map(photo => Math.log(photo.width / photo.height)), Math.log(1.08));
  const framing = measured.flatMap(photo => photo.framing ? [photo.framing] : []);
  const fill = peerBand(framing.map(frame => frame.fill), 0.1);
  const x = peerBand(framing.map(frame => frame.x), 0.045);
  const y = peerBand(framing.map(frame => frame.y), 0.045);
  const groups = new Map<CatalogueFindingKind, { id: string; distance: number }[]>();
  const different = new Set<string>();
  for (const photo of measured) {
    const add = (kind: CatalogueFindingKind, distance: number) => {
      if (distance <= 0) return;
      const group = groups.get(kind) ?? [];
      group.push({ id: photo.id, distance });
      groups.set(kind, group);
      different.add(photo.id);
    };
    if (photo.background !== null) add('background', photo.background - 5);
    if (photo.clipped !== null) add('edge-to-edge', photo.clipped);
    if (photo.framing) {
      const frame = photo.framing;
      if (fill) add('small-product', fill.low - frame.fill);
      if (x && y) add('off-centre', Math.max(x.low - frame.x, frame.x - x.high, y.low - frame.y, frame.y - y.high));
    }
    if (brightness && photo.brightness !== null) {
      add('dark', brightness.low - photo.brightness);
      add('light', photo.brightness - brightness.high);
    }
    if (shape) {
      const ratio = Math.log(photo.width / photo.height);
      add('shape', Math.max(shape.low - ratio, ratio - shape.high));
    }
    add('small-photo', 1000 - Math.min(photo.width, photo.height));
    if (photo.cornerLogo) add('corner-logo', 1);
    if (photo.tiltDegrees != null) add('tilted', Math.abs(photo.tiltDegrees) - TILTED_DEGREES);
    if (photo.busy) add('busy', photo.subjectReason === 'more-than-one-product' ? 2 : 1);
  }
  const findings: CatalogueFinding[] = [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 6)
    .map(([kind, hits]) => ({ kind, ids: hits.sort((a, b) => b.distance - a.distance).map(hit => hit.id) }));
  return { findings, checked: measured.length, different: different.size };
}
