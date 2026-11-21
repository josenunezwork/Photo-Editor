import { createBrandMarkLearner, type BrandMarkRaster, type BrandMarkSet } from '@/lib/marketplace/brandMarks';

export type ProjectBrandMarkTask = { kind: 'add'; image: BrandMarkRaster } | { kind: 'finish' };
export type ProjectBrandMarkReply = { kind: 'added' } | { kind: 'finished'; result: BrandMarkSet };

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectBrandMarkTask>) => void;
  postMessage: (reply: ProjectBrandMarkReply) => void;
};

const learner = createBrandMarkLearner();
scope.onmessage = ({ data }) => {
  if (data.kind === 'add') {
    learner.add(data.image);
    scope.postMessage({ kind: 'added' });
  } else {
    scope.postMessage({ kind: 'finished', result: learner.finish() });
  }
};
