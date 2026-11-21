import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import type { ProjectMethodSizeGroup, ProjectMethodSizeSplit } from './projectMethodSizing';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';

const EVIDENCE_LIMIT = 4;
const OTHERS_EVIDENCE_LIMIT = 3;

function ThumbnailStrip({ ids, documentById, limit = EVIDENCE_LIMIT, heightClass = 'h-16 w-16' }: {
  readonly ids: readonly string[];
  readonly documentById: ReadonlyMap<string, LibraryDocumentRef>;
  readonly limit?: number;
  readonly heightClass?: string;
}) {
  const refs = ids.slice(0, limit).flatMap(id => documentById.get(id) ?? []);
  return refs.length ? <div className="flex flex-wrap gap-1.5">
    {refs.map(ref => <span className={`grid ${heightClass} shrink-0 place-items-center overflow-hidden rounded border border-border bg-input p-1`} key={ref.id}>
      <LibraryThumbnailImage alt={ref.title} className="max-h-full max-w-full object-contain" fallback={null}
        value={ref.thumbnail} wrapperClassName="flex h-full w-full items-center justify-center" />
    </span>)}
  </div> : null;
}

export function ProjectMethodMixedSizesPrompt({ split, documentById, onChooseGroup, onUseOneSize }: {
  readonly split: ProjectMethodSizeSplit;
  readonly documentById: ReadonlyMap<string, LibraryDocumentRef>;
  readonly onChooseGroup: (group: ProjectMethodSizeGroup) => void;
  readonly onUseOneSize: () => void;
}) {
  const counts = new Map<number, number>();
  for (const group of split.groups) counts.set(group.photoIds.length, (counts.get(group.photoIds.length) ?? 0) + 1);
  const includedCount = split.groups.reduce((sum, group) => sum + group.photoIds.length, 0);
  return <div className="grid gap-3" data-project-method-size-split="true">
    <p className="text-[12px] text-primary">
      {COPY.mixedSizesLead(split.groups.map(group => ({
        count: group.photoIds.length,
        width: group.displaySize.width,
        height: group.displaySize.height,
      })))}
    </p>
    <div className="grid gap-2.5 sm:grid-cols-2">
      {split.groups.map((group, index) => {
        const count = group.photoIds.length;
        const duplicateCount = (counts.get(count) ?? 0) > 1;
        const { width, height } = group.displaySize;
        return <div className="grid content-between gap-2.5 rounded border border-border bg-panel-raised p-3"
          data-project-method-size-group={`${width}:${height}`} key={`${width}:${height}-${index}`}>
          <div className="grid gap-2">
            <p className="text-[12px] font-medium tabular-nums text-primary">{COPY.mixedSizesGroupSummary(count, width, height)}</p>
            <ThumbnailStrip documentById={documentById} ids={group.photoIds} />
          </div>
          <button className={`${index === 0 ? PRIMARY : BUTTON} w-fit`} onClick={() => onChooseGroup(group)} type="button">
            {COPY.startWithSizeGroup(count, duplicateCount, width, height)}
          </button>
        </div>;
      })}
    </div>
    {split.otherIds.length ? <div className="flex flex-wrap items-center gap-2.5 rounded border border-border bg-panel-raised px-3 py-2">
      <ThumbnailStrip documentById={documentById} heightClass="h-10 w-12" ids={split.otherIds} limit={OTHERS_EVIDENCE_LIMIT} />
      <p className="text-[11px] text-secondary">{COPY.mixedSizesOthers(split.otherIds.length)}</p>
    </div> : null}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button className={BUTTON} onClick={onUseOneSize} type="button">{COPY.useOneSizeForAll}</button>
      <p className="text-[11px] text-secondary">{COPY.oneSizeForGroupCount(includedCount)}</p>
    </div>
  </div>;
}

export function ProjectMethodUncoveredSizeGroups({ groups, donorName, donorSize, documentById, onStartGroup }: {
  readonly groups: readonly ProjectMethodSizeGroup[];
  readonly donorName: string;
  readonly donorSize: Size;
  readonly documentById: ReadonlyMap<string, LibraryDocumentRef>;
  readonly onStartGroup: (group: ProjectMethodSizeGroup) => void;
}) {
  if (!groups.length) return null;
  const donorArea = donorSize.width * donorSize.height;
  return <div className="grid gap-2" data-project-method-uncovered-sizes="true">
    {groups.map((group, index) => {
      const count = group.photoIds.length;
      const { width, height } = group.displaySize;
      const groupArea = width * height;
      const label = groupArea < donorArea ? COPY.applyLookToSmaller(count)
        : groupArea > donorArea ? COPY.applyLookToLarger(count)
          : COPY.applyLookToSizeGroup(count, width, height);
      return <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-panel-raised p-3"
        data-project-method-uncovered-group={`${width}:${height}`} key={`${width}:${height}-${index}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <ThumbnailStrip documentById={documentById} heightClass="h-11 w-11" ids={group.photoIds} />
          <div className="min-w-0">
            <p className="text-[12px] font-medium tabular-nums text-primary">{COPY.mixedSizesGroupSummary(count, width, height)}</p>
            <p className="text-[11px] text-secondary">{COPY.unmatchedSizeGroupHint(donorName, group.size.width, group.size.height)}</p>
          </div>
        </div>
        <button className={PRIMARY} onClick={() => onStartGroup(group)} type="button">{label}</button>
      </div>;
    })}
  </div>;
}
