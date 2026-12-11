import { decodeProjectPhotoForBrandMarks } from '@/lib/library/projectPhotoBrandRaster';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  assembleBrandMarkSetFromSummaries,
  summarizePhotoForBrandMarks,
  type BrandMarkPhotoSummary,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/marketplace/brandMarks';

/** `index` is the photo's place in the project; with it, the set is assembled in project order whatever order tasks arrive. */
export type ProjectBrandMarkTask = { kind: 'add'; image: BrandMarkRaster; index?: number }
  | { kind: 'add-summary'; summary: BrandMarkPhotoSummary; index?: number }
  | { kind: 'add-ref'; source: LibraryDocumentRef['source']; file?: File; index: number }
  | { kind: 'finish' };
export type ProjectBrandMarkReply = { kind: 'added' } | { kind: 'unreadable' } | { kind: 'finished'; result: BrandMarkSet };

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectBrandMarkTask>) => void;
  postMessage: (reply: ProjectBrandMarkReply) => void;
};

const ordered: BrandMarkPhotoSummary[] = [];
const indexed = new Map<number, BrandMarkPhotoSummary>();
function keep(summary: BrandMarkPhotoSummary, index: number | undefined): void {
  if (index === undefined) ordered.push(summary);
  else indexed.set(index, summary);
}

async function handle(data: ProjectBrandMarkTask, decoded?: Promise<BrandMarkRaster | null>): Promise<ProjectBrandMarkReply> {
  if (data.kind === 'finish') {
    const byIndex = [...indexed.entries()].sort((a, b) => a[0] - b[0]).map(([, summary]) => summary);
    return { kind: 'finished', result: assembleBrandMarkSetFromSummaries([...ordered, ...byIndex]) };
  }
  if (data.kind === 'add-ref') {
    const raster = await decoded;
    if (!raster) return { kind: 'unreadable' };
    keep(summarizePhotoForBrandMarks(raster), data.index);
    return { kind: 'added' };
  }
  keep(data.kind === 'add' ? summarizePhotoForBrandMarks(data.image) : data.summary, data.index);
  return { kind: 'added' };
}

// Decodes start on arrival so several overlap; replies leave in arrival order, which the page relies on.
let chain: Promise<void> = Promise.resolve();
scope.onmessage = ({ data }) => {
  const decoded = data.kind === 'add-ref'
    ? decodeProjectPhotoForBrandMarks({ source: data.source }, data.file).catch(() => null)
    : undefined;
  chain = chain.then(() => handle(data, decoded).catch((): ProjectBrandMarkReply => ({ kind: 'unreadable' })))
    .then(reply => scope.postMessage(reply));
};
