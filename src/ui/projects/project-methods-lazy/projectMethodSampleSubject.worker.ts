import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { methodSampleWitness } from '@/lib/automation/core/methodSampleWitness';
import { readPreparedProjectClassical } from '@/lib/library/projectPhotoPrepClassical';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import { runCatalogueRequest, type CatalogueRequest, type CatalogueResponse } from '@/ui/projects/consistency/catalogueWorkerRequests';
import { assessProjectSampleForLook, type LookSubjectRules } from './projectMethodLookSubject';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';

export interface ProjectSampleSubjectRequest extends LookSubjectRules {
  readonly id: string;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly documents: LibraryProject['documents'];
  readonly markSet?: BrandMarkSet | null;
}

// Keep the original grid, including large camera photos, without an unbounded background decode.
const MAX_SAMPLE_SOURCE_PIXELS = 64_000_000;

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectSampleSubjectRequest | CatalogueRequest>) => void;
  postMessage(result: ProjectSampleSubject | CatalogueResponse): void;
};

scope.onmessage = ({ data }) => {
  // Both callers need the snapshot decoder and subject measurements off the main thread.
  if ('kind' in data) {
    void runCatalogueRequest(data).then(result => scope.postMessage(result), () => scope.postMessage(null));
    return;
  }
  const { id, documents, anchorClipped, markSet, background, projectId, projectCreatedAt } = data;
  // No permission prompt, model port or proof is needed to summarize the original.
  void readProjectMethodSource({ documents }, id, { maxPixels: MAX_SAMPLE_SOURCE_PIXELS })
    .then(async source => {
      const witness = await methodSampleWitness(id, source);
      const classical = witness ? await readPreparedProjectClassical(
        { id: projectId, createdAt: projectCreatedAt, documents }, id, source, witness, anchorClipped,
      ) : undefined;
      return assessProjectSampleForLook(source, { anchorClipped, background }, markSet, classical);
    })
    .then(result => scope.postMessage(result), () => scope.postMessage(null));
};
