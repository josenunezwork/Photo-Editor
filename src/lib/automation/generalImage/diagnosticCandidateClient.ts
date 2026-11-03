import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from './pixels';
import { digestGeneralImagePixels } from './pixelDigest';
import { parseGeneralImageDiagnosticCandidateRequest, parseGeneralImageDiagnosticCandidateResult, parseGeneralImageDiagnosticCandidateRetireRequest, parseGeneralImageDiagnosticCandidateRetireResult, digestGeneralImageDiagnosticCandidateRaster } from './diagnosticCandidateProtocol';
import type { GeneralImageWorkerPort } from './types';

export function createGeneralImageDiagnosticCandidateClient(request: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>): Pick<GeneralImageWorkerPort, 'diagnosticCandidate' | 'retireDiagnosticCandidates'> {
  return {
    async retireDiagnosticCandidates(input, signal) {
      const sent = parseGeneralImageDiagnosticCandidateRetireRequest(input);
      if (!sent) throw new Error('Invalid diagnostic retirement request.');
      signal.throwIfAborted();
      const result = parseGeneralImageDiagnosticCandidateRetireResult(await request('diagnostic-candidate/retire', sent, signal));
      signal.throwIfAborted();
      if (!result || result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.sourceDigest !== sent.sourceDigest || result.throughObservationRevision !== sent.throughObservationRevision) throw new Error('The diagnostic retirement binding is invalid.');
      return result;
    },
    async diagnosticCandidate(input, signal) {
      const sent = parseGeneralImageDiagnosticCandidateRequest(input);
      if (!sent) throw new Error('Invalid candidate diagnostic request.');
      signal.throwIfAborted();
      const source = sent.assets[0]!;
      const sourceDigest = await digestGeneralImagePixels(source);
      const permissionDigest = sent.assets[1] ? await digestGeneralImagePixels(sent.assets[1]) : null;
      const bytes = decodeGeneralImagePixels(sent.selection.pixels);
      if (!bytes) throw new Error('Invalid diagnostic output pixels.');
      let png: Uint8Array | null = null;
      let observedPixelDigest: string, observedPngDigest: string;
      try {
        png = encodeRgba8Png({ width: sent.selection.pixels.width, height: sent.selection.pixels.height, data: bytes });
        [observedPixelDigest, observedPngDigest] = await Promise.all([sha256Bytes(bytes), sha256Bytes(png)]);
      } finally { bytes.fill(0); png?.fill(0); }
      signal.throwIfAborted();
      if (sourceDigest !== sent.sourceDigest) throw new Error('The diagnostic source binding is invalid.');
      const result = parseGeneralImageDiagnosticCandidateResult(await request('diagnostic-candidate', sent, signal));
      signal.throwIfAborted();
      if (!result) throw new Error('The image worker returned an invalid diagnostic.');
      if (result.kind === 'diagnostic-candidate') {
        const record = result.record, basis = record.basis;
        if (record.taskId !== sent.taskId || record.intentEpoch !== sent.intentEpoch || record.sourceDigest !== sourceDigest || record.permissionDigest !== permissionDigest || record.sourceWidth !== source.width || record.sourceHeight !== source.height
          || basis.outputId !== sent.selection.outputId || basis.scopeDigest !== sent.selection.scopeDigest || basis.observationRevision !== sent.selection.observationRevision || basis.observedPixelDigest !== observedPixelDigest || basis.observedPngDigest !== observedPngDigest
          || record.rect.x !== sent.rect.x || record.rect.y !== sent.rect.y || record.rect.width !== sent.rect.width || record.rect.height !== sent.rect.height || record.label !== sent.label || record.encoding !== sent.encoding
          || await digestGeneralImageDiagnosticCandidateRaster(record) !== record.rasterDigest) throw new Error('The image worker substituted the candidate diagnostic.');
        signal.throwIfAborted();
      }
      return result;
    },
  };
}
