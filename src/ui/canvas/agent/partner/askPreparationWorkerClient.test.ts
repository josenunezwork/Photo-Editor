import { describe, expect, it, vi } from 'vitest';
import { buildCreativeRegionMaskResourceV1 } from '@/lib/automation/agent/creative/regions/regionalMaskResources';
import { analyseLightBackground, lightBackgroundSubjectMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { createCreativePartnerRawSha256V1 } from '@/lib/automation/agent/creativePartner/resources/nativeSourceDigest';
import { prepareSubjectRecolor, readSubjectRecolor } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { regionComplementMaskV1 } from '@/lib/selection/subjectMask';
import {
  createAskPreparationWorkerClient,
  type AskPreparationWorkerLike,
} from './askPreparationWorkerClient';
import {
  buildFlippedFloatMaskFromAlpha8,
  executeAskPreparationRequest,
  type AskPreparationWorkerRequest,
  type AskPreparationWorkerResponse,
} from './askPreparationWorkerProtocol';

function createLoopbackWorker(): AskPreparationWorkerLike {
  const worker: AskPreparationWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message: AskPreparationWorkerRequest) {
      queueMicrotask(() => {
        void executeAskPreparationRequest(message).then(({ response }) => {
          worker.onmessage?.({ data: response } as MessageEvent<AskPreparationWorkerResponse>);
        });
      });
    },
    terminate() {
      worker.onmessage = null;
    },
  };
  return worker;
}

