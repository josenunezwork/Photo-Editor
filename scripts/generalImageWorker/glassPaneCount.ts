import { createHash } from 'node:crypto';
import {
  parseSam31Request, parseSam31Response, SAM31_VERSION,
  type Sam31Request, type Sam31Response, type Sam31Source,
} from '@/lib/segmentation/sam31Protocol';
import { filterRepeatedPaneBank, SAM_BANK_MIN_INSTANCES } from './samBankRegularity';

/** Measures a repeated aperture bank in the source. This does not identify the panes requested for editing. */
export async function measureGlassPaneCount(
  source: Sam31Source,
  segment: (request: Sam31Request, signal: AbortSignal) => Promise<Sam31Response>,
  signal: AbortSignal,
): Promise<number | null> {
  signal.throwIfAborted();
  const request = parseSam31Request({
    version: SAM31_VERSION, requestId: 'glass_pane_count', source, mode: 'text', text: 'glass window pane',
  });
  if (!request) return null;
  const rgba = Buffer.from(source.rgbaBase64, 'base64');
  if (createHash('sha256').update(rgba).digest('hex') !== source.sha256) return null;
  try {
    const response = parseSam31Response(await segment(request, signal));
    signal.throwIfAborted();
    if (!response || response.requestId !== request.requestId || response.mode !== 'text'
      || response.sourceSha256 !== source.sha256 || response.width !== source.width || response.height !== source.height
      || !response.acceptedUnion || !response.acceptedBoxes
      || response.acceptedUnion.instances !== response.detectedCount
      || response.acceptedBoxes.length < SAM_BANK_MIN_INSTANCES) return null;
    const result = filterRepeatedPaneBank({
      unionAlpha: new Uint8Array(Buffer.from(response.acceptedUnion.alpha8Base64, 'base64')),
      acceptedBoxes: response.acceptedBoxes,
      width: source.width,
      height: source.height,
      sourceRgba: new Uint8Array(rgba),
    });
    const detected = result.keptPanes.filter(pane => !pane.inferred);
    return result.applied && detected.length >= SAM_BANK_MIN_INSTANCES && result.alpha.some(value => value > 0)
      ? result.keptPanes.length : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}
