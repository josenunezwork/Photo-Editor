import { deltaE2000Lab, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { encodeLinear, median } from './color';
import { luma, meanOne, type ToneAnchorEvidence, type ToneAnchorKind, type ToneAnchorRegion, type ToneRgb } from './toneAnchorEvidence';
import { backdropToneTarget, blendToneRegion, buildToneChannelLuts, distinctToneCaptures, mixedToneGroups, planBackdropToneCorrection, subjectToneGroup, toneReferenceCounts, type ComparableToneSubject, type ImageToneAdjustment, type ToneCapture } from './toneMatch';

export { extractToneAnchors, type ToneAnchorEvidence } from './toneAnchorEvidence';

export interface AnchorToneSample extends ToneAnchorEvidence, ComparableToneSubject, ToneCapture {
  readonly productGroup: string | null;
}

type ExposureAnchorKind = 'backdrop' | 'hardware' | 'compact-hardware' | 'neutral-hardware';
type ExposureSource = ExposureAnchorKind | 'colourway-peer';
type Conflict = 'wb-anchor-disagreement' | 'hardware-albedo-mismatch-skipped' | 'exposure-anchor-conflict' | 'paint-hue-guard';

export interface AnchorToneAdjustment extends ImageToneAdjustment {
  readonly regional: true;
  readonly hardwareAnchors: true;
  readonly independentBackdrop?: true;
  readonly expSources: readonly ExposureSource[];
  readonly wbSource: readonly ToneAnchorKind[];
  readonly exposureStatus: 'matched' | 'abstained';
  readonly wbStatus: 'matched' | 'abstained';
  readonly abstained: boolean;
  readonly abstainReason: string | null;
  readonly conflictFlags: readonly Conflict[];
  readonly excludedRegions: readonly ToneAnchorRegion[];
}

const IDENTITY: ToneRgb = [1, 1, 1];
const WB_WEIGHT = { backdrop: 4, hardware: 2.5, 'compact-hardware': 2.5, 'neutral-hardware': 0, glint: 1.2 };
const EXP_WEIGHT = { backdrop: 4, hardware: 2, 'compact-hardware': 2, 'neutral-hardware': 2, 'colourway-peer': 2.5 };
const EXP_TRUST: readonly ExposureSource[] = ['backdrop', 'colourway-peer', 'compact-hardware', 'neutral-hardware', 'hardware'];
const clamp = (number: number, bounds: number) => Math.max(-bounds, Math.min(bounds, number));
const rgbMap = (map: (channel: 0 | 1 | 2) => number): ToneRgb => [map(0), map(1), map(2)];
function medianRgb(points: readonly ToneRgb[]): ToneRgb {
  return rgbMap(c => median(points.map(point => point[c])));
}

function illuminant(sample: AnchorToneSample, flags: Conflict[]) {
  const backdrop = sample.anchors.find(a => a.kind === 'backdrop');
  const hardware = sample.anchors.find(a => a.kind === 'hardware');
  if (backdrop && hardware && Math.max(...rgbMap(c => Math.abs(hardware.neutralRgb[c] / backdrop.neutralRgb[c] - 1))) > 0.14) {
    flags.push('wb-anchor-disagreement');
    return { point: backdrop.neutralRgb, sources: ['backdrop'] as const };
  }
  const anchors = sample.anchors.filter(anchor => WB_WEIGHT[anchor.kind] > 0);
  if (!anchors.length) return null;
  const point = meanOne(rgbMap(c => anchors.reduce((sum, anchor) => sum + WB_WEIGHT[anchor.kind] * anchor.neutralRgb[c], 0)));
  return { point, sources: anchors.map(anchor => anchor.kind) };
}

function pairedTarget(values: readonly number[]) {
  return values.length >= 2 ? median(values) : null;
}

function multiply(rgb: ToneRgb, gains: ToneRgb): ToneRgb {
  return rgbMap(c => rgb[c] * gains[c]);
}

function appearance(rgb: ToneRgb) {
  const lab = srgb8ToLab(...rgbMap(c => encodeLinear(rgb[c])));
  return { chroma: Math.hypot(lab.a, lab.b), hue: Math.atan2(lab.b, lab.a) };
}

function limitPaintHue(body: ToneRgb | null, gains: ToneRgb, exposureEv: number, maxDegrees: number): ToneRgb {
  if (!body || gains.every(gain => gain === 1)) return gains;
  const codes = rgbMap(c => encodeLinear(body[c]));
  const hue = (wbGains: ToneRgb) => {
    const luts = buildToneChannelLuts({ exposureEv, wbGains });
    const lab = srgb8ToLab(...rgbMap(c => luts[c][codes[c]]!));
    return { chroma: Math.hypot(lab.a, lab.b), angle: Math.atan2(lab.b, lab.a) };
  };
  const base = hue(IDENTITY);
  if (base.chroma < 12) return gains;
  const limit = maxDegrees * Math.PI / 180;
  const within = (candidate: ToneRgb) => Math.acos(Math.cos(hue(candidate).angle - base.angle)) <= limit;
  if (within(gains)) return gains;
  let low = 0, high = 1, answer = IDENTITY;
  for (let step = 0; step < 8; step++) {
    const mix = (low + high) / 2;
    const candidate = rgbMap(c => 1 + mix * (gains[c] - 1));
    if (within(candidate)) {
      low = mix;
      answer = candidate;
    } else {
      high = mix;
    }
  }
  return answer;
}

function samePaint(a: ToneRgb, b: ToneRgb): boolean {
  if (Math.abs(Math.log2(luma(a) / luma(b))) > 1.2) return false;
  const left = appearance(a), right = appearance(b);
  if (left.chroma < 10 && right.chroma < 10) return true;
  if (Math.min(left.chroma, right.chroma) < 10 || Math.abs(left.chroma - right.chroma) > 18) return false;
  return Math.acos(Math.cos(left.hue - right.hue)) <= 35 * Math.PI / 180;
}

function quantile(sorted: readonly number[], fraction: number): number {
  const index = (sorted.length - 1) * fraction;
  const lo = Math.floor(index), hi = Math.ceil(index);
  return sorted.length ? sorted[lo]! + (index - lo) * (sorted[hi]! - sorted[lo]!) : 0;
}

function spread(points: readonly { rgb: ToneRgb; ev: number }[]) {
  const lab = (rgb: ToneRgb) => srgb8ToLab(...rgbMap(c => encodeLinear(rgb[c])));
  const target = lab(medianRgb(points.map(point => point.rgb)));
  const distances = points.map(point => deltaE2000Lab(target, lab(point.rgb))).sort((a, b) => a - b);
  const stops = points.map(point => point.ev).sort((a, b) => a - b);
  return { anchorDeP50: quantile(distances, 0.5), anchorDeP90: quantile(distances, 0.9),
    evSpreadIqr: quantile(stops, 0.75) - quantile(stops, 0.25), referenceCount: points.length };
}

const pairCount = (count: number) => count * (count - 1) / 2;
const boundedFixtureVote = (ev: number | null | undefined) => ev != null && Math.abs(ev) <= 0.85 ? ev : null;

function countHardwarePairs(rows: readonly { sample: ToneCapture; hardware: number | null; compact: number | null; neutral: number | null }[]): number {
  const hardware = new Set<string>(), compact = new Set<string>(), neutral = new Set<string>();
  for (const row of rows) {
    const id = row.sample.captureIdentity ? 'capture:' + row.sample.captureIdentity : 'row:' + row.sample.id;
    if (row.hardware !== null) hardware.add(id);
    if (row.compact !== null) compact.add(id);
    if (row.neutral !== null) neutral.add(id);
  }
  // Subtract each shared kind's duplicate pairs, then restore pairs removed from all three intersections.
  const sharedPairs = (left: Set<string>, right: Set<string>) => pairCount([...left].filter(id => right.has(id)).length);
  const all = [...hardware].filter(id => compact.has(id) && neutral.has(id)).length;
  return pairCount(hardware.size) + pairCount(compact.size) + pairCount(neutral.size)
    - sharedPairs(hardware, compact) - sharedPairs(hardware, neutral) - sharedPairs(compact, neutral) + pairCount(all);
}

export function planAnchorToneMatch(samples: readonly AnchorToneSample[], referenceId?: string) {
  const neutralCaptures = referenceId === undefined ? distinctToneCaptures(samples.filter(sample => sample.frameKind === 'product'
    && sample.anchors.some(anchor => anchor.kind === 'neutral-hardware' && anchor.canExp))) : [];
  if (neutralCaptures.length < 2) return solveAnchorToneMatch(samples, referenceId);

  // The hue guard depends on exposure. Preserve the gains computed without the fixture vote before testing its new exposure.
  const legacy = solveAnchorToneMatch(samples.map(sample => ({
    ...sample, anchors: sample.anchors.filter(anchor => anchor.kind !== 'neutral-hardware'),
  }))).adjustments;
  return solveAnchorToneMatch(samples, undefined, legacy);
}

function solveAnchorToneMatch(samples: readonly AnchorToneSample[], referenceId?: string,
  legacyAdjustments?: ReadonlyMap<string, AnchorToneAdjustment>) {
  const verified = samples.filter(sample => sample.frameKind === 'product');
  const mixed = mixedToneGroups(samples);
  const scoped = (sample: AnchorToneSample) => sample.comparableView !== undefined || (sample.productGroup !== null && mixed.has(sample.productGroup));
  const measured = verified.map(sample => {
    const conflicts: Conflict[] = [];
    return { sample, conflicts, wb: illuminant(sample, conflicts) };
  });
  const whites = distinctToneCaptures(measured.flatMap(row => row.wb ? [row.sample] : []));
  const whiteIds = new Set(whites.map(sample => sample.id));
  const whitePoints = measured.flatMap(row => row.wb && whiteIds.has(row.sample.id) ? [row.wb.point] : []);
  const reference = measured.find(row => row.sample.id === referenceId);
  const whiteTarget = referenceId === undefined
    ? whitePoints.length >= 2 ? meanOne(medianRgb(whitePoints)) : IDENTITY
    : reference?.wb?.point ?? null;
  const anchorY = (sample: AnchorToneSample, kind: ExposureAnchorKind) =>
    sample.anchors.find(anchor => anchor.kind === kind && anchor.canExp)?.luminance;
  const targetY = (kind: ExposureAnchorKind, peers = verified) => referenceId === undefined
    ? pairedTarget(distinctToneCaptures(peers.filter(sample => anchorY(sample, kind) !== undefined)).map(sample => anchorY(sample, kind)!))
    : kind !== 'neutral-hardware' && reference && peers.includes(reference.sample) ? anchorY(reference.sample, kind) ?? null : null;
  const targets = { backdrop: targetY('backdrop'), hardware: targetY('hardware'),
    'compact-hardware': targetY('compact-hardware'), 'neutral-hardware': targetY('neutral-hardware') };
  const paperRgb = (sample: AnchorToneSample) => {
    const anchor = sample.anchors.find(item => item.kind === 'backdrop' && item.canExp);
    return anchor ? rgbMap(c => anchor.neutralRgb[c] * anchor.luminance / luma(anchor.neutralRgb)) : null;
  };
  const paperTarget = samples.some(scoped) ? backdropToneTarget(distinctToneCaptures(verified.filter(sample => paperRgb(sample))).flatMap(sample => {
    const rgb = paperRgb(sample);
    return rgb ? [rgb] : [];
  })) : null;
  const scopedPeers = new Map<string, typeof measured>();
  for (const row of measured) {
    if (!scoped(row.sample)) continue;
    const key = subjectToneGroup(row.sample, mixed);
    if (!key || (!row.sample.bodyRgb && anchorY(row.sample, 'hardware') === undefined
      && anchorY(row.sample, 'compact-hardware') === undefined && anchorY(row.sample, 'neutral-hardware') === undefined)) continue;
    const peers = scopedPeers.get(key) ?? [];
    peers.push(row);
    scopedPeers.set(key, peers);
  }
  const scopedTargets = new Map([...scopedPeers].flatMap(([key, peers]) => {
    const members = peers.map(row => row.sample);
    if (distinctToneCaptures(members).length < 2) return [];
    const whiteSamples = distinctToneCaptures(peers.flatMap(row => row.wb ? [{ ...row.sample, point: row.wb.point }] : []));
    const points = whiteSamples.map(sample => sample.point);
    return [[key, {
      white: points.length >= 2 ? meanOne(medianRgb(points)) : null,
      hardware: targetY('hardware', members),
      'compact-hardware': targetY('compact-hardware', members),
      'neutral-hardware': targetY('neutral-hardware', members),
    }] as const];
  }));

  const rows = measured.map(({ sample, conflicts, wb }) => {
    const key = subjectToneGroup(sample, mixed);
    const view = key ? scopedTargets.get(key) : undefined;
    const tagged = scoped(sample);
    const white = tagged ? view?.white ?? null : whitePoints.length >= 2 ? whiteTarget : null;
    const enabled = wb !== null && white !== null;
    const raw = enabled ? rgbMap(c => 1 + clamp(white[c] / wb.point[c] - 1, 0.14)) : IDENTITY;
    const gains = rgbMap(c => raw[c] / luma(raw));
    const vote = (kind: ExposureAnchorKind) => {
      const y = anchorY(sample, kind);
      const target = tagged ? (kind === 'backdrop' ? null : view?.[kind] ?? null) : targets[kind];
      return y && target !== null ? Math.log2(target / y) : null;
    };
    return { sample, conflicts, wb: enabled ? wb : null, point: wb?.point ?? null, gains, backdrop: vote('backdrop'), hardware: vote('hardware'), compact: vote('compact-hardware'),
      neutral: vote('neutral-hardware'),
      key, tagged, hasViewPeer: view !== undefined,
      body: sample.bodyRgb ? multiply(sample.bodyRgb, gains) : null };
  });
  const byId = new Map(rows.map(row => [row.sample.id, row]));
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = row.key;
    if (!group) continue;
    const peers = groups.get(group) ?? [];
    peers.push(row);
    groups.set(group, peers);
  }
  const colourwayVotes = new Map<string, number>();
  let eligibleComparablePairs = 0;
  const comparable = [...whites];
  for (const group of groups.values()) {
    const peers = distinctToneCaptures(group.map(row => row.sample)).map(sample => byId.get(sample.id)!);
    const sameColourway = peers.length >= 2 && !peers.some((row, i) =>
      peers.slice(i + 1).some(other => !row.body || !other.body || !samePaint(row.body, other.body)));
    if (peers[0]?.tagged) eligibleComparablePairs += sameColourway ? pairCount(peers.length) : countHardwarePairs(group);
    if (!sameColourway) continue;
    const anchored = peers.flatMap(peer => {
      const hardware = peer.compact ?? boundedFixtureVote(peer.neutral) ?? peer.hardware;
      const ev = peer.backdrop ?? (hardware !== null && Math.abs(hardware) <= 0.85 ? hardware : null);
      return ev === null ? [] : [luma(peer.body!) * 2 ** ev];
    });
    const target = median(anchored.length ? anchored : peers.map(peer => luma(peer.body!)));
    comparable.push(...peers.map(peer => peer.sample).filter(sample => !whiteIds.has(sample.id)));
    const representatives = new Set(peers);
    for (const peer of group) {
      if (peer.body && (representatives.has(peer) || peers.every(other => samePaint(peer.body!, other.body!)))) {
        colourwayVotes.set(peer.sample.id, Math.log2(target / luma(peer.body)));
      }
    }
  }
  const adjustments = new Map<string, AnchorToneAdjustment>();
  const before: { rgb: ToneRgb; ev: number }[] = [], after: typeof before = [];
  for (const sample of samples) {
    const row = byId.get(sample.id);
    const conflicts = row?.conflicts ?? [];
    const colourway = colourwayVotes.get(sample.id) ?? null;
    const votes = new Map<ExposureSource, number>();
    if (row?.backdrop != null) votes.set('backdrop', row.backdrop);
    if (colourway !== null) votes.set('colourway-peer', colourway);
    if (row?.compact != null && Math.abs(row.compact) <= 0.85) votes.set('compact-hardware', row.compact);
    const neutral = boundedFixtureVote(row?.neutral);
    if (neutral !== null) votes.set('neutral-hardware', neutral);
    if (row?.hardware != null) {
      if (Math.abs(row.hardware) <= 0.85 || [...votes.values()].some(ev => Math.abs(ev - row.hardware!) <= 0.55)) votes.set('hardware', row.hardware);
      else conflicts.push('hardware-albedo-mismatch-skipped');
    }
    if (votes.size > 1 && Math.max(...votes.values()) - Math.min(...votes.values()) > 0.55) {
      conflicts.push('exposure-anchor-conflict');
      const highest = EXP_TRUST.find(source => votes.has(source))!;
      const value = votes.get(highest)!;
      votes.clear();
      votes.set(highest, value);
    }
    let weighted = 0, weight = 0;
    for (const [source, vote] of votes) {
      weighted += vote * EXP_WEIGHT[source];
      weight += EXP_WEIGHT[source];
    }
    const exposureEv = weight ? clamp(weighted / weight, 0.6) : 0;
    const legacy = legacyAdjustments?.get(sample.id);
    const wbSource = legacy?.wbSource ?? row?.wb?.sources ?? [];
    const gains = legacy?.wbGains ?? row?.gains ?? IDENTITY;
    // With only a material chromaticity as evidence, leave part of the perceptual hue
    // tolerance for uncertainty about the material's original tint.
    const maxHueShift = wbSource.includes('backdrop') || votes.has('hardware') || votes.has('compact-hardware')
      || votes.has('neutral-hardware') ? 4 : 2;
    const limited = limitPaintHue(sample.bodyRgb, gains, exposureEv, maxHueShift);
    const keepLegacyExposure = legacy !== undefined && limited !== gains;
    const wbGains = legacy?.wbGains ?? limited;
    if (limited !== gains || legacy?.conflictFlags.includes('paint-hue-guard')) conflicts.push('paint-hue-guard');
    const paper = row?.tagged && paperTarget ? paperRgb(sample) : null;
    const backdrop = paper && paperTarget ? planBackdropToneCorrection(paper, paperTarget, { maxExposureEv: 0.6, maxWbGainDelta: 0.14 }) : undefined;
    const abstained = !weight && !wbSource.length && (!backdrop || backdrop.identity);
    const candidate: AnchorToneAdjustment = {
      id: sample.id, regional: true, hardwareAnchors: true, exposureEv, wbGains,
      identity: exposureEv === 0 && wbGains.every(gain => gain === 1),
      ...(row?.tagged ? { independentBackdrop: true } : {}),
      ...(backdrop ? { backdrop } : {}),
      expSources: [...votes.keys()], wbSource, exposureStatus: weight ? 'matched' : 'abstained',
      wbStatus: wbSource.length ? 'matched' : 'abstained', abstained,
      abstainReason: sample.frameKind !== 'product' ? 'unverified-product-matte'
        : row?.tagged && !row.hasViewPeer ? 'no-comparable-view-peer'
          : abstained ? 'no-trustworthy-anchor'
          : !weight ? 'no-invariant-exposure-anchor' : !wbSource.length ? 'no-neutral-wb-anchor' : null,
      conflictFlags: conflicts, excludedRegions: sample.excludedRegions ?? [],
    };
    const adjustment = keepLegacyExposure
      ? { ...legacy, conflictFlags: [...new Set<Conflict>([...legacy.conflictFlags, 'paint-hue-guard'])] }
      : candidate;
    adjustments.set(sample.id, adjustment);
    if (row?.point && whiteIds.has(sample.id)) {
      const ev = -(row.backdrop ?? row.compact ?? (keepLegacyExposure ? null : neutral) ?? row.hardware ?? 0);
      before.push({ rgb: rgbMap(c => 0.45 * row.point![c] * 2 ** ev), ev });
      after.push({ rgb: rgbMap(c => 0.45 * row.point![c] * adjustment.wbGains[c] * 2 ** (ev + adjustment.exposureEv)), ev: ev + adjustment.exposureEv });
    }
  }
  return {
    adjustments,
    toneReferences: toneReferenceCounts(samples, comparable),
    eligibleComparablePairs,
    receipt: {
      mode: 'hardware' as const, sheetModel: 'none' as const, sheetCalls: 0, providerSpendMicros: 0,
      batchTargetOffset: { exposureEv: 0, wbGains: IDENTITY, source: 'median' as const },
      setConsistencySummary: { before: spread(before), after: spread(after),
        abstainedCount: [...adjustments.values()].filter(adj => adj.abstained).length,
        nonProductCount: samples.length - verified.length },
    },
  };
}

