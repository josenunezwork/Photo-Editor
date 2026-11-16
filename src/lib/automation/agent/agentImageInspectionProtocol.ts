/**
 * A deliberately small, local-only numerical image inspection primitive.
 *
 * It never returns pixel data, image identity, labels, paths, or coordinates.
 * Every reported measurement is a basis-point integer (0..10,000), making the
 * result bounded, deterministic, and suitable for a later capability-gated
 * tool boundary.
 */
export const AGENT_IMAGE_INSPECTION_V1 = 'agent-image-inspection-v1';
export const AGENT_IMAGE_INSPECTION_MAX_SAMPLES = 65_536;

export type AgentImageInspectionScope = 'document' | 'active-layer' | 'selection' | 'rect';
export interface AgentImageInspectionRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number; }
export type AgentImageInspectionMetric =
  | 'luminance-percentiles'
  | 'channel-means'
  | 'clipping'
  | 'contrast'
  | 'noise'
  | 'edge-sharpness'
  | 'alpha-coverage'
  // ADR 0031/0033 perception metrics. All values remain bounded bp integers.
  | 'luminance-histogram'
  | 'zone-stats'
  | 'white-balance'
  | 'saturation'
  | 'selection-coverage';

/**
 * ADR 0031: harness-computed selection coverage, supplied by the capture host
 * (which owns the live `Selection`) rather than derived from pixels. Both
 * values are basis points: coverage of the selection's bounding rect, and
 * coverage of the whole document.
 */
export interface AgentSelectionCoverageInputV1 {
  readonly coverageOfBoundsBp: number;
  readonly coverageOfDocumentBp: number;
}

export interface AgentImageInspectionPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface AgentImageInspectionRequest {
  readonly scope: AgentImageInspectionScope;
  readonly metrics: readonly AgentImageInspectionMetric[];
  /** A local document-pixel rectangle. Valid only for the separate rect read. */
  readonly rect?: AgentImageInspectionRect;
}

export interface AgentImageInspectionV1 {
  readonly version: typeof AGENT_IMAGE_INSPECTION_V1;
  readonly scope: AgentImageInspectionScope;
  readonly sampleCount: number;
  readonly metrics: Readonly<Record<string, unknown>>;
  /** SHA-256 over this safe, numeric result only; never over pixels or local identity. */
  readonly digest: string;
}

export interface AgentImageInspectionCapture {
  /** Must compare object identity, document ID, and committed revision. */
  readonly isCurrent: () => boolean;
  /** The sole scoped compositor readback. It may throw for an unavailable selection. */
  readonly readPixels: () => AgentImageInspectionPixels;
  /**
   * Optional host-supplied selection coverage for the `selection-coverage`
   * metric (ADR 0031). Absent or invalid coverage fails that metric closed —
   * it is never guessed from pixels.
   */
  readonly readSelectionCoverage?: () => AgentSelectionCoverageInputV1 | null;
}

type SafeRecord = Record<string, unknown>;
const own = Object.prototype.hasOwnProperty;
const METRICS = new Set<AgentImageInspectionMetric>([
  'luminance-percentiles', 'channel-means', 'clipping', 'contrast',
  'noise', 'edge-sharpness', 'alpha-coverage',
  'luminance-histogram', 'zone-stats', 'white-balance', 'saturation', 'selection-coverage',
]);
const SCOPES = new Set<AgentImageInspectionScope>(['document', 'active-layer', 'selection', 'rect']);

export function nullRecord<T extends object>(properties: T): T {
  return Object.freeze(Object.assign(Object.create(null), properties)) as T;
}

export function nullArray<T>(items: readonly T[]): readonly T[] {
  // Do not use inherited array helpers or indexed assignment here. This parser
  // sits on the reviewed-procedure boundary, where a poisoned Array.prototype
  // must neither replace an approved metric nor observe its construction.
  const copy: T[] = [];
  Object.setPrototypeOf(copy, null);
  for (let index = 0; index < items.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(items, String(index));
    if (!descriptor || !own.call(descriptor, 'value')) throw new TypeError('Expected a dense data array.');
    Object.defineProperty(copy, String(index), {
      configurable: true,
      enumerable: true,
      value: descriptor.value,
      writable: true,
    });
  }
  return Object.freeze(copy);
}

