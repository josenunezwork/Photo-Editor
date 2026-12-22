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
const DEFAULT_MIN_MAJOR_SPACING = 72;
const DEFAULT_SUBDIVISIONS = 4;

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
 * A guide position on the nearest visible ruler tick, in whole pixels. A pointer past the
 * photo keeps its raw position and one inside never rounds past the far edge, so whether
 * releasing deletes the guide is always decided by the pointer, not by the rounding.
 */
export function snapToRulerTick(position: number, documentLength: number, zoom: number): number {
  if (!(zoom > 0) || !(position >= 0 && position <= documentLength)) {
    return position;
  }

  const step = Math.max(1, niceRulerStep(DEFAULT_MIN_MAJOR_SPACING / zoom) / DEFAULT_SUBDIVISIONS);
  return Math.min(documentLength, Math.round(Math.round(position / step) * step));
}

export function formatRulerValue(value: number): string {
  if (Math.abs(value) >= 100 || Math.abs(value - Math.round(value)) < EPSILON) {
    return Math.round(value).toString();
  }

  return Number(value.toFixed(2)).toString();
}

export function buildRulerTicks({
  documentLength,
  minMajorSpacing = DEFAULT_MIN_MAJOR_SPACING,
  subdivisions = DEFAULT_SUBDIVISIONS,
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

  const majorStep = niceRulerStep(minMajorSpacing / zoom);
  const minorStep = majorStep / Math.max(1, Math.round(subdivisions));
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