describe('askPreparationWorkerClient', () => {
  it('transfers the marked area and returns the bounded repair from the worker', async () => {
    const width = 160, height = 120;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    const markedArea = new Uint8Array(width * height);
    for (let y = 20; y < 100; y++) {
      for (let x = 62; x < 140; x++) rgba.set([84, 99, 77, 255], (y * width + x) * 4);
    }
    for (let y = 49; y < 55; y++) {
      for (let x = 10; x < 18; x++) rgba.set([128, 128, 128, 255], (y * width + x) * 4);
    }
    for (let y = 44; y < 60; y++) markedArea.fill(255, y * width + 5, y * width + 23);
    const source = { width, height, rgba };
    const request = readMarkRemovalRequest('Remove this', { markedArea: true })!;
    const signal = new AbortController().signal;
    const worker = createLoopbackWorker();
    const post = vi.spyOn(worker, 'postMessage');
    const client = createAskPreparationWorkerClient(() => worker);
    const patch = await client.prepareMarkRemoval(source, request, signal, markedArea);
    expect(post).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'mark-removal', markedArea }), [rgba.buffer, markedArea.buffer],
    );
    expect(patch).toMatchObject({ x: 8, y: 47, width: 12, height: 10 });
    expect(await client.prepareMarkRemoval(source, request, signal, new Uint8Array(1))).toBeNull();
  });

  it('distinguishes a completed mark check with no patch from a worker that could not run', async () => {
    const source = { width: 64, height: 64, rgba: new Uint8Array(64 * 64 * 4).fill(255) };
    const request = readMarkRemovalRequest('remove the badge in the bottom-right corner')!;
    const signal = new AbortController().signal;
    const worker = createLoopbackWorker();
    const post = vi.spyOn(worker, 'postMessage');
    await expect(createAskPreparationWorkerClient(() => worker).prepareMarkRemoval(source, request, signal)).resolves.toBeNull();
    expect(post).toHaveBeenCalledOnce();
    await expect(createAskPreparationWorkerClient(() => { throw new Error('no worker'); })
      .prepareMarkRemoval(source, request, signal)).resolves.toBeUndefined();
  });

  it('prepares the exact recolor operation and mask off the interaction thread', async () => {
    const width = 64, height = 48;
    const alpha8 = Uint8Array.from({ length: width * height }, (_, i) => i % width < 32 ? 255 : 0);
    const data = Uint8Array.from({ length: alpha8.length * 4 }, (_, i) => [180, 36, 22, 255][i % 4]!);
    const request = readSubjectRecolor('Recolor the red shoe green')!;
    const signal = new AbortController().signal;
    const sample = { width, height, data };
    const expected = prepareSubjectRecolor(request, sample, alpha8, signal, false)!;
    const worker = createLoopbackWorker();
    const post = vi.spyOn(worker, 'postMessage');
    const client = createAskPreparationWorkerClient(() => worker);
    const prepared = await client.prepareRecolor(request, sample, alpha8, signal, false);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ kind: 'prepare-recolor' }), [data.buffer, alpha8.buffer]);
    expect(prepared?.operation).toEqual(expected.operation);
    expect(prepared?.alpha8).toEqual(expected.alpha8);
    expect(prepared?.digest).toBe(reviewedSelectionAlpha8DigestV1(width, height, expected.alpha8));
    expect(prepared?.flippedFloatMask).toEqual(buildFlippedFloatMaskFromAlpha8(expected.alpha8, width, height));
    const fallback = await createAskPreparationWorkerClient(() => { throw new Error('no worker'); })
      .prepareRecolor(request, sample, alpha8, signal, false);
    expect(fallback).toEqual(prepared);
  });

  it('matches synchronous photo statistics and studio light-background detection exactly', async () => {
    const width = 32;
    const height = 24;
    const rgba = new Uint8Array(width * height * 4);
    const coverage = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const center = x >= 10 && x < 22 && y >= 6 && y < 18;
        rgba[idx * 4] = center ? 80 : 244;
        rgba[idx * 4 + 1] = center ? 60 : 244;
        rgba[idx * 4 + 2] = center ? 45 : 242;
        rgba[idx * 4 + 3] = 255;
        coverage[idx] = center ? 255 : 0;
      }
    }

    const expectedWhole = analysePhotoStatistics(rgba, undefined, { width, height });
    const expectedSelection = analysePhotoStatistics(rgba, coverage);
    const expectedRef = analyseLightBackground({ width, height, data: rgba });
    const expectedMask = expectedRef ? lightBackgroundSubjectMask({ width, height, data: rgba }, expectedRef, null) : null;

    const viaWorker = await createAskPreparationWorkerClient(createLoopbackWorker).analysePhotoStatistics({
      width,
      height,
      rgba,
      selectionCoverage: coverage,
      includeLightBackground: true,
    });
    const viaFallback = await createAskPreparationWorkerClient(() => {
      throw new Error('no worker');
    }).analysePhotoStatistics({
      width,
      height,
      rgba,
      selectionCoverage: coverage,
      includeLightBackground: true,
    });

    expect(viaWorker?.whole).toEqual(expectedWhole);
    expect(viaWorker?.selection).toEqual(expectedSelection);
    expect(viaWorker?.lightReference).toEqual(expectedRef);
    expect(Array.from(viaWorker?.lightMask?.alpha ?? [])).toEqual(Array.from(expectedMask?.alpha ?? []));
    expect(viaFallback).toEqual(viaWorker);
  });

  it('expands, complements, digests and flips masks identically to the synchronous native path', async () => {
    const workingWidth = 6;
    const workingHeight = 4;
    const workingAlpha = new Uint8Array([
      0, 0, 0, 0, 0, 0,
      0, 64, 255, 255, 128, 0,
      0, 32, 255, 200, 96, 0,
      0, 0, 0, 0, 0, 0,
    ]);
    const width = 18;
    const height = 12;

    const workerClient = createAskPreparationWorkerClient(createLoopbackWorker);
    const fallbackClient = createAskPreparationWorkerClient(() => {
      throw new Error('no worker');
    });

    const subjectRes = await workerClient.expandAndDigestMask({
      workingAlpha,
      workingWidth,
      workingHeight,
      width,
      height,
      complement: false,
      buildFlippedFloatMask: true,
    });
    const backgroundRes = await workerClient.expandAndDigestMask({
      workingAlpha,
      workingWidth,
      workingHeight,
      width,
      height,
      complement: true,
      buildFlippedFloatMask: true,
    });
    const fallbackBgRes = await fallbackClient.expandAndDigestMask({
      workingAlpha,
      workingWidth,
      workingHeight,
      width,
      height,
      complement: true,
      buildFlippedFloatMask: true,
    });

    expect(subjectRes?.admitted).toBe(true);
    expect(backgroundRes?.admitted).toBe(true);
    expect(subjectRes?.digest).toBe(reviewedSelectionAlpha8DigestV1(width, height, subjectRes!.alpha8));
    expect(Array.from(backgroundRes!.alpha8)).toEqual(Array.from(regionComplementMaskV1(subjectRes!.alpha8)));
    expect(backgroundRes?.digest).toBe(reviewedSelectionAlpha8DigestV1(width, height, backgroundRes!.alpha8));

    const canonicalResource = buildCreativeRegionMaskResourceV1(
      {
        binding: {
          acceptanceId: 'a1',
          referenceCandidateId: 'cand-1',
          source: {
            documentId: 'doc-1',
            revision: 1,
            generation: 0,
            resourceGeneration: 0,
            snapshotId: 'snap-1',
          },
          width,
          height,
          sourceGridMapping: 'identity-v1',
          maskDigest: backgroundRes!.digest!,
        },
        approvedAlpha8: backgroundRes!.alpha8,
        resourceGeneration: 0,
      },
      'layer-1',
      Number.MAX_SAFE_INTEGER,
    );
    expect(Array.from(backgroundRes!.flippedFloatMask!)).toEqual(Array.from(canonicalResource!.data));
    expect(Array.from(fallbackBgRes!.alpha8)).toEqual(Array.from(backgroundRes!.alpha8));
    expect(fallbackBgRes?.digest).toBe(backgroundRes?.digest);
    expect(Array.from(fallbackBgRes!.flippedFloatMask!)).toEqual(Array.from(backgroundRes!.flippedFloatMask!));
  });

  it('computes SHA-256 digests and cancels cleanly on AbortSignal', async () => {
    const bytes = new Uint8Array(1024);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 31) & 0xff;
    const sha = createCreativePartnerRawSha256V1(bytes.length);
    sha.update(bytes);
    const expected = sha.finish();

    const client = createAskPreparationWorkerClient(createLoopbackWorker);
    expect(await client.sha256Raw(bytes)).toBe(expected);

    const aborted = new AbortController();
    aborted.abort();
    expect(await client.sha256Raw(bytes, aborted.signal)).toBeNull();
  });
});
