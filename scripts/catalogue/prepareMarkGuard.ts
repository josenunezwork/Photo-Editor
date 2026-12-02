import {
  analyzePhotoForBrandMarks, createBrandMarkLearner, detectOverlayText, downscaleForBrandMarkLearning,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { proposeDetachedCornerMarks } from '@/lib/marketplace/brandMarks';
import { decodeSource, decodeSourceSrgb, startBrowserColorDecoder } from '../marketplaceBatch/decode';

export interface PrepareMarkFinding {
  readonly stage: 'mark' | 'qc';
  readonly reason: 'vendor-mark-present' | 'overlay-text' | 'source-mark-check-unavailable';
  readonly evidence: unknown;
}

export function isPrepareMarkFinding(entry: { stage: string; reason: string }): boolean {
  return (entry.stage === 'mark' && entry.reason === 'vendor-mark-present')
    || (entry.stage === 'qc' && (entry.reason === 'overlay-text' || entry.reason === 'source-mark-check-unavailable'));
}

export function createPrepareMarkGuard(photoCount: number) {
  const learner = photoCount >= 3 ? createBrandMarkLearner({ maxEdge: null }) : null;
  let decoder: ReturnType<typeof startBrowserColorDecoder> | undefined;
  let marks: BrandMarkSet | null = null;
  async function decode(bytes: Uint8Array) {
    const direct = decodeSource(bytes);
    if (direct.ok || !/requires-browser|16-bit-unsupported/u.test(direct.reason)) return direct;
    return decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder());
  }
  return {
    async learn(loadSources: AsyncIterable<Uint8Array>) {
      if (!learner) return;
      for await (const bytes of loadSources) {
        const result = await decode(bytes);
        if (result.ok) learner.add(downscaleForBrandMarkLearning(result.source));
      }
      marks = learner.finish();
    },
    async inspect(bytes: Uint8Array): Promise<PrepareMarkFinding[]> {
      const result = await decode(bytes);
      if (!result.ok) return [{ stage: 'qc', reason: 'source-mark-check-unavailable', evidence: result.reason }];
      const photo = result.source;
      const analysis = marks && analyzePhotoForBrandMarks(photo, marks);
      const overlay = analysis ? analysis.overlayText : detectOverlayText(photo);
      const learned = analysis?.mark;
      const detached = marks ? proposeDetachedCornerMarks(photo) : [];
      const findings: PrepareMarkFinding[] = [];
      if (learned || detached.length) findings.push({
        stage: 'mark', reason: 'vendor-mark-present',
        evidence: {
          ...(learned ? { learned: { box: learned.box, corner: learned.corner, templateId: learned.template } } : {}),
          ...(detached.length ? { detached } : {}),
        },
      });
      if (overlay) findings.push({ stage: 'qc', reason: 'overlay-text', evidence: overlay });
      return findings;
    },
    async close() {
      await decoder?.then(value => value.close(), () => undefined);
    },
  };
}
