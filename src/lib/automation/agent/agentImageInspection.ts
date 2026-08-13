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

function nullRecord<T extends object>(properties: T): T {
  return Object.freeze(Object.assign(Object.create(null), properties)) as T;
}

function nullArray<T>(items: readonly T[]): readonly T[] {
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

function validPixels(input: unknown): AgentImageInspectionPixels | null {
  const width = ownValue(input, 'width');
  const height = ownValue(input, 'height');
  const data = ownValue(input, 'data');
  if (typeof width !== 'number' || !Number.isSafeInteger(width) || width < 1 || typeof height !== 'number' || !Number.isSafeInteger(height) || height < 1 || !(data instanceof Uint8Array)) return null;
  const safeWidth = width;
  const safeHeight = height;
  const required = safeWidth * safeHeight * 4;
  if (!Number.isSafeInteger(required) || required > data.byteLength) return null;
  return { width: safeWidth, height: safeHeight, data };
}

function bp(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.max(0, Math.min(10_000, Math.round((numerator * 10_000) / denominator)));
}

/**
 * RGBA readbacks are sRGB-encoded. Percentile luminance must therefore use
 * relative linear-light Rec. 709 luminance, rather than applying the Rec. 709
 * coefficients directly to encoded bytes. Keep this small LUT module-local so
 * the hot inspection loop does no transfer-function work or allocations.
 */
const SRGB8_TO_LINEAR_BP: Readonly<Uint16Array> = (() => {
  const values = new Uint16Array(256);
  for (let encoded = 0; encoded < values.length; encoded += 1) {
    const srgb = encoded / 255;
    const linear = srgb <= 0.04045
      ? srgb / 12.92
      : ((srgb + 0.055) / 1.055) ** 2.4;
    values[encoded] = Math.round(linear * 10_000);
  }
  return values;
})();

function luminanceBp(r: number, g: number, b: number): number {
  const red = SRGB8_TO_LINEAR_BP[r] ?? 0;
  const green = SRGB8_TO_LINEAR_BP[g] ?? 0;
  const blue = SRGB8_TO_LINEAR_BP[b] ?? 0;
  return Math.round((red * 2126 + green * 7152 + blue * 722) / 10_000);
}

/**
 * Clipping is an encoded-signal threshold, matching the established 2/255
 * and 253/255 display-code contract. It intentionally remains independent
 * from the linear-light percentile luminance above: otherwise ordinary dark
 * grays such as #101010 would be incorrectly reported as shadow-clipped.
 */
function encodedLuminanceBp(r: number, g: number, b: number): number {
  return Math.round((r * 2126 + g * 7152 + b * 722) / 255);
}

function canonical(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  const object = value as SafeRecord;
  return '{' + Object.keys(object).sort().map((key) => JSON.stringify(key) + ':' + canonical(object[key])).join(',') + '}';
}

async function digest(value: SafeRecord): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto SHA-256 is unavailable.');
  const bytes = new TextEncoder().encode(canonical(value));
  const result = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Fail-closed validation of host-supplied coverage; both values must be bp integers. */
function parseSelectionCoverageInput(input: unknown): AgentSelectionCoverageInputV1 | null {
  const coverageOfBoundsBp = ownValue(input, 'coverageOfBoundsBp');
  const coverageOfDocumentBp = ownValue(input, 'coverageOfDocumentBp');
  if (typeof coverageOfBoundsBp !== 'number' || !Number.isSafeInteger(coverageOfBoundsBp) || coverageOfBoundsBp < 0 || coverageOfBoundsBp > 10_000) return null;
  if (typeof coverageOfDocumentBp !== 'number' || !Number.isSafeInteger(coverageOfDocumentBp) || coverageOfDocumentBp < 0 || coverageOfDocumentBp > 10_000) return null;
  return nullRecord({ coverageOfBoundsBp, coverageOfDocumentBp });
}

/**
 * Inspects a single existing RGBA8 readback with fixed deterministic strides.
 * Callers own GPU readback and document fences; this function has no DOM, GL,
 * I/O, image decoding, or identity access. The optional `coverage` input is
 * the host-computed selection coverage (ADR 0031): the `selection-coverage`
 * metric fails closed without it.
 */
async function inspectParsedAgentImageV1(request: AgentImageInspectionRequest, pixelsInput: unknown, coverage?: AgentSelectionCoverageInputV1 | null): Promise<AgentImageInspectionV1 | null> {
  const pixels = validPixels(pixelsInput);
  if (!pixels) return null;

  const pixelCount = pixels.width * pixels.height;
  const step = Math.max(1, Math.ceil(pixelCount / AGENT_IMAGE_INSPECTION_MAX_SAMPLES));
  // Alpha is the inspection coverage weight. In selection scope CanvasView
  // multiplies the feather mask into alpha; in every scope transparent pixels
  // are excluded from colour, percentile, clipping, noise, and edge metrics.
  // Float weights preserve feather coverage rather than treating 1% coverage
  // as an opaque pixel.
  const histogram = new Float64Array(10_001);
  // ADR 0031 perception accumulators: 16-bin linear-luminance histogram,
  // display-referred zone statistics (thirds of the encoded-luminance domain,
  // sharing the established 2/255 and 253/255 clip thresholds), and a chroma
  // histogram for saturation percentiles.
  const chromaHistogram = new Float64Array(256);
  const zoneWeight = new Float64Array(3);
  const zoneLumaTotal = new Float64Array(3);
  const zoneClippedLo = new Float64Array(3);
  const zoneClippedHi = new Float64Array(3);
  let count = 0; let sampledPositions = 0; let alpha = 0; let nonTransparent = 0; let weight = 0; let red = 0; let green = 0; let blue = 0;
  let shadows = 0; let highlights = 0; let noiseTotal = 0; let noiseWeight = 0; let edgeTotal = 0; let edgeWeight = 0;
  let chromaTotal = 0; let gamutClipped = 0;
  const data = pixels.data;

  for (let index = 0; index < pixelCount; index += step) {
    const offset = index * 4;
    const r = data[offset] ?? 0; const g = data[offset + 1] ?? 0; const b = data[offset + 2] ?? 0; const a = data[offset + 3] ?? 0;
    sampledPositions += 1;
    alpha += a;
    if (a <= 0) continue;
    const sampleWeight = a / 255;
    const luma = luminanceBp(r, g, b);
    const encodedLuma = encodedLuminanceBp(r, g, b);
    histogram[luma] += sampleWeight;
    count += 1; nonTransparent += 1; weight += sampleWeight; red += r * sampleWeight; green += g * sampleWeight; blue += b * sampleWeight;
    if (encodedLuma <= 78) shadows += sampleWeight;
    if (encodedLuma >= 9922) highlights += sampleWeight;
    const zone = encodedLuma < 3334 ? 0 : encodedLuma <= 6666 ? 1 : 2;
    zoneWeight[zone] += sampleWeight;
    zoneLumaTotal[zone] += encodedLuma * sampleWeight;
    if (encodedLuma <= 78) zoneClippedLo[zone] += sampleWeight;
    if (encodedLuma >= 9922) zoneClippedHi[zone] += sampleWeight;
    const channelMax = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const channelMin = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const chroma = channelMax - channelMin;
    chromaHistogram[chroma] += sampleWeight;
    chromaTotal += chroma * sampleWeight;
    if (chroma > 0 && (channelMax === 255 || channelMin === 0)) gamutClipped += sampleWeight;

    const x = index % pixels.width;
    const y = Math.floor(index / pixels.width);
    // The sample stride bounds the number of centres inspected, not the
    // source distance used for local metrics. Comparing at `step` pixels
    // aliases periodic/checkerboard content when this reusable primitive is
    // given a larger direct input than the GPU readback cap.
    if (x + 1 < pixels.width) {
      const right = (index + 1) * 4;
      const rightAlpha = data[right + 3] ?? 0;
      if (rightAlpha > 0) {
        const pairWeight = Math.min(a, rightAlpha) / 255;
        const delta = Math.abs(r - (data[right] ?? 0)) + Math.abs(g - (data[right + 1] ?? 0)) + Math.abs(b - (data[right + 2] ?? 0));
        edgeTotal += delta * pairWeight; edgeWeight += pairWeight;
      }
    }
    if (y + 1 < pixels.height) {
      const below = (index + pixels.width) * 4;
      const belowAlpha = data[below + 3] ?? 0;
      if (belowAlpha > 0) {
        const pairWeight = Math.min(a, belowAlpha) / 255;
        const delta = Math.abs(r - (data[below] ?? 0)) + Math.abs(g - (data[below + 1] ?? 0)) + Math.abs(b - (data[below + 2] ?? 0));
        edgeTotal += delta * pairWeight; edgeWeight += pairWeight;
      }
    }
    if (x >= 1 && x + 1 < pixels.width && y >= 1 && y + 1 < pixels.height) {
      const left = (index - 1) * 4;
      const right = (index + 1) * 4;
      const up = (index - pixels.width) * 4;
      const down = (index + pixels.width) * 4;
      let neighborTotal = 0; let neighborWeight = 0;
      const leftAlpha = data[left + 3] ?? 0;
      if (leftAlpha > 0) {
        const pairWeight = Math.min(a, leftAlpha) / 255;
        neighborTotal += ((data[left] ?? 0) + (data[left + 1] ?? 0) + (data[left + 2] ?? 0)) * pairWeight;
        neighborWeight += pairWeight;
      }
      const rightAlpha = data[right + 3] ?? 0;
      if (rightAlpha > 0) {
        const pairWeight = Math.min(a, rightAlpha) / 255;
        neighborTotal += ((data[right] ?? 0) + (data[right + 1] ?? 0) + (data[right + 2] ?? 0)) * pairWeight;
        neighborWeight += pairWeight;
      }
      const upAlpha = data[up + 3] ?? 0;
      if (upAlpha > 0) {
        const pairWeight = Math.min(a, upAlpha) / 255;
        neighborTotal += ((data[up] ?? 0) + (data[up + 1] ?? 0) + (data[up + 2] ?? 0)) * pairWeight;
        neighborWeight += pairWeight;
      }
      const downAlpha = data[down + 3] ?? 0;
      if (downAlpha > 0) {
        const pairWeight = Math.min(a, downAlpha) / 255;
        neighborTotal += ((data[down] ?? 0) + (data[down + 1] ?? 0) + (data[down + 2] ?? 0)) * pairWeight;
        neighborWeight += pairWeight;
      }
      if (neighborWeight > 0) {
        const center = r + g + b;
        noiseTotal += Math.abs(center - neighborTotal / neighborWeight) * (a / 255);
        noiseWeight += a / 255;
      }
    }
  }
  if (count === 0 || weight <= 0 || sampledPositions === 0) return null;

  const percentile = (targetBp: number): number => {
    const target = Math.max(Number.MIN_VALUE, (weight * targetBp) / 10_000);
    let cumulative = 0;
    for (let level = 0; level < histogram.length; level += 1) { cumulative += histogram[level] ?? 0; if (cumulative >= target) return level; }
    return 10_000;
  };
  // Gray-world ratio in basis points of 2.0 (5,000 bp = balanced 1.0). A zero
  // denominator clamps to the domain edge rather than guessing.
  const ratioBpOfTwo = (numerator: number, denominator: number): number => {
    if (denominator <= 0) return numerator <= 0 ? 5_000 : 10_000;
    return Math.max(0, Math.min(10_000, Math.round((numerator / denominator) * 5_000)));
  };
  const chromaPercentile = (targetBp: number): number => {
    const target = Math.max(Number.MIN_VALUE, (weight * targetBp) / 10_000);
    let cumulative = 0;
    for (let level = 0; level < chromaHistogram.length; level += 1) { cumulative += chromaHistogram[level] ?? 0; if (cumulative >= target) return bp(level, 255); }
    return 10_000;
  };
  const zoneStat = (zone: number): { mean: number; clippedLo: number; clippedHi: number } => {
    const zoneTotal = zoneWeight[zone] ?? 0;
    // An empty zone honestly reports zero coverage-weighted statistics.
    return zoneTotal <= 0
      ? { mean: 0, clippedLo: 0, clippedHi: 0 }
      : { mean: bp(zoneLumaTotal[zone] ?? 0, zoneTotal * 10_000), clippedLo: bp(zoneClippedLo[zone] ?? 0, zoneTotal), clippedHi: bp(zoneClippedHi[zone] ?? 0, zoneTotal) };
  };
  const metricOutput: SafeRecord = Object.create(null);
  for (let metricIndex = 0; metricIndex < request.metrics.length; metricIndex += 1) {
    const metric = request.metrics[metricIndex];
    if (!metric) return null;
    if (metric === 'luminance-percentiles') metricOutput[metric] = nullRecord({ p01: percentile(100), p50: percentile(5000), p99: percentile(9900) });
    if (metric === 'channel-means') metricOutput[metric] = nullRecord({ blue: bp(blue, weight * 255), green: bp(green, weight * 255), red: bp(red, weight * 255) });
    if (metric === 'clipping') metricOutput[metric] = nullRecord({ highlights: bp(highlights, weight), shadows: bp(shadows, weight) });
    if (metric === 'contrast') metricOutput[metric] = nullRecord({ p01ToP99: percentile(9900) - percentile(100) });
    if (metric === 'noise') metricOutput[metric] = nullRecord({ localResidual: bp(noiseTotal, noiseWeight * 765) });
    if (metric === 'edge-sharpness') metricOutput[metric] = nullRecord({ adjacentRgbDelta: bp(edgeTotal, edgeWeight * 765) });
    if (metric === 'alpha-coverage') metricOutput[metric] = nullRecord({ meanOpacity: bp(alpha, sampledPositions * 255), nonTransparent: bp(nonTransparent, sampledPositions) });
    if (metric === 'luminance-histogram') {
      // 16 equal bins over the 0..10,000 linear-luminance domain, each the
      // basis-point share of total coverage weight. Flat `bin00`..`bin15`
      // keys keep every metric value a record of bounded scalars.
      const bins: SafeRecord = Object.create(null);
      for (let bin = 0; bin < 16; bin += 1) {
        let binWeight = 0;
        const from = bin * 625;
        const to = bin === 15 ? 10_001 : (bin + 1) * 625;
        for (let level = from; level < to; level += 1) binWeight += histogram[level] ?? 0;
        bins[`bin${String(bin).padStart(2, '0')}`] = bp(binWeight, weight);
      }
      metricOutput[metric] = nullRecord(bins);
    }
    if (metric === 'zone-stats') {
      const shadowsZone = zoneStat(0); const midtonesZone = zoneStat(1); const highlightsZone = zoneStat(2);
      metricOutput[metric] = nullRecord({
        highlightsClippedHi: highlightsZone.clippedHi, highlightsClippedLo: highlightsZone.clippedLo, highlightsMean: highlightsZone.mean,
        midtonesClippedHi: midtonesZone.clippedHi, midtonesClippedLo: midtonesZone.clippedLo, midtonesMean: midtonesZone.mean,
        shadowsClippedHi: shadowsZone.clippedHi, shadowsClippedLo: shadowsZone.clippedLo, shadowsMean: shadowsZone.mean,
      });
    }
    if (metric === 'white-balance') metricOutput[metric] = nullRecord({ blueGreen: ratioBpOfTwo(blue, green), redGreen: ratioBpOfTwo(red, green) });
    if (metric === 'saturation') metricOutput[metric] = nullRecord({ gamutClipped: bp(gamutClipped, weight), meanChroma: bp(chromaTotal, weight * 255), p95Chroma: chromaPercentile(9500) });
    if (metric === 'selection-coverage') {
      const parsedCoverage = parseSelectionCoverageInput(coverage);
      if (!parsedCoverage) return null;
      metricOutput[metric] = nullRecord({ coverageOfBounds: parsedCoverage.coverageOfBoundsBp, coverageOfDocument: parsedCoverage.coverageOfDocumentBp });
    }
  }
  // Avoid leaking source dimensions or local identity. They only determine the bounded sample stride.
  const safe = nullRecord({ metrics: nullRecord(metricOutput), sampleCount: count, scope: request.scope, version: AGENT_IMAGE_INSPECTION_V1 });
  return nullRecord({ ...safe, digest: await digest(safe) }) as AgentImageInspectionV1;
}

export async function inspectAgentImageV1(input: unknown, pixelsInput: unknown, coverage?: AgentSelectionCoverageInputV1 | null): Promise<AgentImageInspectionV1 | null> {
  const request = parseAgentImageInspectionRequestV1(input);
  return request ? inspectParsedAgentImageV1(request, pixelsInput, coverage) : null;
}

/**
 * Fence a local inspection around exactly one caller-owned readback. The
 * double post-read check catches both immediate tab swaps and ABA/revision
 * replacement while SHA-256 is awaiting WebCrypto.
 */
export async function captureAgentImageInspectionV1(
  request: unknown,
  { isCurrent, readPixels, readSelectionCoverage }: AgentImageInspectionCapture,
): Promise<AgentImageInspectionV1 | null> {
  const parsedRequest = parseAgentImageInspectionRequestV1(request);
  if (!parsedRequest || typeof isCurrent !== 'function' || typeof readPixels !== 'function' || !isCurrent()) return null;
  let pixels: AgentImageInspectionPixels;
  let coverage: AgentSelectionCoverageInputV1 | null = null;
  try {
    pixels = readPixels();
    if (typeof readSelectionCoverage === 'function') coverage = readSelectionCoverage();
  } catch { return null; }
  if (!isCurrent()) return null;
  const result = await inspectParsedAgentImageV1(parsedRequest, pixels, coverage);
  return isCurrent() ? result : null;
}

/** Separate capture seam for the V2 rect tool; never calls the V1 parser. */
export async function captureAgentRectInspectionV2(
  request: unknown,
  { isCurrent, readPixels, readSelectionCoverage }: AgentImageInspectionCapture,
): Promise<AgentImageInspectionV1 | null> {
  const parsedRequest = parseAgentRectInspectionRequestV2(request);
  if (!parsedRequest || typeof isCurrent !== 'function' || typeof readPixels !== 'function' || !isCurrent()) return null;
  let pixels: AgentImageInspectionPixels;
  let coverage: AgentSelectionCoverageInputV1 | null = null;
  try {
    pixels = readPixels();
    if (typeof readSelectionCoverage === 'function') coverage = readSelectionCoverage();
  } catch { return null; }
  if (!isCurrent()) return null;
  const result = await inspectParsedAgentImageV1(parsedRequest, pixels, coverage);
  return isCurrent() ? result : null;
}
