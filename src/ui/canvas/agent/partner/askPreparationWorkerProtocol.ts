import {
  analyseLightBackground,
  type LightBackgroundMask,
  type LightBackgroundReference,
} from '@/lib/automation/agent/creativePartner/lightBackground';
import { lightBackgroundLookMaskV1 } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import {
  analysePhotoStatistics,
  type PhotoStatistics,
} from '@/lib/automation/agent/creativePartner/photoStatistics';
import { createCreativePartnerRawSha256V1 } from '@/lib/automation/agent/creativePartner/resources/nativeSourceDigest';
import type { SubjectRecolorOperation, SubjectRecolorRequest } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import type { PersonClassEvidence } from '@/lib/automation/agent/creativePartner/regions/personRecolorParts';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import type { MarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import type { BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import type {
  AskSetTileAnalyzeInput,
  AskSetTileAnalyzeOutput,
  AskSetTileRenderInput,
  AskSetTileRenderOutput,
} from './askSetWorkerOps';

export interface AskPrepPhotoStatisticsRequest {
  readonly id: number;
  readonly kind: 'photo-statistics';
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly selectionCoverage?: Uint8Array | null;
  readonly includeLightBackground?: boolean;
  readonly cachedLightMask?: LightBackgroundMask | null;
}

export interface AskPrepSha256Request {
  readonly id: number;
  readonly kind: 'sha256-raw';
  readonly bytes: Uint8Array;
}

export interface AskPrepExpandMaskRequest {
  readonly id: number;
  readonly kind: 'expand-and-digest-mask';
  readonly workingAlpha: Uint8Array;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly width: number;
  readonly height: number;
  readonly complement: boolean;
  readonly buildFlippedFloatMask: boolean;
}

export interface AskPrepDigestMaskRequest {
  readonly id: number;
  readonly kind: 'digest-and-float-mask';
  readonly alpha8: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly buildFlippedFloatMask: boolean;
  readonly transferAlpha8?: boolean;
}

export interface AskPrepSetTileAnalyzeRequest {
  readonly id: number;
  readonly kind: 'set-tile-analyze';
  readonly payload: AskSetTileAnalyzeInput;
}

export interface AskPrepRecolorRequest {
  readonly id: number;
  readonly kind: 'prepare-recolor';
  readonly recolor: SubjectRecolorRequest;
  readonly sample: Readonly<{ width: number; height: number; data: Uint8Array }>;
  readonly subject: Uint8Array;
  readonly marked: boolean;
  readonly personEvidence?: PersonClassEvidence | null;
}

export interface AskPrepPickPersonClothingRequest {
  readonly id: number;
  readonly kind: 'pick-person-clothing';
  readonly sample: Readonly<{ width: number; height: number; data: Uint8Array }>;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly evidence: PersonClassEvidence;
}

export interface AskPrepPersonHairMaskRequest {
  readonly id: number;
  readonly kind: 'person-hair-mask';
  readonly sample: Readonly<{ width: number; height: number; data: Uint8Array }>;
  readonly evidence: PersonClassEvidence;
}

export interface AskPrepSetTileRenderRequest {
  readonly id: number;
  readonly kind: 'set-tile-render';
  readonly payload: AskSetTileRenderInput;
}

export type AskPreparationWorkerRequest =
  | AskPrepPhotoStatisticsRequest
  | AskPrepSha256Request
  | AskPrepExpandMaskRequest
  | AskPrepDigestMaskRequest
  | AskPrepRecolorRequest
  | AskPrepPickPersonClothingRequest
  | AskPrepPersonHairMaskRequest
  | AskPrepSetTileAnalyzeRequest
  | AskPrepSetTileRenderRequest
  | Readonly<{ id: number; kind: 'mark-removal'; source: BrandMarkRaster; target: MarkRemovalRequest; markedArea?: Uint8Array | null }>;

export interface AskPrepPhotoStatisticsResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'photo-statistics';
  readonly whole: PhotoStatistics | null;
  readonly selection: PhotoStatistics | null;
  readonly lightReference: LightBackgroundReference | null;
  readonly lightMask: LightBackgroundMask | null;
}

export interface AskPrepSha256Response {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'sha256-raw';
  readonly digest: string | null;
}

export interface AskPrepExpandMaskResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'expand-and-digest-mask';
  readonly alpha8: Uint8Array;
  readonly digest: string | null;
  readonly admitted: boolean;
  readonly flippedFloatMask: Float32Array | null;
}

