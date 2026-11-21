import {
  assembleBrandMarkSetFromSummaries,
  summarizePhotoForBrandMarks,
  type BrandMarkPhotoSummary,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/marketplace/brandMarks';

export type ProjectBrandMarkTask = { kind: 'add'; image: BrandMarkRaster }
  | { kind: 'add-summary'; summary: BrandMarkPhotoSummary } | { kind: 'finish' };
export type ProjectBrandMarkReply = { kind: 'added' } | { kind: 'finished'; result: BrandMarkSet };

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectBrandMarkTask>) => void;
  postMessage: (reply: ProjectBrandMarkReply) => void;
};

const summaries: BrandMarkPhotoSummary[] = [];
scope.onmessage = ({ data }) => {
  if (data.kind === 'finish') {
    scope.postMessage({ kind: 'finished', result: assembleBrandMarkSetFromSummaries(summaries) });
    return;
  }
  summaries.push(data.kind === 'add' ? summarizePhotoForBrandMarks(data.image) : data.summary);
  scope.postMessage({ kind: 'added' });
};
