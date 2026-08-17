/**
 * Offline Creative Studio evidence ladder. This command makes no provider,
 * browser, filesystem, or publication call. It reports the exact boundary:
 * deterministic evidence/QA is present; human visual-quality proof is not.
 */
import { createCreativeStudioEvaluationCorpusV1 } from '../src/lib/automation/studio/evidence/rubric';
import { buildStudioEvidencePackV1, createStudioEvidenceCaptureV1, verifyStudioEvidencePackV1 } from '../src/lib/automation/studio/evidence/builder';
import { CREATIVE_STUDIO_V1, type DesignCandidateSpecV1 } from '../src/lib/automation/studio/contracts';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CreativeStudioEvidenceLadderReportV1 {
  readonly version: 'creative-studio-evidence-ladder-v1';
  readonly status: 'completed';
  readonly deterministicEvidence: readonly string[];
  readonly humanReviewRequired: readonly string[];
  readonly claimExclusions: readonly string[];
  readonly providerCalls: 0;
  readonly candidateMutations: 0;
  readonly caseCount: number;
  readonly passedCaseCount: number;
}

export async function evaluateCreativeStudioEvidenceLadderV1(): Promise<CreativeStudioEvidenceLadderReportV1> {
  const corpus = createCreativeStudioEvaluationCorpusV1();
  const source = { sourceDigest: 'a'.repeat(64), sourceRevision: 1 } as const;
  const candidate: DesignCandidateSpecV1 = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: 'b'.repeat(64), brandPolicyDigest: null, referenceBoardDigest: 'c'.repeat(64), source, directionDigest: 'd'.repeat(64), canvasWidth: 1000, canvasHeight: 1000, elements: [{ role: 'headline', x: 100, y: 100, width: 800, height: 160, values: [{ name: 'color', value: '#ffffff' }] }] };
  const bytes = new Uint8Array(24); bytes.set([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]); bytes.set([0x49, 0x48, 0x44, 0x52], 12); bytes[18] = 3; bytes[19] = 232; bytes[22] = 3; bytes[23] = 232;
  const capture = createStudioEvidenceCaptureV1({ bytes, width: 1000, height: 1000, mediaType: 'image/png' });
  const pack = capture === null ? null : await buildStudioEvidencePackV1({ source, briefDigest: candidate.briefDigest, candidate, brandPolicy: null, images: [{ role: 'full', width: 1000, height: 1000, mediaType: 'image/png', capture }], scene: { documentWidth: 1000, documentHeight: 1000, layoutFrames: [{ x: 100, y: 100, width: 800, height: 160 }], textBoxes: [{ frame: { x: 100, y: 100, width: 800, height: 160 }, overflow: false, fontFamily: 'Inter', foregroundColor: '#ffffff', backgroundColor: '#000000' }], layerTypeCounts: { raster: 1, group: 0, adjustment: 0, text: 1, vector: 0 }, editableLayerCount: 2, flattenedLayerCount: 0, safeZones: [{ x: 50, y: 50, width: 900, height: 900 }], sourceCoverageBp: 9500, alignmentErrorBp: 10, spacingDeviationBp: 10, usedColors: [], usedFontFamilies: [], completeness: { textBoxes: true, contrast: true, palette: false, fontFamilies: false, layoutFrames: true, safeZones: true } }, color: { workingSpace: 'linear-srgb', workingPrecision: 'float16', displaySpace: 'srgb', sourceProfile: 'declared-srgb', profileFingerprint: null } });
  const verified = pack === null ? null : await verifyStudioEvidencePackV1(pack);
  const required = new Set(['text-fit', 'safe-insets', 'contrast', 'source-coverage', 'alignment', 'spacing', 'editable-structure']);
  const passed = verified !== null && [...required].every((id) => verified.checks.some((check) => check.id === id && check.status === 'pass'));
  return Object.freeze({
    version: 'creative-studio-evidence-ladder-v1',
    status: 'completed',
    deterministicEvidence: corpus.deterministicDimensions,
    humanReviewRequired: corpus.humanDimensions,
    claimExclusions: corpus.claimExclusions,
    providerCalls: 0,
    candidateMutations: 0,
    // V1 executes one fixed local case. The corpus reserves the second brand
    // fixture until it can supply an exact brand-policy digest and measurements.
    caseCount: 1,
    passedCaseCount: passed ? 1 : 0,
  });
}

export async function main(args: readonly string[] = process.argv.slice(2), write: (line: string) => void = console.log): Promise<number> {
  if (args.length !== 0) {
    write(JSON.stringify({ status: 'skipped', classification: 'arguments-not-supported' }));
    return 2;
  }
  const report = await evaluateCreativeStudioEvidenceLadderV1();
  write(JSON.stringify(report));
  return report.passedCaseCount === report.caseCount ? 0 : 1;
}

export function isDirectCreativeStudioEvidenceLadderEntry(entryPath: string | undefined = process.argv[1], moduleUrl: string = import.meta.url): boolean {
  return Boolean(entryPath && (resolve(entryPath) === fileURLToPath(moduleUrl) || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath)));
}

if (isDirectCreativeStudioEvidenceLadderEntry()) {
  void main().then((code) => { process.exitCode = code; });
}
