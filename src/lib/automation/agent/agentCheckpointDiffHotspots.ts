/**
 * CR6 Cut B — where one witnessed edit actually landed
 * (`.codex/cr6-marks-on-the-photo.md` §3.10).
 *
 * The checkpoint diff already reads one bounded before/after pair of composite
 * samples to build its heatmap. This module runs over exactly those same two
 * buffers, before the PNG encoding releases them, and reduces them to at most
 * three connected regions of change. It performs NO compositor render and NO
 * second GPU readback: if there is no diff pass there are no hotspots.
 *
 * Everything here is bounded typed-array math over already-bounded samples
 * (the diff rasters cap their long edge at 768). It allocates its scratch
 * arrays once and never allocates per pixel.
 *
 * A hotspot is EVIDENCE, not a verdict and not a proposal: it carries
 * `executionAuthority: 'none'`, it names the largest movement it actually
 * measured, and it never calls a changed area a defect. Nothing in this file
 * can reach a document, a command, a selection, or a provider.
 */
import type { AgentImageInspectionPixels } from './agentImageInspection';

export const AGENT_CHECKPOINT_DIFF_HOTSPOT_V1 = 'agent-checkpoint-diff-hotspot-v1';

/** At most three, exactly like the pre-edit findings: a photograph, not a report. */
export const AGENT_CHECKPOINT_DIFF_HOTSPOT_MAX = 3;

/**
 * A pixel joins a component when its magnitude reaches this share of the
 * largest movement anywhere in the frame, with an absolute floor so a frame
 * whose whole change is one or two codes cannot fragment into noise.
 */
export const AGENT_CHECKPOINT_DIFF_HOTSPOT_THRESHOLD_NUMERATOR = 20;
export const AGENT_CHECKPOINT_DIFF_HOTSPOT_THRESHOLD_DENOMINATOR = 100;
export const AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_THRESHOLD = 8;

/** A component below this many sampled pixels is dropped as resampling noise. */
export const AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_AREA_FLOOR = 4;
export const AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_AREA_DIVISOR = 10_000;

/** Basis points of the neutral gray-world ratio, matching the inspection grammar. */
const NEUTRAL_RATIO_BP = 5_000;
const BP_MAX = 10_000;
const CHANNEL_MAX = 255;

export interface AgentCheckpointDiffHotspotRectV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AgentCheckpointDiffHotspotV1 {
  readonly version: typeof AGENT_CHECKPOINT_DIFF_HOTSPOT_V1;
  readonly rank: 1 | 2 | 3;
  /** Bounds in the bounded SAMPLE grid the diff actually measured. */
  readonly sampleBounds: AgentCheckpointDiffHotspotRectV1;
  /** The same bounds projected onto the document, floor in and ceil out. */
  readonly documentBounds: AgentCheckpointDiffHotspotRectV1;
  /** The magnitude-weighted centroid, in document coordinates. */
  readonly anchor: Readonly<{ x: number; y: number }>;
  readonly areaPixels: number;
  /** `areaPixels / totalPixelCount` in basis points. */
  readonly coverageBp: number;
  readonly meanMagnitudeBp: number;
  readonly peakMagnitudeBp: number;
  /** Signed mean encoded-luminance movement, in basis points of full scale. */
  readonly luminanceDeltaBp: number;
  /** Signed gray-world ratio movement, or null where the ratio is undefined. */
  readonly redGreenDeltaBp: number | null;
  readonly blueGreenDeltaBp: number | null;
  readonly executionAuthority: 'none';
}

export interface AgentCheckpointDiffHotspotGeometryV1 {
  readonly documentWidth: number;
  readonly documentHeight: number;
}

/** Rec. 601 luma over the encoded sRGB8 bytes the readback already produced. */
function encodedLuminance(red: number, green: number, blue: number): number {
  return red * 0.299 + green * 0.587 + blue * 0.114;
}

function validGeometry(geometry: AgentCheckpointDiffHotspotGeometryV1): boolean {
  return Number.isSafeInteger(geometry.documentWidth)
    && Number.isSafeInteger(geometry.documentHeight)
    && geometry.documentWidth > 0
    && geometry.documentHeight > 0;
}

function sameShape(before: AgentImageInspectionPixels, after: AgentImageInspectionPixels): boolean {
  return Number.isSafeInteger(before.width) && Number.isSafeInteger(before.height)
    && before.width > 0 && before.height > 0
    && before.width === after.width && before.height === after.height
    && before.data.byteLength === before.width * before.height * 4
    && after.data.byteLength === before.data.byteLength;
}

/** Basis points of a signed movement over full channel scale, clamped both ways. */
function signedBp(delta: number, scale: number): number {
  const value = Math.round((delta * BP_MAX) / scale);
  return Math.max(-BP_MAX, Math.min(BP_MAX, value));
}

