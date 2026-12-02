import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { CohortInk } from './cohortGhostSuppression';

const helper = fileURLToPath(new URL('./shopReadyEvidence.py', import.meta.url));
const MAX_AUDIT_PIXELS = 2_000_000;
const TIMEOUT_MS = 45_000;

export function supportsShopReadyGrid({ width, height }: Pick<Raster, 'width' | 'height'>) {
  return width * height <= MAX_AUDIT_PIXELS;
}

interface HardwareEvidence {
  readonly admitted: boolean;
  readonly reached: number;
  readonly witnessed: number;
  readonly erasedCount: number;
  readonly duplicatedCount: number;
  readonly hallucinatedCount: number;
  readonly latticeMissing: number;
  readonly minEdgeRetention: number;
}

interface Evidence {
  readonly ringSamples: number;
  readonly cleanRingP99: number;
  readonly inkExcess: number;
  readonly glyphClusters: number;
  readonly interiorSamples: number;
  readonly footprintCorrelation: number;
  readonly bandJump: number;
  readonly boundarySamples: number;
  readonly boundaryP90: number;
  readonly hardware: HardwareEvidence;
}

export interface RailContinuity {
  readonly witnessed: number;
  readonly minEnergyRetention: number;
}

interface Grid {
  readonly source: Raster;
  readonly draft: Raster;
  readonly permission: Uint8Array;
  readonly protectedPixels?: Uint8Array;
}

interface ShopReadyInput extends Grid {
  readonly ink: CohortInk;
  readonly footprint?: Uint8Array;
  readonly repairProtection?: Uint8Array;
  readonly rails: (draft: Raster) => RailContinuity;
  readonly recover?: boolean;
  readonly signal?: AbortSignal;
}

export function catalogueWriteScope({ source, draft, permission, protectedPixels }: Grid) {
  const { width, height } = source;
  const pixels = width * height;
  if (draft.width !== width || draft.height !== height || source.data.length !== pixels * 4
    || draft.data.length !== pixels * 4 || permission.length !== pixels
    || (protectedPixels && protectedPixels.length !== pixels)) {
    throw new Error('Shop-ready review requires matching source, draft and permission grids.');
  }
  let outsideWrites = 0, alphaChanges = 0;
  for (let p = 0; p < pixels; p++) {
    const i = p * 4;
    const alphaChanged = source.data[i + 3] !== draft.data[i + 3];
    alphaChanges += Number(alphaChanged);
    if (permission[p] === 255 && !protectedPixels?.[p] && source.data[i + 3] === 255) continue;
    outsideWrites += Number(alphaChanged || source.data[i] !== draft.data[i]
      || source.data[i + 1] !== draft.data[i + 1] || source.data[i + 2] !== draft.data[i + 2]);
  }
  return { outsideWrites, alphaChanges };
}

type Scope = ReturnType<typeof catalogueWriteScope>;

export function shopReadyRubric(scope: Scope, evidence: Evidence | undefined, rails: RailContinuity) {
  const gates = {
    scopeAndAlpha: scope.outsideWrites === 0 && scope.alphaChanges === 0,
    residualInk: !!evidence && evidence.ringSamples >= 32 && evidence.inkExcess <= 25 && evidence.glyphClusters === 0,
    interiorCloud: !!evidence && evidence.interiorSamples > 0
      && Math.abs(evidence.footprintCorrelation) < 0.25 && evidence.bandJump < 4.5,
    seamAndRails: !!evidence && evidence.boundarySamples > 0 && evidence.boundaryP90 <= 3.5
      && (!rails.witnessed || rails.minEnergyRetention >= 0.90),
    hardwareAndLabels: evidence?.hardware.admitted === true,
  };
  return { shopReady: Object.values(gates).every(Boolean), gates, ...scope, evidence, rails };
}

function runEvidence(input: ShopReadyInput) {
  const { source, draft, permission, protectedPixels, footprint, repairProtection, ink, recover, signal } = input;
  const header = JSON.stringify({ width: source.width, height: source.height, ink, recover: !!recover }) + '\n';
  const view = (data: Uint8Array) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile('python3', ['-I', '-B', helper], {
      encoding: 'buffer', timeout: TIMEOUT_MS, maxBuffer: source.data.length + 65_536, signal,
      env: { PATH: process.env.PATH, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
    }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
    const stdin = child.stdin!;
    stdin.on('error', reject);
    stdin.write(header);
    for (const data of [source.data, draft.data, permission, protectedPixels ?? new Uint8Array(permission.length),
      footprint ?? permission, repairProtection ?? new Uint8Array(permission.length)]) stdin.write(view(data));
    stdin.end();
  });
}

