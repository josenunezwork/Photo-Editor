import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import { analyzeOldPhoto, buildDustRepairLayer, downscaleImage } from '@/lib/restoreOldPhoto/analyzeOldPhoto';
import { cropSparseLayer } from '@/lib/restoreOldPhoto/applyOldPhotoRestore';
import {
  extractRectifiedPrint,
  pixelToPrintHomography,
  printToPixelHomography,
  rectifiedDimensionsForAspect,
  warpPrintQuad,
} from '@/lib/restoreOldPhoto/detectAngledPrint';
import { buildScratchesRepairLayer } from '@/lib/restoreOldPhoto/detectScratchesAndFolds';
import { buildStainsRepairLayer } from '@/lib/restoreOldPhoto/detectStains';
import type { RestoreImage } from '@/lib/restoreOldPhoto/restoreTypes';

import type { RestoreFullLayerBuffer, RestoreWorkerRequest, RestoreWorkerResponse } from './restoreWorkerProtocol';

const asBuffer = (bytes: Uint8Array): ArrayBuffer => (
  bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : bytes.slice().buffer
);

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RestoreWorkerRequest>) => void) | null;
  postMessage: (message: RestoreWorkerResponse, transfer?: Transferable[]) => void;
};

scope.onmessage = async (event) => {
  const request = event.data;
  try {
    if (request.kind === 'analyze') {
      const source: RestoreImage = {
        width: request.width,
        height: request.height,
        data: new Uint8Array(request.pixels),
      };
      const analysis = analyzeOldPhoto(source, (fraction, stage) => {
        scope.postMessage({ kind: 'progress', fraction: fraction * 0.65, stage });
      });

      scope.postMessage({ kind: 'progress', fraction: 0.72, stage: 'Preparing preview…' });
      const prevRaw = downscaleImage(source, request.previewMaxEdge);
      const baseRaw = new Uint8Array(prevRaw.data);
      const baseRectified = analysis.angle
        ? warpPrintQuad(prevRaw, analysis.angle, 1, prevRaw.width, prevRaw.height)
        : new Uint8Array(baseRaw);

      // Build print-space sparse repair caches in natural print aspect ratio so `renderRestorePreview` can project
      // them cleanly onto ANY `angleStrength` (including 0 = Print angle OFF).
      let previewBase: RestoreImage;
      if (analysis.angle) {
        const printDims = rectifiedDimensionsForAspect(request.previewMaxEdge, analysis.angle.aspectRatio);
        previewBase = {
          width: printDims.width,
          height: printDims.height,
          data: extractRectifiedPrint(prevRaw, analysis.angle.corners, printDims.width, printDims.height),
        };
      } else {
        previewBase = { width: prevRaw.width, height: prevRaw.height, data: baseRectified };
      }

      const native = (analysis.dustFinds.length > 0 || analysis.longScratches.length > 0 || analysis.speckScratches.length > 0)
        ? await loadTextureFillWasm().catch(() => null)
        : null;

      let dustLayer: Uint8Array | null = null;
      if (analysis.dustFinds.length > 0) {
        scope.postMessage({ kind: 'progress', fraction: 0.80, stage: 'Cleaning dust for preview…' });
        dustLayer = buildDustRepairLayer(previewBase, analysis.dustFinds, analysis.workingWidth, analysis.workingHeight, native);
      }

      let scratchesLayer: Uint8Array | null = null;
      if (analysis.longScratches.length > 0 || analysis.speckScratches.length > 0) {
        scope.postMessage({ kind: 'progress', fraction: 0.90, stage: 'Mending scratches for preview…' });
        scratchesLayer = buildScratchesRepairLayer(
          previewBase,
          analysis.longScratches,
          analysis.speckScratches,
          analysis.workingWidth,
          analysis.workingHeight,
          native,
        );
      }

      let stainsLayer: Uint8Array | null = null;
      if (analysis.stains.length > 0) {
        scope.postMessage({ kind: 'progress', fraction: 0.95, stage: 'Lifting stains for preview…' });
        stainsLayer = buildStainsRepairLayer(previewBase, analysis.stains);
      }

      const baseRawBuf = asBuffer(baseRaw);
      const baseRectBuf = asBuffer(baseRectified);
      const dustBuf = dustLayer ? asBuffer(dustLayer) : null;
      const scratchBuf = scratchesLayer ? asBuffer(scratchesLayer) : null;
      const stainBuf = stainsLayer ? asBuffer(stainsLayer) : null;

      const transfers: Transferable[] = [baseRawBuf, baseRectBuf];
      if (dustBuf) transfers.push(dustBuf);
      if (scratchBuf) transfers.push(scratchBuf);
      if (stainBuf) transfers.push(stainBuf);

      scope.postMessage({
        kind: 'analyzed',
        analysis,
        preview: {
          width: prevRaw.width,
          height: prevRaw.height,
          printWidth: previewBase.width,
          printHeight: previewBase.height,
          baseRaw: baseRawBuf,
          baseRectified: baseRectBuf,
          dustLayer: dustBuf,
          scratchesLayer: scratchBuf,
          stainsLayer: stainBuf,
        },
      }, transfers);
      return;
    }

    // Full-resolution pixel repair pass for Keep (runs off the main thread for 24 MP photos!)
    const { width, height, analysis, enabled, angleStrength, allowCrop } = request;
    const enabledSet = new Set(enabled);
    const source: RestoreImage = { width, height, data: new Uint8Array(request.pixels) };
    const layers: RestoreFullLayerBuffer[] = [];
    const transfers: Transferable[] = [];
    const pixelTasks = (['angle', 'dust', 'scratches', 'stains'] as const).filter((id) => enabledSet.has(id));
    let completedTasks = 0;
    const totalTasks = Math.max(1, pixelTasks.length);
    const reportTask = (subFraction: number, stage: string) => {
      scope.postMessage({ kind: 'progress', fraction: (completedTasks + subFraction) / totalTasks, stage });
    };

    const effectiveAngleStrength = enabledSet.has('angle') && analysis.angle && angleStrength > 0.005 ? angleStrength : 0;
    let baseForRepairs: RestoreImage = source;
    if (effectiveAngleStrength > 0 && analysis.angle) {
      reportTask(0, 'Straightening print…');
      const warped = warpPrintQuad(source, analysis.angle, effectiveAngleStrength, width, height, (f) => {
        reportTask(f, 'Straightening print…');
      });
      // Keep a clean copy for downstream pixel repairs before transferring `warped.buffer`.
      const warpedCopy = new Uint8Array(warped);
      baseForRepairs = { width, height, data: warpedCopy };
      const warpedBuf = asBuffer(warped);
      layers.push({ id: 'angle', x: 0, y: 0, width, height, pixels: warpedBuf });
      transfers.push(warpedBuf);
      completedTasks += 1;
    }

    // Transform localized finds through the active angle homography (so turning Print angle off or partial maps
    // dust, scratches, and stains straight back onto the real defects in `baseForRepairs`!).
    const printToTarget = analysis.angle
      ? printToPixelHomography(analysis.angle, width, height, effectiveAngleStrength)
      : null;
    const targetToPrint = analysis.angle
      ? pixelToPrintHomography(analysis.angle, width, height, effectiveAngleStrength)
      : null;

    const pushSparseLayer = (id: 'dust' | 'scratches' | 'stains', fullPixels: Uint8Array) => {
      if (allowCrop) {
        const cropped = cropSparseLayer(fullPixels, width, height);
        if (!cropped) return;
        const buf = asBuffer(cropped.pixels);
        layers.push({ id, x: cropped.x, y: cropped.y, width: cropped.width, height: cropped.height, pixels: buf });
        transfers.push(buf);
        return;
      }
      const buf = asBuffer(fullPixels);
      layers.push({ id, x: 0, y: 0, width, height, pixels: buf });
      transfers.push(buf);
    };

    const needWasm = (enabledSet.has('dust') && analysis.dustFinds.length > 0)
      || (enabledSet.has('scratches') && (analysis.longScratches.length > 0 || analysis.speckScratches.length > 0));
    const native = needWasm ? await loadTextureFillWasm().catch(() => null) : null;

    if (enabledSet.has('dust') && analysis.dustFinds.length > 0) {
      reportTask(0, 'Removing dust and specks…');
      const dustPixels = buildDustRepairLayer(
        baseForRepairs,
        analysis.dustFinds,
        analysis.workingWidth,
        analysis.workingHeight,
        native,
        (f) => reportTask(f, 'Removing dust and specks…'),
        printToTarget,
        targetToPrint,
      );
      pushSparseLayer('dust', dustPixels);
      completedTasks += 1;
    }

    if (enabledSet.has('scratches') && (analysis.longScratches.length > 0 || analysis.speckScratches.length > 0)) {
      reportTask(0, 'Mending scratches and folds…');
      const scratchPixels = buildScratchesRepairLayer(
        baseForRepairs,
        analysis.longScratches,
        analysis.speckScratches,
        analysis.workingWidth,
        analysis.workingHeight,
        native,
        (f) => reportTask(f, 'Mending scratches and folds…'),
        printToTarget,
        targetToPrint,
      );
      pushSparseLayer('scratches', scratchPixels);
      completedTasks += 1;
    }

    if (enabledSet.has('stains') && analysis.stains.length > 0) {
      reportTask(0, 'Lifting stains…');
      const stainPixels = buildStainsRepairLayer(
        baseForRepairs,
        analysis.stains,
        (f) => reportTask(f, 'Lifting stains…'),
        printToTarget,
        targetToPrint,
      );
      pushSparseLayer('stains', stainPixels);
      completedTasks += 1;
    }

    scope.postMessage({ kind: 'rendered-full', layers }, transfers);
  } catch (error) {
    scope.postMessage({
      kind: 'failed',
      message: error instanceof Error ? error.message : 'Restore failed.',
    });
  }
};
