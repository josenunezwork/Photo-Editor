export interface RulerTick {
  value: number;
  position: number;
  /** `major` carries the number; `middle` is the round value halfway to counting the minors. */
  rank: 'major' | 'middle' | 'minor';
  label?: string;
}

export interface RulerTickOptions {
  documentLength: number;
  viewportLength: number;
  viewportStart: number;
  zoom: number;
  minMajorSpacing?: number;
}

const EPSILON = 1e-6;

export function niceRulerStep(minDocumentUnits: number): number {
  if (!Number.isFinite(minDocumentUnits) || minDocumentUnits <= 0) {
    return 1;
  }

  const magnitude = 10 ** Math.floor(Math.log10(minDocumentUnits));
  const normalized = minDocumentUnits / magnitude;

  if (normalized <= 1) return magnitude;
  if (normalized <= 2) return magnitude * 2;
  if (normalized <= 5) return magnitude * 5;
  return magnitude * 10;
}

/**
 * How many minor ticks fill a major step, and how many of them make a middle one, always at round values:
 * 100 is cut by 10s with a middle at 50, 200 by 20s at 100, 500 by 50s at 100. Never a tick inside a single photo pixel.
 */
function rulerSubdivisions(majorStep: number): { minors: number; middle: number } {
  if (majorStep < 10) return { minors: Math.max(1, Math.round(majorStep)), middle: Infinity };
  return { minors: 10, middle: majorStep.toExponential().startsWith('5') ? 2 : 5 };
}

export function formatRulerValue(value: number): string {
  if (Math.abs(value) >= 100 || Math.abs(value - Math.round(value)) < EPSILON) {
    return Math.round(value).toString();
  }

  return Number(value.toFixed(2)).toString();
}

export function buildRulerTicks({
  documentLength,
  minMajorSpacing = 72,
  viewportLength,
  viewportStart,
  zoom,
}: RulerTickOptions): RulerTick[] {
  if (
    !Number.isFinite(documentLength) ||
    !Number.isFinite(viewportLength) ||
    !Number.isFinite(viewportStart) ||
    !Number.isFinite(zoom) ||
    documentLength <= 0 ||
    viewportLength <= 0 ||
    zoom <= 0
  ) {
    return [];
  }

  // The smallest thing on the ruler is a photo pixel, so no label falls between two.
  const majorStep = Math.max(1, niceRulerStep(minMajorSpacing / zoom));
  const { middle, minors } = rulerSubdivisions(majorStep);
  const minorStep = majorStep / minors;
  const firstVisibleDocumentValue = Math.max(0, -viewportStart / zoom);
  const lastVisibleDocumentValue = Math.min(documentLength, (viewportLength - viewportStart) / zoom);

  if (lastVisibleDocumentValue < 0 || firstVisibleDocumentValue > documentLength) {
    return [];
  }

  const ticks: RulerTick[] = [];
  const firstTick = Math.ceil((firstVisibleDocumentValue - EPSILON) / minorStep) * minorStep;
  const lastTick = Math.floor((lastVisibleDocumentValue + EPSILON) / minorStep) * minorStep;

  for (let value = firstTick; value <= lastTick + EPSILON; value += minorStep) {
    const snappedValue = Math.abs(value) < EPSILON ? 0 : Number(value.toFixed(6));
    const step = Math.round(snappedValue / minorStep);
    const rank = step % minors === 0 ? 'major' : step % middle === 0 ? 'middle' : 'minor';

    ticks.push({
      value: snappedValue,
      position: viewportStart + snappedValue * zoom,
      rank,
      label: rank === 'major' ? formatRulerValue(snappedValue) : undefined,
    });
  }

  return ticks;
}
