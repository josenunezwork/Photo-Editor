/**
 * Off-main-thread measurement and white-backdrop product mask worker for quick photo edits so
 * 24 MP photos never stall the UI thread.
 */
import {
  analyseLightBackground,
  type LightBackgroundMask,
  type LightBackgroundReference,
} from '@/lib/automation/agent/creativePartner/lightBackground';
import {
  expandLightBackgroundMask,
  lightBackgroundLookMaskV1,
} from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { analyseLookPhoto } from '@/lib/automation/agent/creativePartner/lookPhotoAnalysis';
import {
  analysePhotoStatistics,
  type PhotoStatistics,
} from '@/lib/automation/agent/creativePartner/photoStatistics';

export type QuickPhotoEditWorkerRequest =
  | Readonly<{
    id: number;
    kind: 'analyse';
    width: number;
    height: number;
    rgba: Uint8Array;
    selectionCoverage: Uint8Array | null;
  }>
  | Readonly<{
    id: number;
    kind: 'product-mask';
    sampleWidth: number;
    sampleHeight: number;
    sampleRgba: Uint8Array | null;
    fallbackMask: LightBackgroundMask | null;
    targetWidth: number;
    targetHeight: number;
  }>;

export type QuickPhotoEditWorkerResponse =
  | Readonly<{
    id: number;
    kind: 'analyse';
    stats: PhotoStatistics | null;
    lightReference: LightBackgroundReference | null;
    lightMask: LightBackgroundMask | null;
  }>
  | Readonly<{
    id: number;
    kind: 'product-mask';
    alpha8: Uint8Array | null;
    hasForeground: boolean;
    admitted: boolean;
  }>;

function ownedBuffer(bytes: Uint8Array | null | undefined): Transferable[] {
  return bytes && bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? [bytes.buffer]
    : [];
}

export function runQuickPhotoEditWorkerTask(
  request: QuickPhotoEditWorkerRequest,
): { readonly response: QuickPhotoEditWorkerResponse; readonly transfer: Transferable[] } {
  if (request.kind === 'analyse') {
    const sample = { width: request.width, height: request.height, data: request.rgba };
    if (request.selectionCoverage) {
      return {
        response: { id: request.id, kind: 'analyse', stats: analysePhotoStatistics(request.rgba, request.selectionCoverage), lightReference: null, lightMask: null },
        transfer: [],
      };
    }
    const raw = analysePhotoStatistics(request.rgba, undefined, { width: request.width, height: request.height });
    const lightReference = analyseLightBackground(sample);
    const lightMask = lightReference ? lightBackgroundLookMaskV1(sample, lightReference, null) : null;
    return {
      response: { id: request.id, kind: 'analyse', stats: analyseLookPhoto(sample, raw, lightMask), lightReference, lightMask },
      transfer: ownedBuffer(lightMask?.alpha),
    };
  }

  let workingMask: LightBackgroundMask | null = request.fallbackMask;
  if (request.sampleRgba) {
    const sample = { width: request.sampleWidth, height: request.sampleHeight, data: request.sampleRgba };
    const reference = analyseLightBackground(sample);
    if (reference) workingMask = lightBackgroundLookMaskV1(sample, reference, null);
  }
  if (!workingMask) {
    return { response: { id: request.id, kind: 'product-mask', alpha8: null, hasForeground: true, admitted: false }, transfer: [] };
  }

  const alpha8 = expandLightBackgroundMask(workingMask, request.targetWidth, request.targetHeight);
  let hasForeground = false;
  let hasBackground = false;
  for (let i = 0; i < alpha8.length && !(hasForeground && hasBackground); i += 1) {
    if (alpha8[i]! > 0) hasForeground = true;
    else hasBackground = true;
  }
  const admitted = hasForeground && hasBackground;
  return {
    response: { id: request.id, kind: 'product-mask', alpha8: admitted ? alpha8 : null, hasForeground, admitted },
    transfer: admitted ? ownedBuffer(alpha8) : [],
  };
}

// Guard strictly on WorkerGlobalScope so importing the fallback helper on the main thread never overwrites window.onmessage.
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  const scope = self as unknown as {
    onmessage: ((event: MessageEvent<QuickPhotoEditWorkerRequest>) => void) | null;
    postMessage: (msg: QuickPhotoEditWorkerResponse, transfer?: Transferable[]) => void;
  };
  scope.onmessage = (event) => {
    const { response, transfer } = runQuickPhotoEditWorkerTask(event.data);
    scope.postMessage(response, transfer);
  };
}