export function applyAnchorTone(
  rgba: Uint8Array,
  width: number,
  alpha: Uint8Array,
  adjustment: AnchorToneAdjustment,
  cleanSweep?: Uint8Array,
): Uint8Array {
  const backdrop = adjustment.backdrop;
  const paperMask = backdrop && !backdrop.identity && cleanSweep
    ? Uint8Array.from(cleanSweep, (clean, i) => clean && alpha[i] === 0 ? rgba[i * 4 + 3]! : 0)
    : null;
  if (adjustment.identity && !paperMask) return rgba;
  const pixels = rgba.slice();
  // The source mask is applied before framing. Pixels in the clipped white margin have zero coverage.
  const mask = !adjustment.independentBackdrop && !backdrop && cleanSweep
    ? Uint8Array.from(alpha, (coverage, i) => cleanSweep[i] ? rgba[i * 4 + 3]! : coverage)
    : alpha.slice();
  const height = alpha.length / width;
  for (const [left, top, right, bottom] of adjustment.excludedRegions) {
    const x0 = Math.floor(left * width), x1 = Math.ceil(right * width);
    for (let y = Math.floor(top * height); y < Math.ceil(bottom * height); y++) {
      mask.fill(0, y * width + x0, y * width + x1);
      paperMask?.fill(0, y * width + x0, y * width + x1);
    }
  }
  if (!adjustment.identity) blendToneRegion(pixels, mask, buildToneChannelLuts(adjustment));
  if (paperMask && backdrop) blendToneRegion(pixels, paperMask, buildToneChannelLuts(backdrop));
  return pixels;
}

export function isHardwareAdjustment(adjustment: ImageToneAdjustment | null): adjustment is AnchorToneAdjustment {
  return adjustment?.hardwareAnchors === true;
}

export function countNewClipping(before: Uint8Array, after: Uint8Array): number {
  if (before === after) return 0;
  let count = 0;
  for (let p = 0; p < before.length; p += 4) {
    if ((before[p]! < 255 && after[p] === 255) || (before[p + 1]! < 255 && after[p + 1] === 255)
      || (before[p + 2]! < 255 && after[p + 2] === 255)) count++;
  }
  return count;
}
