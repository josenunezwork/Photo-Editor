import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import { assessProjectSampleSubject, type ProjectSampleSubject } from './projectMethodSampleSubject';

export interface ProjectSampleSubjectRequest {
  readonly id: string;
  readonly documents: LibraryProject['documents'];
  readonly anchorClipped: boolean;
}

// Keep the original grid, including large camera photos, without an unbounded background decode.
const MAX_SAMPLE_SOURCE_PIXELS = 64_000_000;

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectSampleSubjectRequest>) => void;
  postMessage(result: ProjectSampleSubject | null): void;
};

scope.onmessage = ({ data: { id, documents, anchorClipped } }) => {
  // No permission prompt, model port or proof is needed to summarize the original.
  void readProjectMethodSource({ documents }, id, { maxPixels: MAX_SAMPLE_SOURCE_PIXELS })
    .then(source => assessProjectSampleSubject(source, true, anchorClipped))
    .then(result => scope.postMessage(result), () => scope.postMessage(null));
};