export interface AskPrepDigestMaskResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'digest-and-float-mask';
  readonly alpha8: Uint8Array;
  readonly digest: string | null;
  readonly admitted: boolean;
  readonly flippedFloatMask: Float32Array | null;
}

export interface AskPrepSetTileAnalyzeResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'set-tile-analyze';
  readonly result: AskSetTileAnalyzeOutput;
}

export interface AskPrepRecolorResult {
  readonly operation: SubjectRecolorOperation;
  readonly alpha8: Uint8Array;
  readonly digest: string;
  readonly flippedFloatMask: Float32Array;
}

export interface AskPrepRecolorResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'prepare-recolor';
  readonly result: AskPrepRecolorResult | null;
}

export interface AskPrepPickPersonClothingResult {
  readonly clothingMask: Float32Array | null;
  readonly skinHairExclude: Uint8Array | null;
  readonly sampleWidth: number;
  readonly sampleHeight: number;
}

export interface AskPrepPickPersonClothingResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'pick-person-clothing';
  readonly result: AskPrepPickPersonClothingResult | null;
}

export interface AskPrepPersonHairMaskResult {
  readonly alpha8: Uint8Array;
  readonly digest: string;
  readonly flippedFloatMask: Float32Array;
}

export interface AskPrepPersonHairMaskResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'person-hair-mask';
  readonly result: AskPrepPersonHairMaskResult | null;
}

export interface AskPrepSetTileRenderResponse {
  readonly id: number;
  readonly ok: true;
  readonly kind: 'set-tile-render';
  readonly result: AskSetTileRenderOutput;
}

export interface AskPrepErrorResponse {
  readonly id: number;
  readonly ok: false;
  readonly error: string;
}

export type AskPreparationWorkerResponse =
  | AskPrepPhotoStatisticsResponse
  | AskPrepSha256Response
  | AskPrepExpandMaskResponse
  | AskPrepDigestMaskResponse
  | AskPrepRecolorResponse
  | AskPrepPickPersonClothingResponse
  | AskPrepPersonHairMaskResponse
  | AskPrepSetTileAnalyzeResponse
  | AskPrepSetTileRenderResponse
  | Readonly<{ id: number; ok: true; kind: 'mark-removal'; patch: MarkRemovalPatch | null }>
  | AskPrepErrorResponse;

const ALPHA8_TO_UNIT_FLOAT = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  ALPHA8_TO_UNIT_FLOAT[i] = i / 255;
}

function hexDigest(buffer: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.length !== 32) return null;
  let hex = '';
  for (let i = 0; i < 32; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export async function computeRawSha256Hex(bytes: Uint8Array): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof subtle.digest === 'function') {
      const view = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes
        : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const result = await subtle.digest('SHA-256', view as BufferSource);
      const hex = hexDigest(result);
      if (hex) return hex;
    }
  } catch {
    // Fall back to the deterministic incremental SHA-256 implementation below.
  }
  const sha = createCreativePartnerRawSha256V1(Math.max(bytes.byteLength, 1));
  return sha.update(bytes) ? sha.finish() : null;
}

export function checkAlpha8Support(alpha8: Uint8Array): boolean {
  let hasEdited = false;
  let hasProtected = false;
  for (let i = 0; i < alpha8.length; i += 1) {
    if (alpha8[i]! > 0) hasEdited = true;
    else hasProtected = true;
    if (hasEdited && hasProtected) return true;
  }
  return false;
}

export function buildFlippedFloatMaskFromAlpha8(
  alpha8: Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      out[dstRow + x] = ALPHA8_TO_UNIT_FLOAT[alpha8[srcRow + x]!]!;
    }
  }
  return out;
}

