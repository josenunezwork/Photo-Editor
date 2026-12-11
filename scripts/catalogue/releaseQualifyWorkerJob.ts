// Post-encode qualification of one written output: re-decode the bytes read back from disk (an unmarked JPEG through the
// fast libjpeg decoder, redecodeForCheck; PNGs and marked outputs through `redecode`, because the mark reference and the
// no-logo comparison were decoded with jpeg-js), check them against the render, then run the marketplace qualification.
// Pure CPU work, so the catalogue coordinator can run it in-process or hand it to a per-slot child (releaseQualifyWorker.ts).
import { qualifyEncodedProductImage, type ProductQualificationResult, type QualifyEncodedProductInput } from '@/lib/marketplace/qualification';
import { redecode, redecodeForCheck } from '../marketplaceBatch/exportImage';
import { hash } from './identity';
import { StageFailure } from './stages';
import { message } from './storage';

export interface QualifyOutputJob {
  readonly size: string;
  /** Format the encoder actually produced (the PNG round-trip check keys on it). */
  readonly encodedFormat: string;
  /** Set when a presentation mark was applied to this output. */
  readonly marked: { readonly width: number; readonly height: number; readonly pixelSha256: string } | null;
  /** The mark reference could not be built: run the decode checks only, then the caller throws its own error. */
  readonly checksOnly: boolean;
  readonly input: Omit<QualifyEncodedProductInput, 'decoded'>;
}

export type QualifyOutputOutcome =
  | { readonly ok: ProductQualificationResult | null }
  | { readonly stageFailure: { readonly stage: string; readonly reason: string; readonly evidence: unknown } }
  | { readonly error: string };

/** Throws exactly what the inline code did: StageFailure for decode mismatches, else the qualifier's own error. */
export function qualifyOutput(job: QualifyOutputJob): ProductQualificationResult | null {
  const { encodedBytes, expectedFormat, ...rest } = job.input;
  // The mark checks compare pixel for pixel against references decoded by `redecode`, so a marked output keeps it.
  const fast = expectedFormat === 'jpeg' && job.marked === null && rest.markReference === undefined;
  const decoded = (fast ? redecodeForCheck : redecode)({ format: expectedFormat, bytes: encodedBytes, encoder: { name: 'disk-reopen' } });
  if (job.marked && (decoded.width !== job.marked.width || decoded.height !== job.marked.height)) {
    throw new StageFailure('format', 'encoded-dimensions-mismatch', { size: job.size });
  }
  if (job.marked && job.encodedFormat === 'png' && hash(decoded.rgba) !== job.marked.pixelSha256) {
    throw new StageFailure('qualification', 'native-png-roundtrip-mismatch', { size: job.size });
  }
  if (job.checksOnly) return null;
  return qualifyEncodedProductImage({ encodedBytes, expectedFormat, decoded, ...rest });
}

/** Same as qualifyOutput, with the thrown error turned into data that survives a process boundary. */
export function qualifyOutputOutcome(job: QualifyOutputJob): QualifyOutputOutcome {
  try { return { ok: qualifyOutput(job) }; }
  catch (error) {
    if (error instanceof StageFailure) return { stageFailure: { stage: error.stage, reason: error.reason, evidence: error.evidence } };
    return { error: message(error) };
  }
}

export function unwrapQualifyOutcome(outcome: QualifyOutputOutcome): ProductQualificationResult | null {
  if ('ok' in outcome) return outcome.ok;
  if ('stageFailure' in outcome) throw new StageFailure(outcome.stageFailure.stage, outcome.stageFailure.reason, outcome.stageFailure.evidence);
  throw new Error(outcome.error);
}
