import type { SubjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid';
import type { ColorProfileSummary } from '@/lib/image/documentColorSettings';
import type { CutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
import type { StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import type { SourceObjectEnvelope } from '@/lib/marketplace/qualification';
import type { SourceSubjectEvidence } from '@/lib/marketplace/subject';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';

export interface CachedRenderAnalysis {
  readonly width: number;
  readonly height: number;
  readonly colorProfile: ColorProfileSummary;
  readonly cutoutMethod: SubjectCutoutMethod | 'alpha-input' | 'none';
  readonly seed: Uint8Array | null;
  readonly seedGrid: SubjectCutoutGrid | null;
  readonly details: CutoutDetailMask | null;
  readonly sweep: StudioSweepField | null;
  readonly sourceEnvelope: SourceObjectEnvelope | null;
  readonly segmentationStatus: 'ok' | 'uncertain';
  readonly segmentationReason: string | null;
  readonly sourceBorderContact: number;
  readonly subjectContrast: SourceSubjectEvidence['contrast'];
}

export function createAnalysisCache(_maxBytes: number) {
  const entries = new Map<string, CachedRenderAnalysis>();
  let hits = 0;
  let misses = 0;
  return {
    async put(key: string, value: CachedRenderAnalysis, _expectedRender = true) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > 32) entries.delete(entries.keys().next().value!);
      return true;
    },
    async take(key: string, size?: { width: number; height: number }) {
      const value = entries.get(key);
      if (!value || (size && (size.width !== value.width || size.height !== value.height))) {
        misses++;
        return null;
      }
      hits++;
      return value;
    },
    clear() { entries.clear(); },
    stats() { return { hits, misses, entries: entries.size, compressedBytes: 0, evicted: 0, refused: 0 }; },
  };
}

export async function packCachedAnalysis(_analysis: CachedRenderAnalysis): Promise<{
  payload: Uint8Array<ArrayBuffer>;
  payloadRawBytes: number;
  compressedBytes: number;
}> {
  throw new Error('Legacy cache did not encode entries');
}

export async function unpackCachedAnalysis(_packed: Awaited<ReturnType<typeof packCachedAnalysis>>): Promise<CachedRenderAnalysis> {
  throw new Error('Legacy cache did not decode entries');
}

export function resolveAnalysisCacheMaxBytes(_mb?: string): number {
  return 768 * 1024 * 1024;
}