export async function reviewCatalogueDraft(input: ShopReadyInput) {
  const { source, draft, permission, footprint, ink, signal } = input;
  const scope = catalogueWriteScope(input);
  const rails = input.rails(draft);
  const blank = shopReadyRubric(scope, undefined, rails);
  const started = performance.now();
  const unavailable = (reason: string) => ({ raster: draft, before: blank, final: blank, recoveryReview: undefined, reached: 0,
    recoveryAttempts: 0, pixelsRecovered: 0, unavailable: reason, milliseconds: performance.now() - started });

  if (!blank.gates.scopeAndAlpha) return unavailable('scope');
  if (!supportsShopReadyGrid(source)) return unavailable('native-audit-size-limit');
  if (footprint && footprint.length !== permission.length) throw new Error('Artwork footprint must share the review grid.');
  if (input.repairProtection && input.repairProtection.length !== permission.length) {
    throw new Error('Hardware repair protection must share the review grid.');
  }
  if (!Number.isFinite(ink.opacity) || ink.opacity <= 0 || ink.opacity > 1 || ink.rgb.length !== 3
    || !ink.rgb.every(value => Number.isFinite(value) && value >= 0 && value <= 255)) return unavailable('ink-model');
  signal?.throwIfAborted();

  let output: Buffer;
  try {
    output = await runEvidence(input);
  } catch {
    signal?.throwIfAborted();
    return unavailable('local-evidence-unavailable');
  }
  const separator = output.indexOf(10);
  if (separator < 0 || separator > 65_536) throw new Error('Invalid shop-ready evidence frame.');
  const { before: measured, after, recoveryAttempts, pixelsRecovered } = JSON.parse(output.subarray(0, separator).toString('utf8')) as {
    before: Evidence; after?: Evidence; recoveryAttempts: number; pixelsRecovered: number;
  };
  const before = shopReadyRubric(scope, measured, rails);
  let final = before;
  let recoveryReview: ReturnType<typeof shopReadyRubric> | undefined;
  let raster = draft;
  const bytes = output.subarray(separator + 1);
  if (after) {
    if (bytes.length !== source.data.length) throw new Error('Invalid shop-ready recovery raster.');
    const recovered = { ...draft, data: new Uint8Array(bytes) };
    const repairPermission = input.repairProtection ? permission.map((value, i) => input.repairProtection?.[i] ? 0 : value)
      : permission;
    const delta = catalogueWriteScope({ ...input, permission: repairPermission, source: draft, draft: recovered });
    if (delta.outsideWrites || delta.alphaChanges) throw new Error('Hardware recovery changed locked pixels.');
    recoveryReview = shopReadyRubric(catalogueWriteScope({ ...input, draft: recovered }), after, input.rails(recovered));
    if (recoveryReview.shopReady && !before.shopReady) {
      final = recoveryReview;
      raster = recovered;
    }
  } else if (bytes.length) {
    throw new Error('Unexpected shop-ready recovery pixels.');
  }
  return { raster, before, final, recoveryReview, reached: 1, recoveryAttempts,
    pixelsRecovered: raster === draft ? 0 : pixelsRecovered, unavailable: undefined, milliseconds: performance.now() - started };
}

type DraftReview = Awaited<ReturnType<typeof reviewCatalogueDraft>>;

export function reconcileCatalogueReviews(preview: DraftReview, native: DraftReview, previewDraft: Raster, nativeDraft: Raster) {
  if (preview.final.shopReady && native.final.shopReady) return { preview, native };
  const retained = (review: DraftReview, raster: Raster) =>
    ({ ...review, raster, final: review.before, pixelsRecovered: 0 });
  return { preview: retained(preview, previewDraft), native: retained(native, nativeDraft) };
}

export function projectCatalogueFootprint(footprint: Uint8Array | undefined, native: Raster, working: Raster) {
  if (!footprint) return;
  if (footprint.length !== native.width * native.height) throw new Error('Artwork footprint must use the native grid.');
  if (native.width === working.width && native.height === working.height) return footprint;
  const result = new Uint8Array(working.width * working.height);
  for (let y = 0; y < native.height; y++) {
    const row = Math.floor(y * working.height / native.height) * working.width;
    for (let x = 0; x < native.width; x++) {
      const p = row + Math.floor(x * working.width / native.width);
      result[p] = Math.max(result[p]!, footprint[y * native.width + x]!);
    }
  }
  return result;
}
