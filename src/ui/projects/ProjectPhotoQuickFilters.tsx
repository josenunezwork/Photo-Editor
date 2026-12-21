import type { ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';

export function ProjectPhotoQuickFilters({ query, onChange, pressedOnly = false }: Readonly<{
  query: ProjectPhotoQuery;
  onChange: (patch: Partial<ProjectPhotoQuery>) => void;
  /** Collapsed bar: show only the chips that are pressed, and nothing when none is. */
  pressedOnly?: boolean;
}>) {
  const chips = [
    { label: COPY.picks, pressed: query.flag === 'pick', patch: { flag: query.flag === 'pick' ? 'any' : 'pick' } },
    { label: COPY.rejects, pressed: query.flag === 'reject', patch: { flag: query.flag === 'reject' ? 'any' : 'reject' } },
    { label: COPY.fourStars, pressed: query.rating === 4, patch: { rating: query.rating === 4 ? 'any' : 4 } },
    { label: COPY.unrated, pressed: query.rating === 'unrated', patch: { rating: query.rating === 'unrated' ? 'any' : 'unrated' } },
    { label: COPY.under1000, pressed: query.size === 'under-1000', patch: { size: query.size === 'under-1000' ? 'any' : 'under-1000' } },
    { label: COPY.needsCheckLook, pressed: query.lookState === 'needs-check', patch: { lookState: query.lookState === 'needs-check' ? 'any' : 'needs-check' } },
  ] satisfies { label: string; pressed: boolean; patch: Partial<ProjectPhotoQuery> }[];
  const shown = pressedOnly ? chips.filter(chip => chip.pressed) : chips;
  if (shown.length === 0) return null;
  return <div aria-label={COPY.quickFilters} className="flex flex-wrap items-center gap-1.5" role="group">
    {shown.map(chip => <button aria-pressed={chip.pressed}
      className="focus-ring h-6 whitespace-nowrap rounded-full border border-transparent bg-transparent px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary [@media(pointer:coarse)]:min-h-11"
      key={chip.label} onClick={() => onChange(chip.patch)} type="button">{chip.label}</button>)}
  </div>;
}
