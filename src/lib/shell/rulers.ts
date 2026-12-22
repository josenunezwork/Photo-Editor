export interface RulerTick {
  value: number;
  position: number;
  major: boolean;
  label?: string;
}

export interface RulerTickOptions {
  documentLength: number;
  viewportLength: number;
  viewportStart: number;
  zoom: number;
  minMajorSpacing?: number;
  subdivisions?: number;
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
 * How many parts to cut a major step into: round values between the labels (10 into 2s, 20 into 5s, 50 into 10s),
 * and never a tick inside a single photo pixel.
 */
function rulerSubdivisions(majorStep: number): number {
  if (majorStep < 10) return Math.max(1, Math.round(majorStep));
  return Number(majorStep.toExponential()[0]) === 2 ? 4 : 5;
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
  subdivisions,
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
  const minorStep = majorStep / Math.max(1, Math.round(subdivisions ?? rulerSubdivisions(majorStep)));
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
    const major = Math.abs(snappedValue / majorStep - Math.round(snappedValue / majorStep)) < EPSILON;

    ticks.push({
      value: snappedValue,
      position: viewportStart + snappedValue * zoom,
      major,
      label: major ? formatRulerValue(snappedValue) : undefined,
    });
  }

  return ticks;
}