/** Reads one own data-property value; undefined for absent keys and accessors. */
export function ownValue(record: unknown, key: string): unknown {
  if (record === null || typeof record !== 'object' || !own.call(record, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && own.call(descriptor, 'value') ? descriptor.value : undefined;
}

/**
 * Strict provider DTO parser. It accepts only a plain/null-prototype object
 * with two enumerable data fields and a dense, detached metric list.
 */
function parseAgentImageInspectionRequest(input: unknown, allowRect: boolean): AgentImageInspectionRequest | null {
  try {
    if (input === null || typeof input !== 'object') return null;
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const inputKeys = Reflect.ownKeys(input);
    if (inputKeys.length < 2 || inputKeys.length > 3) return null;
    for (let index = 0; index < inputKeys.length; index += 1) {
      const key = inputKeys[index];
      if (key !== 'scope' && key !== 'metrics' && key !== 'rect') return null;
    }
    const scopeDescriptor = Object.getOwnPropertyDescriptor(input, 'scope');
    const metricsDescriptor = Object.getOwnPropertyDescriptor(input, 'metrics');
    if (!scopeDescriptor || !metricsDescriptor || !own.call(scopeDescriptor, 'value') || !own.call(metricsDescriptor, 'value') || !scopeDescriptor.enumerable || !metricsDescriptor.enumerable) return null;
    const scope = scopeDescriptor.value;
    const metrics = metricsDescriptor.value;
    // The hardened Agent companion wire format intentionally returns arrays
    // without inherited methods. Accept that descriptor-checked representation
    // alongside a normal Array; the checks below require dense own data and do
    // not invoke an iterator, getter, or inherited property.
    const metricsPrototype = Array.isArray(metrics) ? Object.getPrototypeOf(metrics) : undefined;
    if (typeof scope !== 'string' || !SCOPES.has(scope as AgentImageInspectionScope) || !Array.isArray(metrics)
      || (metricsPrototype !== Array.prototype && metricsPrototype !== null)
      || metrics.length === 0 || metrics.length > METRICS.size) return null;
    const metricKeys = Reflect.ownKeys(metrics);
    if (metricKeys.length !== metrics.length + 1) return null;
    let hasLength = false;
    for (let index = 0; index < metricKeys.length; index += 1) {
      if (metricKeys[index] === 'length') {
        hasLength = true;
        break;
      }
    }
    if (!hasLength) return null;
    const seen = new Set<string>();
    // Detach before the first indexed write so Array.prototype["0"] setters
    // cannot substitute a metric that was included in the reviewed digest.
    const parsedMetrics: AgentImageInspectionMetric[] = [];
    Object.setPrototypeOf(parsedMetrics, null);
    for (let index = 0; index < metrics.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(metrics, String(index));
      if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
      const metric = descriptor.value;
      if (typeof metric !== 'string' || !METRICS.has(metric as AgentImageInspectionMetric) || seen.has(metric)) return null;
      seen.add(metric);
      Object.defineProperty(parsedMetrics, String(index), {
        configurable: true,
        enumerable: true,
        value: metric as AgentImageInspectionMetric,
        writable: true,
      });
    }
    const rectDescriptor = Object.getOwnPropertyDescriptor(input, 'rect');
    const rectValue = rectDescriptor && own.call(rectDescriptor, 'value') ? rectDescriptor.value : undefined;
    if (scope === 'rect') {
      if (!allowRect) return null;
      const rect = rectValue !== null && typeof rectValue === 'object' ? rectValue as Record<string, unknown> : null;
      if (!rect || !rectDescriptor?.enumerable || Reflect.ownKeys(rect).length !== 4
        || !['x', 'y', 'width', 'height'].every((key) => own.call(rect, key))
        || !['x', 'y', 'width', 'height'].every((key) => {
          const descriptor = Object.getOwnPropertyDescriptor(rect, key);
          return !!descriptor && own.call(descriptor, 'value') && descriptor.enumerable && Number.isSafeInteger(descriptor.value);
        })) return null;
      const x = rect.x; const y = rect.y; const width = rect.width; const height = rect.height;
      if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number' || x < 0 || y < 0 || width < 1 || height < 1) return null;
      return nullRecord({ scope: 'rect' as const, metrics: nullArray(parsedMetrics), rect: nullRecord({ x, y, width, height }) });
    }
    if (rectDescriptor) return null;
    return nullRecord({ scope: scope as AgentImageInspectionScope, metrics: nullArray(parsedMetrics) });
  } catch {
    // Provider DTOs are untrusted: Proxy reflection traps must reject, not
    // escape the local capability boundary or reach GPU readback.
    return null;
  }
}

/** V1 deliberately excludes spatial rectangles. */
export function parseAgentImageInspectionRequestV1(input: unknown): AgentImageInspectionRequest | null {
  return parseAgentImageInspectionRequest(input, false);
}

/** Separate V2 rect capability; it cannot be interpreted as the V1 image read. */
export function parseAgentRectInspectionRequestV2(input: unknown): AgentImageInspectionRequest | null {
  const parsed = parseAgentImageInspectionRequest(input, true);
  return parsed?.scope === 'rect' && parsed.rect ? parsed : null;
}