interface Component {
  area: number;
  sumMagnitude: number;
  peakMagnitude: number;
  weightedX: number;
  weightedY: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  sumLuminanceBefore: number;
  sumLuminanceAfter: number;
  redGreenBefore: number;
  redGreenAfter: number;
  redGreenCount: number;
  blueGreenBefore: number;
  blueGreenAfter: number;
  blueGreenCount: number;
}

/**
 * Projects a sample-grid span onto the document: floor for the start, ceil for
 * the end, then clamped. A bound that rounded inward would draw a rectangle
 * over pixels the sample never covered.
 */
function projectSpan(start: number, length: number, sampleExtent: number, documentExtent: number): Readonly<{ start: number; length: number }> {
  const scale = documentExtent / sampleExtent;
  const from = Math.max(0, Math.min(documentExtent - 1, Math.floor(start * scale)));
  const to = Math.max(from + 1, Math.min(documentExtent, Math.ceil((start + length) * scale)));
  return { start: from, length: to - from };
}

/**
 * Reduces one before/after sample pair to at most three change hotspots.
 *
 * Returns an empty list — never a fabricated zone — when the two samples are
 * identical, when nothing survives the threshold and minimum-area policy, or
 * when the inputs are not a valid same-shape pair. A smooth global adjustment
 * legitimately yields ONE component covering the frame; three is a ceiling,
 * not a quota.
 */
