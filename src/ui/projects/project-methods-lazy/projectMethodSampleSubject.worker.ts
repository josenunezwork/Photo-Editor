import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import { assessProjectSampleSubject, type ProjectSampleSubject } from './projectMethodSampleSubject';

export interface ProjectSampleSubjectRequest {
  readonly id: string;
  readonly documents: LibraryProject['documents'];
}

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectSampleSubjectRequest>) => void;
  postMessage(result: ProjectSampleSubject | null): void;
};

scope.onmessage = ({ data: { id, documents } }) => {
  // No permission prompt, model port or proof is needed to summarize the original.
  void readProjectMethodSource({ documents }, id).then(source => assessProjectSampleSubject(source, true))
    .then(result => scope.postMessage(result), () => scope.postMessage(null));
};
