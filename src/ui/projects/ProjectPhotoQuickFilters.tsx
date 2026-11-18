import type { ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';

export function ProjectPhotoQuickFilters({ query, onChange }: Readonly<{
  query: ProjectPhotoQuery;
  onChange: (patch: Partial<ProjectPhotoQuery>) => void;
}>) {
  const chips = [
    { label: COPY.picks, pressed: query.flag === 'pick', patch: { flag: query.flag === 'pick' ? 'any' : 'pick' } },
    { label: COPY.rejects, pressed: query.flag === 'reject', patch: { flag: query.flag === 'reject' ? 'any' : 'reject' } },
    { label: COPY.fourStars, pressed: query.rating === 4, patch: { rating: query.rating === 4 ? 'any' : 4 } },
    { label: COPY.unrated, pressed: query.rating === 'unrated', patch: { rating: query.rating === 'unrated' ? 'any' : 'unrated' } },
    { label: COPY.under1000, pressed: query.size === 'under-1000', patch: { size: query.size === 'under-1000' ? 'any' : 'under-1000' } },
    { label: COPY.needsCheckLook, pressed: query.lookState === 'needs-check', patch: { lookState: query.lookState === 'needs-check' ? 'any' : 'needs-check' } },
  ] satisfies { label: string; pressed: boolean; patch: Partial<ProjectPhotoQuery> }[];
  return <div aria-label={COPY.quickFilters} className="flex flex-wrap items-center gap-1.5" role="group">
    {chips.map(chip => <button aria-pressed={chip.pressed}
      className="focus-ring h-8 whitespace-nowrap rounded-full border border-border bg-input px-3 text-[12px] text-secondary hover:bg-hover aria-pressed:border-accent aria-pressed:bg-accent-surface aria-pressed:text-primary"
      key={chip.label} onClick={() => onChange(chip.patch)} type="button">{chip.label}</button>)}
  </div>;
}