export function computeAgentCheckpointDiffHotspotsV1(
  before: AgentImageInspectionPixels,
  after: AgentImageInspectionPixels,
  geometry: AgentCheckpointDiffHotspotGeometryV1,
): readonly AgentCheckpointDiffHotspotV1[] {
  if (!sameShape(before, after) || !validGeometry(geometry)) return Object.freeze([]);
  const width = before.width;
  const height = before.height;
  const count = width * height;
  const beforeData = before.data;
  const afterData = after.data;

  // Pass 1 — the per-pixel magnitude the heatmap already uses, alpha included.
  const magnitude = new Uint8Array(count);
  let maxChannelDelta = 0;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const offset = pixel * 4;
    let largest = 0;
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs((afterData[offset + channel] ?? 0) - (beforeData[offset + channel] ?? 0));
      if (delta > largest) largest = delta;
    }
    magnitude[pixel] = largest;
    if (largest > maxChannelDelta) maxChannelDelta = largest;
  }
  if (maxChannelDelta === 0) return Object.freeze([]);

  const threshold = Math.max(
    AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_THRESHOLD,
    Math.ceil(
      (maxChannelDelta * AGENT_CHECKPOINT_DIFF_HOTSPOT_THRESHOLD_NUMERATOR)
      / AGENT_CHECKPOINT_DIFF_HOTSPOT_THRESHOLD_DENOMINATOR,
    ),
  );
  const minArea = Math.max(
    AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_AREA_FLOOR,
    Math.ceil(count / AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_AREA_DIVISOR),
  );

  // Pass 2 — 8-neighbour connected components over the thresholded pixels.
  // The frontier is an explicit index stack, allocated once: a recursive flood
  // fill over a 768 x 768 sample would exhaust the JS stack on one large region.
  const visited = new Uint8Array(count);
  const stack = new Int32Array(count);
  const components: Component[] = [];
  for (let seed = 0; seed < count; seed += 1) {
    if (visited[seed] === 1 || (magnitude[seed] ?? 0) < threshold) continue;
    let top = 0;
    stack[top] = seed;
    top += 1;
    visited[seed] = 1;
    const component: Component = {
      area: 0, sumMagnitude: 0, peakMagnitude: 0, weightedX: 0, weightedY: 0,
      minX: width, minY: height, maxX: -1, maxY: -1,
      sumLuminanceBefore: 0, sumLuminanceAfter: 0,
      redGreenBefore: 0, redGreenAfter: 0, redGreenCount: 0,
      blueGreenBefore: 0, blueGreenAfter: 0, blueGreenCount: 0,
    };
    while (top > 0) {
      top -= 1;
      const pixel = stack[top] ?? 0;
      const x = pixel % width;
      const y = (pixel - x) / width;
      const weight = magnitude[pixel] ?? 0;
      component.area += 1;
      component.sumMagnitude += weight;
      if (weight > component.peakMagnitude) component.peakMagnitude = weight;
      component.weightedX += (x + 0.5) * weight;
      component.weightedY += (y + 0.5) * weight;
      if (x < component.minX) component.minX = x;
      if (y < component.minY) component.minY = y;
      if (x > component.maxX) component.maxX = x;
      if (y > component.maxY) component.maxY = y;
      const offset = pixel * 4;
      const beforeRed = beforeData[offset] ?? 0;
      const beforeGreen = beforeData[offset + 1] ?? 0;
      const beforeBlue = beforeData[offset + 2] ?? 0;
      const afterRed = afterData[offset] ?? 0;
      const afterGreen = afterData[offset + 1] ?? 0;
      const afterBlue = afterData[offset + 2] ?? 0;
      component.sumLuminanceBefore += encodedLuminance(beforeRed, beforeGreen, beforeBlue);
      component.sumLuminanceAfter += encodedLuminance(afterRed, afterGreen, afterBlue);
      // A ratio needs a green denominator on BOTH sides; a pixel that has one
      // only before or only after would compare two different populations.
      if (beforeGreen > 0 && afterGreen > 0) {
        component.redGreenBefore += beforeRed / beforeGreen;
        component.redGreenAfter += afterRed / afterGreen;
        component.redGreenCount += 1;
        component.blueGreenBefore += beforeBlue / beforeGreen;
        component.blueGreenAfter += afterBlue / afterGreen;
        component.blueGreenCount += 1;
      }
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const neighbour = ny * width + nx;
          if (visited[neighbour] === 1 || (magnitude[neighbour] ?? 0) < threshold) continue;
          visited[neighbour] = 1;
          stack[top] = neighbour;
          top += 1;
        }
      }
    }
    if (component.area >= minArea) components.push(component);
  }
  if (components.length === 0) return Object.freeze([]);

  // Deterministic order: total movement, then size, then top, then left. Every
  // tie-break is total, so identical input produces a deep-equal answer and a
  // re-render can never reshuffle the pins under the operator's finger.
  components.sort((left, right) => {
    if (left.sumMagnitude !== right.sumMagnitude) return right.sumMagnitude - left.sumMagnitude;
    if (left.area !== right.area) return right.area - left.area;
    if (left.minY !== right.minY) return left.minY - right.minY;
    return left.minX - right.minX;
  });

  const scaleX = geometry.documentWidth / width;
  const scaleY = geometry.documentHeight / height;
  return Object.freeze(
    components.slice(0, AGENT_CHECKPOINT_DIFF_HOTSPOT_MAX).map((component, index) => {
      const sampleBounds = Object.freeze({
        x: component.minX,
        y: component.minY,
        width: component.maxX - component.minX + 1,
        height: component.maxY - component.minY + 1,
      });
      const horizontal = projectSpan(sampleBounds.x, sampleBounds.width, width, geometry.documentWidth);
      const vertical = projectSpan(sampleBounds.y, sampleBounds.height, height, geometry.documentHeight);
      const centroidX = component.sumMagnitude > 0 ? component.weightedX / component.sumMagnitude : component.minX + 0.5;
      const centroidY = component.sumMagnitude > 0 ? component.weightedY / component.sumMagnitude : component.minY + 0.5;
      // A gray-world ratio is carried in basis points of 2.0, so neutral (1.0)
      // reads as 5,000 — the same scale `agentLookRatioCopy` renders. A ratio
      // MOVEMENT is therefore the movement times that same 5,000 per unit.
      const ratioDeltaBp = (sum: number, samples: number): number =>
        Math.max(-BP_MAX, Math.min(BP_MAX, Math.round((sum / samples) * NEUTRAL_RATIO_BP)));
      const redGreenDeltaBp = component.redGreenCount > 0
        ? ratioDeltaBp(component.redGreenAfter - component.redGreenBefore, component.redGreenCount)
        : null;
      const blueGreenDeltaBp = component.blueGreenCount > 0
        ? ratioDeltaBp(component.blueGreenAfter - component.blueGreenBefore, component.blueGreenCount)
        : null;
      return Object.freeze({
        version: AGENT_CHECKPOINT_DIFF_HOTSPOT_V1,
        rank: (index + 1) as 1 | 2 | 3,
        sampleBounds,
        documentBounds: Object.freeze({
          x: horizontal.start,
          y: vertical.start,
          width: horizontal.length,
          height: vertical.length,
        }),
        anchor: Object.freeze({
          x: Math.max(0, Math.min(geometry.documentWidth - 1, Math.floor(centroidX * scaleX))),
          y: Math.max(0, Math.min(geometry.documentHeight - 1, Math.floor(centroidY * scaleY))),
        }),
        areaPixels: component.area,
        coverageBp: Math.round((component.area * BP_MAX) / count),
        meanMagnitudeBp: Math.round((component.sumMagnitude * BP_MAX) / (component.area * CHANNEL_MAX)),
        peakMagnitudeBp: Math.round((component.peakMagnitude * BP_MAX) / CHANNEL_MAX),
        luminanceDeltaBp: signedBp(
          (component.sumLuminanceAfter - component.sumLuminanceBefore) / component.area,
          CHANNEL_MAX,
        ),
        redGreenDeltaBp,
        blueGreenDeltaBp,
        executionAuthority: 'none' as const,
      });
    }),
  );
}