export function expandDigestAndBuildMaskSync(
  request: Omit<AskPrepExpandMaskRequest, 'id' | 'kind'>,
): Omit<AskPrepExpandMaskResponse, 'id' | 'ok' | 'kind'> {
  const { workingAlpha, workingWidth, workingHeight, width, height, complement, buildFlippedFloatMask } = request;
  const total = width * height;
  const alpha8 = new Uint8Array(total);

  if (workingWidth === width && workingHeight === height) {
    if (complement) {
      for (let i = 0; i < total; i += 1) alpha8[i] = 255 - workingAlpha[i]!;
    } else {
      alpha8.set(workingAlpha);
    }
  } else {
    const xMap = new Int32Array(width);
    for (let x = 0; x < width; x += 1) {
      xMap[x] = Math.min(workingWidth - 1, Math.floor((x * workingWidth) / width));
    }
    let prevSrcY = -1;
    let prevDstRow = 0;
    for (let y = 0; y < height; y += 1) {
      const srcY = Math.min(workingHeight - 1, Math.floor((y * workingHeight) / height));
      const dstRow = y * width;
      if (srcY === prevSrcY) {
        alpha8.copyWithin(dstRow, prevDstRow, prevDstRow + width);
        continue;
      }
      const srcRow = srcY * workingWidth;
      if (complement) {
        for (let x = 0; x < width; x += 1) {
          alpha8[dstRow + x] = 255 - workingAlpha[srcRow + xMap[x]!]!;
        }
      } else {
        for (let x = 0; x < width; x += 1) {
          alpha8[dstRow + x] = workingAlpha[srcRow + xMap[x]!]!;
        }
      }
      prevSrcY = srcY;
      prevDstRow = dstRow;
    }
  }

  const admitted = checkAlpha8Support(alpha8);
  const digest = admitted ? reviewedSelectionAlpha8DigestV1(width, height, alpha8) : null;
  let flippedFloatMask: Float32Array | null = null;
  if (buildFlippedFloatMask && admitted && digest !== null) {
    if (workingWidth !== width || workingHeight !== height) {
      flippedFloatMask = new Float32Array(total);
      let prevSrcY = -1;
      let prevDstRow = 0;
      for (let fy = 0; fy < height; fy += 1) {
        const docY = height - 1 - fy;
        const srcY = Math.min(workingHeight - 1, Math.floor((docY * workingHeight) / height));
        const dstRow = fy * width;
        if (srcY === prevSrcY) {
          flippedFloatMask.copyWithin(dstRow, prevDstRow, prevDstRow + width);
          continue;
        }
        const docRow = docY * width;
        for (let x = 0; x < width; x += 1) {
          flippedFloatMask[dstRow + x] = ALPHA8_TO_UNIT_FLOAT[alpha8[docRow + x]!]!;
        }
        prevSrcY = srcY;
        prevDstRow = dstRow;
      }
    } else {
      flippedFloatMask = buildFlippedFloatMaskFromAlpha8(alpha8, width, height);
    }
  }

  return { alpha8, digest, admitted, flippedFloatMask };
}

