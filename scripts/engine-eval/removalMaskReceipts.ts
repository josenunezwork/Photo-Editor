import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GeneralImageLayerSourceRequest, GeneralImageLayerSourceResult } from '@/lib/automation/generalImage/layerSourceProtocol';
import type { PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { alpha8ToRgba, writePngRgba, type RgbaImage } from './imageIo';

type RemovalRequest = Extract<GeneralImageLayerSourceRequest, { kind: 'remove-mark' | 'donor' | 'lama' }>;

export function isRemovalSource(request: GeneralImageLayerSourceRequest): request is RemovalRequest {
  return request.kind === 'remove-mark' || request.kind === 'donor' || request.kind === 'lama';
}

export class RemovalMaskReceipts {
  private readonly routes: {
    request: RemovalRequest;
    result?: Omit<Extract<GeneralImageLayerSourceResult, { kind: 'pixels' }>, 'pixels'>
      | Extract<GeneralImageLayerSourceResult, { kind: 'refused' }>;
  }[] = [];
  private readonly publication: { step: number; roi: PixelRect; mask: Uint8Array }[] = [];
  private unsupportedPublicationGrid = false;

  async observe(request: RemovalRequest, run: () => Promise<GeneralImageLayerSourceResult>): Promise<GeneralImageLayerSourceResult> {
    const route: typeof this.routes[number] = { request };
    this.routes.push(route);
    const result = await run();
    route.result = result.kind === 'pixels'
      ? { kind: result.kind, summary: result.summary, measurements: result.measurements }
      : result;
    return result;
  }

  observePublication(source: RgbaImage, operation: GeneralImageRetainedOperationRaster): GeneralImageRetainedOperationRaster {
    const steps = operation.programSteps;
    if (!steps || steps.some(step => step.kind === 'frame' || (step.kind === 'masked-patch'
      && (step.patch.sourceSize.width !== source.width || step.patch.sourceSize.height !== source.height)))) {
      this.unsupportedPublicationGrid = true;
      return operation;
    }
    return { ...operation, programSteps: steps.map((step, index) => {
      if (step.kind !== 'masked-patch') return step;
      const { patch } = step;
      const roi = patch.roi ?? { x: 0, y: 0, width: source.width, height: source.height };
      const record = (limit?: Uint8Array) => {
        const mask = patch.mask?.slice() ?? new Uint8Array(roi.width * roi.height).fill(255);
        if (limit) {
          // Native replay restores original bytes where the write limit is zero.
          for (let i = 0; i < mask.length; i++) if (!limit[i]) mask[i] = 0;
        }
        this.publication.push({ step: index, roi, mask });
      };
      const writeLimit = patch.nativeWriteLimit;
      if (!writeLimit) {
        record();
        return step;
      }
      return { ...step, patch: { ...patch, nativeWriteLimit: (bounds, raster) => {
        const limit = writeLimit(bounds, raster);
        record(limit);
        return limit;
      } } };
    }) };
  }

  async save(directory: string): Promise<void> {
    await mkdir(directory, { recursive: true });
    const routes = [];
    for (const [index, { request, result }] of this.routes.entries()) {
      const { kind } = request;
      const roi = kind === 'donor' ? request.roi : null;
      const input = kind === 'donor' ? request.fullPhoto : request.crop;
      const { width, height } = roi ?? input;
      const grounding = Buffer.from(request.alpha8Base64, 'base64');
      if (grounding.length !== width * height) throw new Error('Invalid removal worker mask dimensions.');
      const name = `${index + 1}-${kind}`;
      const groundingFile = `${name}-grounding.png`;
      const workerWriteFile = `${name}-worker-write.png`;
      await writePngRgba(join(directory, groundingFile), alpha8ToRgba(width, height, grounding));
      // Successful worker routes assign RGB over nonzero support even if some assigned bytes match.
      const writes = result?.kind === 'pixels' ? grounding.map(value => value ? 255 : 0) : new Uint8Array(grounding.length);
      await writePngRgba(join(directory, workerWriteFile), alpha8ToRgba(width, height, writes));
      const cropFile = roi ? null : `${name}-input.png`;
      if (cropFile) {
        const data = decodeGeneralImagePixels(input);
        if (!data) throw new Error('Invalid removal worker crop.');
        await writePngRgba(join(directory, cropFile), { width, height, data });
      }
      routes.push({ kind, roi, groundingFile, workerWriteFile, cropFile, outcome: result?.kind ?? 'error',
        ...(result?.kind === 'pixels' ? { summary: result.summary, measurements: result.measurements }
          : result?.kind === 'refused' ? { reason: result.reason } : {}) });
    }
    const publication = [];
    for (const { step, roi, mask } of this.publication.sort((a, b) => a.step - b.step)) {
      const writeFileName = `published-step-${step + 1}-write.png`;
      await writePngRgba(join(directory, writeFileName), alpha8ToRgba(roi.width, roi.height, mask));
      publication.push({ step, roi, writeFile: writeFileName });
    }
    await writeFile(join(directory, 'receipts.json'), `${JSON.stringify({ routes, publication, unsupportedPublicationGrid: this.unsupportedPublicationGrid }, null, 2)}\n`);
  }
}
