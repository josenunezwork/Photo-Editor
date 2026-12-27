import type { AskSetFrame, cutAskSetFrame } from './askSetFrame';
import type { PeoplePhoto, PersonPieces, PersonView, PersonWish } from '@/lib/automation/agent/creativePartner/regions/personPieces';
import { shouldYieldAskSlice, yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import type { LightBackgroundMask, LightBackgroundReference } from '@/lib/automation/agent/creativePartner/lightBackground';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { MarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import type { BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import {
  checkAlpha8Support,
  computeRawSha256Hex,
  executeAskPreparationRequest,
  type AskPrepDigestMaskResponse,
  type AskPrepExpandMaskResponse,
  type AskPrepPhotoStatisticsResponse,
  type AskPrepRecolorRequest,
  type AskPrepRecolorResult,
  type AskPrepResolveObjectCutoutResponse,
  type AskPrepSetTileAnalyzeResponse,
  type AskPrepSetTileRenderResponse,
  type AskPrepSha256Response,
  type AskPreparationWorkerRequest,
  type AskPreparationWorkerResponse,
} from './askPreparationWorkerProtocol';
import type {
  AskSetTileAnalyzeInput,
  AskSetTileAnalyzeOutput,
  AskSetTileRenderInput,
  AskSetTileRenderOutput,
} from './askSetWorkerOps';
import type {
  AskObjectCutoutResolveInput,
  AskObjectCutoutResolveResult,
} from './creativePartnerCutoutChoice';

export interface AskPreparationWorkerLike {
  onmessage: ((event: MessageEvent<AskPreparationWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: AskPreparationWorkerRequest): void;
  postMessage(message: AskPreparationWorkerRequest, transfer: Transferable[]): void;
  terminate: () => void;
}

export type AskPreparationWorkerFactory = () => Promise<AskPreparationWorkerLike> | AskPreparationWorkerLike;

const ALPHA8_TO_UNIT_FLOAT = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  ALPHA8_TO_UNIT_FLOAT[i] = i / 255;
}

export function askPreparationWorkerAvailable(): boolean {
  return typeof Worker !== 'undefined';
}

/** Runs `work(start, end)` across `[0, total)` in bounded chunks, yielding whenever input is due. */
async function runChunkedAskRange(
  total: number,
  chunkSize: number,
  work: (start: number, end: number) => void,
  options?: { readonly signal?: AbortSignal },
): Promise<boolean> {
  if (options?.signal?.aborted) return false;
  const step = Math.max(1, Math.trunc(chunkSize));
  let sliceStart = performance.now();
  for (let start = 0; start < total; start += step) {
    if (options?.signal?.aborted) return false;
    const end = Math.min(total, start + step);
    work(start, end);
    if (end < total && shouldYieldAskSlice(sliceStart)) {
      const ok = await yieldToAskInput(options?.signal);
      if (!ok) return false;
      sliceStart = performance.now();
    }
  }
  return !options?.signal?.aborted;
}

async function chunkedAlpha8Digest(
  width: number,
  height: number,
  alpha8: Uint8Array,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  if (alpha8.length !== width * height) return null;
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  const completed = await runChunkedAskRange(
    alpha8.length,
    262_144,
    (start, end) => {
      for (let i = start; i < end; i += 1) {
        const byte = alpha8[i]!;
        first = Math.imul(first ^ byte, 0x01000193);
        second = Math.imul(second ^ byte, 0x85ebca6b);
      }
    },
    { signal },
  );
  if (!completed) return null;
  // An identifier, not copy: the ASCII x is part of the mask digest format.
  return `a8:${[width, height].join('x')}:${alpha8.length}:${first >>> 0}:${second >>> 0}`;
}

async function chunkedFlippedFloatMask(
  alpha8: Uint8Array,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<Float32Array | null> {
  const out = new Float32Array(width * height);
  const rowsPerChunk = Math.max(1, Math.floor(262_144 / Math.max(1, width)));
  const completed = await runChunkedAskRange(
    height,
    rowsPerChunk,
    (startRow, endRow) => {
      for (let y = startRow; y < endRow; y += 1) {
        const srcRow = (height - 1 - y) * width;
        const dstRow = y * width;
        for (let x = 0; x < width; x += 1) {
          out[dstRow + x] = ALPHA8_TO_UNIT_FLOAT[alpha8[srcRow + x]!]!;
        }
      }
    },
    { signal },
  );
  return completed ? out : null;
}

async function fallbackExpandAndDigestMask(
  input: Readonly<{
    workingAlpha: Uint8Array;
    workingWidth: number;
    workingHeight: number;
    width: number;
    height: number;
    complement: boolean;
    buildFlippedFloatMask: boolean;
    signal?: AbortSignal;
  }>,
): Promise<Omit<AskPrepExpandMaskResponse, 'id' | 'ok' | 'kind'> | null> {
  const { workingAlpha, workingWidth, workingHeight, width, height, complement, buildFlippedFloatMask, signal } = input;
  if (signal?.aborted) return null;
  const total = width * height;
  const alpha8 = new Uint8Array(total);
  const xMap = new Int32Array(width);
  for (let x = 0; x < width; x += 1) {
    xMap[x] = Math.min(workingWidth - 1, Math.floor((x * workingWidth) / width));
  }
  let prevSrcY = -1;
  let prevDstRow = 0;
  const rowsPerChunk = Math.max(1, Math.floor(262_144 / Math.max(1, width)));
  const expanded = await runChunkedAskRange(
    height,
    rowsPerChunk,
    (startRow, endRow) => {
      for (let y = startRow; y < endRow; y += 1) {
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
    },
    { signal },
  );
  if (!expanded) return null;
  const admitted = checkAlpha8Support(alpha8);
  const digest = admitted ? await chunkedAlpha8Digest(width, height, alpha8, signal) : null;
  if (signal?.aborted) return null;
  const flippedFloatMask = buildFlippedFloatMask && admitted && digest !== null
    ? await chunkedFlippedFloatMask(alpha8, width, height, signal)
    : null;
  if (signal?.aborted) return null;
  return { alpha8, digest, admitted, flippedFloatMask };
}

export interface AskPhotoStatisticsWorkerResult {
  readonly whole: PhotoStatistics | null;
  readonly selection: PhotoStatistics | null;
  readonly lightReference: LightBackgroundReference | null;
  readonly lightMask: LightBackgroundMask | null;
}

export interface AskExpandMaskWorkerResult {
  readonly alpha8: Uint8Array;
  readonly digest: string | null;
  readonly admitted: boolean;
  readonly flippedFloatMask: Float32Array | null;
}

export interface AskDigestMaskWorkerResult {
  readonly alpha8: Uint8Array;
  readonly digest: string | null;
  readonly admitted: boolean;
  readonly flippedFloatMask: Float32Array | null;
}

export function createAskPreparationWorkerClient(customFactory?: AskPreparationWorkerFactory) {
  let workerPromise: Promise<AskPreparationWorkerLike | null> | null = null;
  let nextId = 1;
  const pending = new Map<
    number,
    {
      readonly resolve: (value: AskPreparationWorkerResponse | null) => void;
      readonly cleanupAbort: () => void;
    }
  >();

  const resetWorker = (worker?: AskPreparationWorkerLike | null) => {
    workerPromise = null;
    try {
      worker?.terminate();
    } catch {
      // Termination after an error is best-effort cleanup.
    }
    for (const [, entry] of pending) {
      entry.cleanupAbort();
      entry.resolve(null);
    }
    pending.clear();
  };

  const ensureWorker = (): Promise<AskPreparationWorkerLike | null> => {
    if (!customFactory && !askPreparationWorkerAvailable()) {
      return Promise.resolve(null);
    }
    if (workerPromise) return workerPromise;
    const nextPromise = (async (): Promise<AskPreparationWorkerLike | null> => {
      try {
        const instance: AskPreparationWorkerLike = customFactory
          ? await customFactory()
          : (await import('./askPreparationWorkerFactory')).createAskPreparationWorker();
        instance.onmessage = (event: MessageEvent<AskPreparationWorkerResponse>) => {
          const msg = event.data;
          if (!msg || typeof msg.id !== 'number') return;
          const entry = pending.get(msg.id);
          if (!entry) return;
          pending.delete(msg.id);
          entry.cleanupAbort();
          entry.resolve(msg);
        };
        instance.onerror = () => {
          resetWorker(instance);
        };
        return instance;
      } catch {
        workerPromise = null;
        return null;
      }
    })();
    workerPromise = nextPromise;
    return nextPromise;
  };

  async function callWorker(
    build: (id: number) => { readonly request: AskPreparationWorkerRequest; readonly transfer?: Transferable[] },
    signal?: AbortSignal,
  ): Promise<AskPreparationWorkerResponse | null> {
    if (signal?.aborted) return null;
    const worker = await ensureWorker();
    if (!worker || signal?.aborted) return null;
    const id = nextId++;
    const { request, transfer } = build(id);
    return new Promise<AskPreparationWorkerResponse | null>(resolve => {
      const onAbort = () => {
        const active = pending.get(id);
        if (!active) return;
        pending.delete(id);
        resolve(null);
      };
      const cleanupAbort = () => {
        signal?.removeEventListener('abort', onAbort);
      };
      if (signal) {
        if (signal.aborted) {
          resolve(null);
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      pending.set(id, { resolve, cleanupAbort });
      try {
        if (transfer && transfer.length > 0) {
          worker.postMessage(request, transfer);
        } else {
          worker.postMessage(request);
        }
      } catch {
        pending.delete(id);
        cleanupAbort();
        resolve(null);
      }
    });
  }

  return {
    /** Copies the photo to the worker: the caller goes on to paint it. */
    async cutPersonPiece(photo: PeoplePhoto, view: PersonView, wish: PersonWish, signal: AbortSignal): Promise<PersonPieces | null> {
      const request = (id: number): AskPreparationWorkerRequest => ({ id, kind: 'person-piece', photo, view, wish });
      const made = await callWorker(id => ({ request: request(id) }), signal);
      if (signal.aborted) return null;
      const response = made ?? (await executeAskPreparationRequest(request(0))).response;
      return response.ok && response.kind === 'person-piece' ? response.pieces : null;
    },

    async prepareRecolor(
      recolor: AskPrepRecolorRequest['recolor'],
      sample: AskPrepRecolorRequest['sample'],
      subject: Uint8Array,
      signal: AbortSignal,
      marked: boolean,
      person: AskPrepRecolorRequest['person'] = null,
    ): Promise<AskPrepRecolorResult | null> {
      const request = (id: number): AskPrepRecolorRequest => ({ id, kind: 'prepare-recolor', recolor, sample, subject, marked, person });
      // The caller owns the readback and matte. Transfer both to avoid full-size copies before inference.
      const transfer: Transferable[] = [];
      for (const bytes of [sample.data, subject]) {
        const buffer = bytes.buffer;
        if (buffer instanceof ArrayBuffer && bytes.byteLength === buffer.byteLength && !transfer.includes(buffer)) {
          transfer.push(buffer);
        }
      }
      const workerResult = await callWorker(id => ({ request: request(id), transfer }), signal);
      if (signal.aborted) return null;
      if (workerResult) return workerResult.ok && workerResult.kind === 'prepare-recolor' ? workerResult.result : null;
      if (sample.data.length === 0 || subject.length === 0 || !await yieldToAskInput(signal, { background: true })) return null;
      const { response } = await executeAskPreparationRequest(request(0));
      return !signal.aborted && response.ok && response.kind === 'prepare-recolor' ? response.result : null;
    },

    async prepareMarkRemoval(source: BrandMarkRaster, target: MarkRemovalRequest, signal: AbortSignal, markedArea: Uint8Array | null = null) {
      // Like the source pixels, the marked area is transferred: callers build both for this one request.
      const response = await callWorker(id => ({
        request: { id, kind: 'mark-removal', source, target, markedArea },
        transfer: [source.rgba.buffer, markedArea?.buffer].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer),
      }), signal);
      return response?.ok && response.kind === 'mark-removal' ? response.patch : undefined;
    },
    async analysePhotoStatistics(input: Readonly<{
      width: number;
      height: number;
      rgba: Uint8Array;
      selectionCoverage?: Uint8Array | null;
      includeLightBackground?: boolean;
      cachedLightMask?: LightBackgroundMask | null;
      signal?: AbortSignal;
    }>): Promise<AskPhotoStatisticsWorkerResult | null> {
      if (input.signal?.aborted) return null;
      const response = await callWorker(
        id => ({
          request: {
            id,
            kind: 'photo-statistics',
            width: input.width,
            height: input.height,
            rgba: input.rgba,
            selectionCoverage: input.selectionCoverage ?? null,
            includeLightBackground: input.includeLightBackground === true,
            cachedLightMask: input.cachedLightMask ?? null,
          },
        }),
        input.signal,
      );
      if (response) {
        if (!response.ok || response.kind !== 'photo-statistics') return null;
        const typed = response as AskPrepPhotoStatisticsResponse;
        return {
          whole: typed.whole,
          selection: typed.selection,
          lightReference: typed.lightReference,
          lightMask: typed.lightMask,
        };
      }
      if (input.signal?.aborted) return null;
      const ok = await yieldToAskInput(input.signal, { background: true });
      if (!ok) return null;
      const fallback = await executeAskPreparationRequest({
        id: 0,
        kind: 'photo-statistics',
        width: input.width,
        height: input.height,
        rgba: input.rgba,
        selectionCoverage: input.selectionCoverage ?? null,
        includeLightBackground: input.includeLightBackground === true,
        cachedLightMask: input.cachedLightMask ?? null,
      });
      if (!fallback.response.ok || fallback.response.kind !== 'photo-statistics') return null;
      return {
        whole: fallback.response.whole,
        selection: fallback.response.selection,
        lightReference: fallback.response.lightReference,
        lightMask: fallback.response.lightMask,
      };
    },

    async sha256Raw(bytes: Uint8Array, signal?: AbortSignal): Promise<string | null> {
      if (signal?.aborted) return null;
      const response = await callWorker(
        id => ({
          request: { id, kind: 'sha256-raw', bytes },
        }),
        signal,
      );
      if (response) {
        if (!response.ok || response.kind !== 'sha256-raw') return null;
        return (response as AskPrepSha256Response).digest;
      }
      if (signal?.aborted) return null;
      return computeRawSha256Hex(bytes);
    },

    async expandAndDigestMask(input: Readonly<{
      workingAlpha: Uint8Array;
      workingWidth: number;
      workingHeight: number;
      width: number;
      height: number;
      complement: boolean;
      buildFlippedFloatMask: boolean;
      signal?: AbortSignal;
    }>): Promise<AskExpandMaskWorkerResult | null> {
      if (input.signal?.aborted) return null;
      const response = await callWorker(
        id => ({
          request: {
            id,
            kind: 'expand-and-digest-mask',
            workingAlpha: input.workingAlpha,
            workingWidth: input.workingWidth,
            workingHeight: input.workingHeight,
            width: input.width,
            height: input.height,
            complement: input.complement,
            buildFlippedFloatMask: input.buildFlippedFloatMask,
          },
        }),
        input.signal,
      );
      if (response) {
        if (!response.ok || response.kind !== 'expand-and-digest-mask') return null;
        const typed = response as AskPrepExpandMaskResponse;
        return {
          alpha8: typed.alpha8,
          digest: typed.digest,
          admitted: typed.admitted,
          flippedFloatMask: typed.flippedFloatMask,
        };
      }
      if (input.signal?.aborted) return null;
      return fallbackExpandAndDigestMask(input);
    },

    async digestAndFloatMask(input: Readonly<{
      alpha8: Uint8Array;
      width: number;
      height: number;
      buildFlippedFloatMask: boolean;
      transferAlpha8?: boolean;
      signal?: AbortSignal;
    }>): Promise<AskDigestMaskWorkerResult | null> {
      if (input.signal?.aborted) return null;
      const canTransfer = input.transferAlpha8 === true
        && input.alpha8.buffer instanceof ArrayBuffer
        && input.alpha8.byteOffset === 0
        && input.alpha8.byteLength === input.alpha8.buffer.byteLength;
      const response = await callWorker(
        id => ({
          request: {
            id,
            kind: 'digest-and-float-mask',
            alpha8: input.alpha8,
            width: input.width,
            height: input.height,
            buildFlippedFloatMask: input.buildFlippedFloatMask,
            transferAlpha8: canTransfer,
          },
          transfer: canTransfer ? [input.alpha8.buffer] : undefined,
        }),
        input.signal,
      );
      if (response) {
        if (!response.ok || response.kind !== 'digest-and-float-mask') return null;
        const typed = response as AskPrepDigestMaskResponse;
        return {
          alpha8: typed.alpha8,
          digest: typed.digest,
          admitted: typed.admitted,
          flippedFloatMask: typed.flippedFloatMask,
        };
      }
      if (input.signal?.aborted) return null;
      const admitted = checkAlpha8Support(input.alpha8);
      const digest = admitted
        ? await chunkedAlpha8Digest(input.width, input.height, input.alpha8, input.signal)
        : null;
      if (input.signal?.aborted) return null;
      const flippedFloatMask = input.buildFlippedFloatMask && admitted && digest !== null
        ? await chunkedFlippedFloatMask(input.alpha8, input.width, input.height, input.signal)
        : null;
      if (input.signal?.aborted) return null;
      return { alpha8: input.alpha8, digest, admitted, flippedFloatMask };
    },

    async analyzeSetTile(
      payload: AskSetTileAnalyzeInput,
      signal?: AbortSignal,
    ): Promise<AskSetTileAnalyzeOutput | null> {
      if (signal?.aborted) return null;
      const response = await callWorker(
        id => ({ request: { id, kind: 'set-tile-analyze', payload } }),
        signal,
      );
      if (response) {
        if (!response.ok || response.kind !== 'set-tile-analyze') return null;
        return (response as AskPrepSetTileAnalyzeResponse).result;
      }
      if (signal?.aborted) return null;
      const ok = await yieldToAskInput(signal, { background: true });
      if (!ok) return null;
      const fallback = await executeAskPreparationRequest({ id: 0, kind: 'set-tile-analyze', payload });
      if (!fallback.response.ok || fallback.response.kind !== 'set-tile-analyze') return null;
      return fallback.response.result;
    },

    async renderSetTilePreview(
      payload: AskSetTileRenderInput,
      signal?: AbortSignal,
    ): Promise<AskSetTileRenderOutput | null> {
      if (signal?.aborted) return null;
      const response = await callWorker(
        id => ({ request: { id, kind: 'set-tile-render', payload } }),
        signal,
      );
      if (response) {
        if (!response.ok || response.kind !== 'set-tile-render') return null;
        return (response as AskPrepSetTileRenderResponse).result;
      }
      if (signal?.aborted) return null;
      const ok = await yieldToAskInput(signal, { background: true });
      if (!ok) return null;
      const fallback = await executeAskPreparationRequest({ id: 0, kind: 'set-tile-render', payload });
      if (!fallback.response.ok || fallback.response.kind !== 'set-tile-render') return null;
      return fallback.response.result;
    },

    /** The photo in its frame, or null without a worker. The pixels are handed over: `rgba` is empty after a call that reached one. */
    async cutSetFrame(rgba: Uint8Array, size: { readonly width: number; readonly height: number }, frame: AskSetFrame): Promise<ReturnType<typeof cutAskSetFrame> | null> {
      const whole = rgba.buffer instanceof ArrayBuffer && rgba.byteLength === rgba.buffer.byteLength ? rgba.buffer : null;
      const response = await callWorker(id => ({ request: { id, kind: 'set-frame', rgba, size, frame }, transfer: whole ? [whole] : undefined }));
      if (response && !response.ok) throw new Error(response.error);
      return response?.ok && response.kind === 'set-frame' ? response.cut : null;
    },

    async resolveAskObjectCutout(
      payload: AskObjectCutoutResolveInput,
      signal?: AbortSignal,
    ): Promise<AskObjectCutoutResolveResult | null> {
      if (signal?.aborted) return null;
      const canTransfer = payload.finderAlpha.buffer instanceof ArrayBuffer
        && payload.finderAlpha.byteOffset === 0
        && payload.finderAlpha.byteLength === payload.finderAlpha.buffer.byteLength;
      const response = await callWorker(
        id => ({
          request: { id, kind: 'resolve-ask-object-cutout', payload },
          transfer: canTransfer ? [payload.finderAlpha.buffer] : undefined,
        }),
        signal,
      );
      if (response) {
        if (!response.ok || response.kind !== 'resolve-ask-object-cutout') return null;
        return (response as AskPrepResolveObjectCutoutResponse).result;
      }
      if (signal?.aborted || payload.finderAlpha.length === 0) return null;
      const ok = await yieldToAskInput(signal, { background: true });
      if (!ok) return null;
      const fallback = await executeAskPreparationRequest({ id: 0, kind: 'resolve-ask-object-cutout', payload });
      if (!fallback.response.ok || fallback.response.kind !== 'resolve-ask-object-cutout') return null;
      return fallback.response.result;
    },

    dispose(): void {
      resetWorker();
    },
  };
}

export const askPreparationWorkerClient = createAskPreparationWorkerClient();
