import { GENERAL_IMAGE_DIAGNOSTIC_COPY } from './generalImageDiagnosticCopy';

export const GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_COPY = Object.freeze({
  ...GENERAL_IMAGE_DIAGNOSTIC_COPY,
  title: 'Computed Output Diagnostics',
  finding: (ordinal: number) => `Output diagnostic ${String(ordinal)}`,
  meaning: 'An observed output may be unreviewed or need revision. Reading it does not accept it, and its computed map is not an approval or an edited result.',
  viewing: 'Opening or resizing this view makes no provider call. Sharing the original, observed output and map uses three image slots in an existing model request and can increase model usage.',
  resolution: 'All three images use the same recorded source crop. Fit scales their display without changing the map’s values or encoding.',
  observed: 'Observed output crop',
  observedUnavailable: 'The matching observed output crop is unavailable.',
  comparisonUnavailable: 'The matched three-image comparison is unavailable. Missing images are not regenerated or substituted.',
  stale: 'An earlier computed map no longer matches the current observation target and is not displayed.',
  outputId: 'Observed output ID',
  observationRevision: 'Observation revision',
  scopeDigest: 'Output scope fingerprint',
  observedPixelDigest: 'Observed output pixel fingerprint',
  observedPngDigest: 'Observed output PNG fingerprint',
  basisId: 'Observation basis ID',
});