export async function executeAskPreparationRequest(
  request: AskPreparationWorkerRequest,
): Promise<{ readonly response: AskPreparationWorkerResponse; readonly transfer: Transferable[] }> {
  try {
    if (request.kind === 'prepare-recolor') {
      const { prepareSubjectRecolor } = await import('@/lib/automation/agent/creativePartner/regions/subjectRecolor');
      const { sample, subject, recolor, marked, personEvidence } = request;
      let effectiveSubject = subject;
      let personGuard: { readonly clampGuard: Uint8Array; readonly allowMultiHue: boolean } | undefined;
      if (personEvidence?.hasPerson) {
        const [{ cutRecolorMaskForPerson }, { refineSubjectCutout }] = await Promise.all([
          import('@/lib/automation/agent/creativePartner/regions/personRecolorParts'),
          import('@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement'),
        ]);
        const cut = cutRecolorMaskForPerson({
          sample,
          subjectAlpha8: marked ? subject : (recolor.personTarget ? null : subject),
          target: recolor.personTarget ?? 'clothes',
          garmentRegion: recolor.personGarmentRegion,
          evidence: personEvidence,
          refineEdge: refineSubjectCutout,
        });
        if (cut) {
          effectiveSubject = cut.scopedSubject;
          personGuard = { clampGuard: cut.clampGuard, allowMultiHue: cut.allowMultiHue };
        } else if (recolor.personTarget) {
          return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
        }
      }
      const prepared = prepareSubjectRecolor(
        recolor, sample, effectiveSubject, new AbortController().signal,
        marked || Boolean(recolor.personTarget && personGuard),
        personGuard,
      );
      if (!prepared || !checkAlpha8Support(prepared.alpha8)) {
        return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
      }
      const { alpha8 } = prepared;
      const digest = reviewedSelectionAlpha8DigestV1(sample.width, sample.height, alpha8);
      if (digest === null) {
        return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
      }
      const flippedFloatMask = buildFlippedFloatMaskFromAlpha8(alpha8, sample.width, sample.height);
      const transfer: Transferable[] = [flippedFloatMask.buffer];
      if (alpha8.buffer instanceof ArrayBuffer) transfer.push(alpha8.buffer);
      return { response: { id: request.id, ok: true, kind: request.kind, result: { ...prepared, digest, flippedFloatMask } }, transfer };
    }
    if (request.kind === 'pick-person-clothing') {
      if (!request.evidence.hasPerson) {
        return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
      }
      const [{ pickClickedPersonClothingOrExclude }, { refineSubjectCutout }] = await Promise.all([
        import('@/lib/automation/agent/creativePartner/regions/personRecolorParts'),
        import('@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement'),
      ]);
      const { sample, docWidth, docHeight, docX, docY, evidence } = request;
      const outcome = pickClickedPersonClothingOrExclude({
        sample, docWidth, docHeight, docX, docY, evidence, refineEdge: refineSubjectCutout,
      });
      if (!outcome) {
        return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
      }
      const transfer: Transferable[] = [];
      if (outcome.clothingMask?.buffer instanceof ArrayBuffer) transfer.push(outcome.clothingMask.buffer);
      if (outcome.skinHairExclude?.buffer instanceof ArrayBuffer) transfer.push(outcome.skinHairExclude.buffer);
      return {
        response: {
          id: request.id, ok: true, kind: request.kind,
          result: { ...outcome, sampleWidth: sample.width, sampleHeight: sample.height },
        },
        transfer,
      };
    }
    if (request.kind === 'person-hair-mask') {
      if (!request.evidence.hasPerson) {
        return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
      }
      const [{ buildRefinedPersonMasks }, { refineSubjectCutout }] = await Promise.all([
        import('@/lib/automation/agent/creativePartner/regions/personRecolorParts'),
        import('@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement'),
      ]);
      const { sample, evidence } = request;
      const { hairMask: alpha8 } = buildRefinedPersonMasks(sample, evidence, refineSubjectCutout, 'hair', false);
      let covered = 0;
      for (let i = 0; i < alpha8.length; i += 1) if (alpha8[i]! >= 64) covered += 1;
      if (covered < 16 || !checkAlpha8Support(alpha8)) {
        return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
      }
      const digest = reviewedSelectionAlpha8DigestV1(sample.width, sample.height, alpha8);
      if (digest === null) {
        return { response: { id: request.id, ok: true, kind: request.kind, result: null }, transfer: [] };
      }
      const flippedFloatMask = buildFlippedFloatMaskFromAlpha8(alpha8, sample.width, sample.height);
      const transfer: Transferable[] = [flippedFloatMask.buffer];
      if (alpha8.buffer instanceof ArrayBuffer) transfer.push(alpha8.buffer);
      return { response: { id: request.id, ok: true, kind: request.kind, result: { alpha8, digest, flippedFloatMask } }, transfer };
    }
    if (request.kind === 'mark-removal') {
      const { prepareMarkRemovalPatch } = await import('@/lib/automation/agent/creativePartner/markRemovalPatch');
      const patch = prepareMarkRemovalPatch(request.source, request.target, request.markedArea ?? null);
      const transfer: Transferable[] = patch ? [patch.rgba.buffer, patch.core.buffer].filter(buffer => buffer instanceof ArrayBuffer) : [];
      return { response: { id: request.id, ok: true, kind: request.kind, patch }, transfer };
    }

    if (request.kind === 'photo-statistics') {
      const dimensions = { width: request.width, height: request.height };
      const whole = analysePhotoStatistics(request.rgba, undefined, dimensions);
      const selection = request.selectionCoverage
        ? analysePhotoStatistics(request.rgba, request.selectionCoverage)
        : null;
      let lightReference: LightBackgroundReference | null = null;
      let lightMask: LightBackgroundMask | null = null;
      if (request.includeLightBackground) {
        const sample = { width: request.width, height: request.height, data: request.rgba };
        lightReference = analyseLightBackground(sample);
        if (lightReference) {
          lightMask = lightBackgroundLookMaskV1(sample, lightReference, request.cachedLightMask ?? null);
        }
      }
      const transfer: Transferable[] = [];
      if (lightMask && lightMask.alpha.buffer instanceof ArrayBuffer) {
        transfer.push(lightMask.alpha.buffer);
      }
      return {
        response: {
          id: request.id,
          ok: true,
          kind: 'photo-statistics',
          whole,
          selection,
          lightReference,
          lightMask,
        },
        transfer,
      };
    }

    if (request.kind === 'sha256-raw') {
      const digest = await computeRawSha256Hex(request.bytes);
      return {
        response: { id: request.id, ok: true, kind: 'sha256-raw', digest },
        transfer: [],
      };
    }

    if (request.kind === 'expand-and-digest-mask') {
      const built = expandDigestAndBuildMaskSync(request);
      const transfer: Transferable[] = [];
      if (built.alpha8.buffer instanceof ArrayBuffer) transfer.push(built.alpha8.buffer);
      if (built.flippedFloatMask && built.flippedFloatMask.buffer instanceof ArrayBuffer) {
        transfer.push(built.flippedFloatMask.buffer);
      }
      return {
        response: {
          id: request.id,
          ok: true,
          kind: 'expand-and-digest-mask',
          ...built,
        },
        transfer,
      };
    }

    if (request.kind === 'digest-and-float-mask') {
      const admitted = checkAlpha8Support(request.alpha8);
      const digest = admitted ? reviewedSelectionAlpha8DigestV1(request.width, request.height, request.alpha8) : null;
      const flippedFloatMask = request.buildFlippedFloatMask && admitted && digest !== null
        ? buildFlippedFloatMaskFromAlpha8(request.alpha8, request.width, request.height)
        : null;
      const transfer: Transferable[] = [];
      if (request.transferAlpha8 && request.alpha8.buffer instanceof ArrayBuffer) {
        transfer.push(request.alpha8.buffer);
      }
      if (flippedFloatMask && flippedFloatMask.buffer instanceof ArrayBuffer) {
        transfer.push(flippedFloatMask.buffer);
      }
      return {
        response: {
          id: request.id,
          ok: true,
          kind: 'digest-and-float-mask',
          alpha8: request.alpha8,
          digest,
          admitted,
          flippedFloatMask,
        },
        transfer,
      };
    }

    if (request.kind === 'set-tile-analyze') {
      const { analyzeSetTileInWorker } = await import('./askSetWorkerOps');
      const result = await analyzeSetTileInWorker(request.payload);
      const transfer: Transferable[] = [];
      if (result.beforePng.buffer instanceof ArrayBuffer) {
        transfer.push(result.beforePng.buffer);
      }
      if (result.statsRgba.buffer instanceof ArrayBuffer && result.statsRgba !== request.payload.rgba) {
        transfer.push(result.statsRgba.buffer);
      }
      return {
        response: {
          id: request.id,
          ok: true,
          kind: 'set-tile-analyze',
          result,
        },
        transfer,
      };
    }

    if (request.kind === 'set-tile-render') {
      const { renderSetTilePreviewInWorker } = await import('./askSetWorkerOps');
      const result = await renderSetTilePreviewInWorker(request.payload);
      const transfer: Transferable[] = [];
      if (result.afterPng.buffer instanceof ArrayBuffer) {
        transfer.push(result.afterPng.buffer);
      }
      return {
        response: {
          id: request.id,
          ok: true,
          kind: 'set-tile-render',
          result,
        },
        transfer,
      };
    }

    return {
      response: { id: -1, ok: false, error: 'Unsupported preparation request.' },
      transfer: [],
    };
  } catch (error) {
    return {
      response: {
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      transfer: [],
    };
  }
}
