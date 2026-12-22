import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ChevronRight, Search, SlidersHorizontal } from 'lucide-react';
import { Select } from '@/ui/primitives';
import {
  PROJECT_PHOTO_TITLE_LIMIT, type ProjectPhotoCameraOption, type ProjectPhotoDateError,
  type ProjectPhotoFlag, type ProjectPhotoLookStateFilter, type ProjectPhotoQuery, type ProjectPhotoRating,
  type ProjectPhotoShape, type ProjectPhotoSize,
} from './projectPhotoQueryModel';
import {
  PROJECT_PHOTO_QUERY_COPY as COPY, projectPhotoFilterSummary, projectPhotoMinimumRating, projectPhotoShownCount,
} from './projectPhotoQueryCopy';
import { FindFieldKeyCap, PAGE_FIND_FIELD } from './findField';
import { ProjectSourceFilterFields } from './ProjectSourceFilterFields';
import { ProjectPhotoQuickFilters } from './ProjectPhotoQuickFilters';
import type { ProjectSourceInventory } from './projectSourceDiscoveryModel';
import { isProjectDetailDisclosureFocused, registerProjectDetailEscapeLayer } from './projectDetailEscape';
import { PROJECT_TOOLBAR_GHOST } from './projectToolbarStyles';

const SIZE_OPTIONS = [
  { value: 'any', label: COPY.anySize }, { value: 'under-500', label: COPY.under500 },
  { value: 'under-1000', label: COPY.under1000 }, { value: '1000-or-larger', label: COPY.atLeast1000 },
];
const SHAPE_OPTIONS = [
  { value: 'any', label: COPY.anyShape }, { value: 'square', label: COPY.square },
  { value: 'wide', label: COPY.wide }, { value: 'tall', label: COPY.tall },
];
const LOOK_STATE_OPTIONS = [
  { value: 'any', label: COPY.anyLookState }, { value: 'kept', label: COPY.keptLook },
  { value: 'ready', label: COPY.readyLook }, { value: 'held', label: COPY.heldLook }, { value: 'needs-check', label: COPY.needsCheckLook },
  { value: 'fixed', label: COPY.fixedLook }, { value: 'none', label: COPY.noLookYet },
];
const FLAG_OPTIONS = [
  { value: 'any', label: COPY.anyFlag }, { value: 'pick', label: COPY.pick },
  { value: 'reject', label: COPY.reject }, { value: 'unflagged', label: COPY.unflagged },
];
const RATING_OPTIONS = [
  { value: 'any', label: COPY.anyRating }, { value: 'unrated', label: COPY.unrated },
  ...[1, 2, 3, 4, 5].map(value => ({ value: value.toString(), label: projectPhotoMinimumRating(value) })),
];
const CAPTURE_OPTIONS = [
  { value: 'any', label: COPY.anyCapture }, { value: 'known', label: COPY.knownCapture },
  { value: 'unknown', label: COPY.unknownCapture },
];
const FIELD_CLASS = 'control-field focus-ring h-7 min-w-0 w-full rounded bg-control-fill px-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11';
/** The search field in the grid toolbar: the same quiet filled well as SearchInput, lined up with Back and the photos. */
const SEARCH_CLASS = 'peer control-field focus-ring h-7 w-full min-w-0 rounded bg-control-fill pl-8 pr-2 placeholder-shown:pr-7 text-[12px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover focus:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11';

function hasActiveMoreFilters(query: ProjectPhotoQuery): boolean {
  return query.flag === 'unflagged'
    || (typeof query.rating === 'number' && query.rating !== 4)
    || query.camera !== 'any'
    || query.capture !== 'any'
    || query.from !== '' || query.fromInvalid || query.to !== '' || query.toInvalid
    || query.source !== 'any'
    || query.structure !== 'any'
    || query.versions !== 'any';
}

/** Number of active filters hidden inside the collapsed Filters drawer (excludes always-visible quick chips). */
export function activeNonTitleFilterCount(query: ProjectPhotoQuery): number {
  let count = 0;
  if (query.size !== 'any' && query.size !== 'under-1000') count += 1;
  if (query.shape !== 'any') count += 1;
  if (query.lookState !== 'any' && query.lookState !== 'needs-check') count += 1;
  if (query.flag === 'unflagged') count += 1;
  if (typeof query.rating === 'number' && query.rating !== 4) count += 1;
  if (query.camera !== 'any') count += 1;
  if (query.capture !== 'any') count += 1;
  if (query.from !== '' || query.fromInvalid || query.to !== '' || query.toInvalid) count += 1;
  if (query.source !== 'any') count += 1;
  if (query.structure !== 'any') count += 1;
  if (query.versions !== 'any') count += 1;
  return count;
}

interface ProjectPhotoFilterBarProps {
  query: ProjectPhotoQuery;
  active: boolean;
  expanded: boolean;
  dateError: ProjectPhotoDateError;
  resetVersion: number;
  cameraOptions: ProjectPhotoCameraOption[];
  sourceInventory: ProjectSourceInventory;
  shown: number;
  total: number;
  photosOnly: boolean;
  titleInputRef: RefObject<HTMLInputElement>;
  onChange: (patch: Partial<ProjectPhotoQuery>) => void;
  onClear: () => void;
  onExpandedChange: (expanded: boolean) => void;
  /** Enter or Down in the search field: move to the first photo shown. */
  onGoToPhotos?: () => void;
  stackGridControls?: boolean;
  /** Grid controls share the row so there is more room for the photos. */
  children?: ReactNode;
}

export function ProjectPhotoFilterBar({ query, active, expanded, dateError, resetVersion, cameraOptions, sourceInventory, shown, total, photosOnly,
  titleInputRef, onChange, onClear, onExpandedChange, onGoToPhotos, stackGridControls, children }: ProjectPhotoFilterBarProps) {
  const titleId = useId();
  const disclosureId = useId();
  const disclosureRef = useRef<HTMLButtonElement>(null);
  const advancedId = useId();
  const [advanced, setAdvanced] = useState(() => expanded && hasActiveMoreFilters(query));
  const [prevExpanded, setPrevExpanded] = useState(expanded);
  if (expanded !== prevExpanded) {
    setPrevExpanded(expanded);
    if (expanded && hasActiveMoreFilters(query)) setAdvanced(true);
  }
  const dateHelpId = useId();
  const dateErrorId = useId();
  const summary = projectPhotoFilterSummary(query);
  const count = projectPhotoShownCount(shown, total);
  const activeFilterCount = activeNonTitleFilterCount(query);
  const summaryShown = summary !== '' && activeFilterCount > 0;
  const lookStateOptions = query.lookState === 'left-alone'
    ? [...LOOK_STATE_OPTIONS, { value: 'left-alone', label: COPY.leftAloneLook }]
    : query.lookState === 'usual-choice'
      ? [...LOOK_STATE_OPTIONS, { value: 'usual-choice', label: COPY.usualChoiceLook }]
      : query.lookState === 'changed-since-export'
        ? [...LOOK_STATE_OPTIONS, { value: 'changed-since-export', label: COPY.changedSinceExport }]
        : LOOK_STATE_OPTIONS;
  const showSourceFields = sourceInventory.linkedFiles + sourceInventory.cloudPlaceholders + sourceInventory.otherDeviceFiles > 0
    || query.source !== 'any' || query.structure !== 'any' || query.versions !== 'any';
  useEffect(() => {
    if (!expanded) return;
    return registerProjectDetailEscapeLayer(2, () => {
      const button = disclosureRef.current;
      if (button && isProjectDetailDisclosureFocused(button)) button.focus();
      onExpandedChange(false);
      return true;
    }, () => disclosureRef.current);
  }, [expanded, onExpandedChange]);
  const changeFrom = (event: FormEvent<HTMLInputElement>) => onChange({ from: event.currentTarget.value, fromInvalid: !event.currentTarget.validity.valid });
  const changeTo = (event: FormEvent<HTMLInputElement>) => onChange({ to: event.currentTarget.value, toInvalid: !event.currentTarget.validity.valid });
  return (
    <div className="min-w-0 space-y-2" data-project-photo-query="true">
      {/* Always free to wrap: the row's width is the pane's, not the window's, so with Ask open beside the page a
          one-line row ran off the edge ("Select Photos" cut to "Sele") while the title row above still fitted. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-project-grid-toolbar="true">
        <div className="relative w-[240px] min-w-[160px] shrink">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <label className="sr-only" htmlFor={titleId}>{COPY.titleLabel}</label>
          <input {...PAGE_FIND_FIELD} aria-keyshortcuts="/" className={SEARCH_CLASS} data-project-photo-title="true" id={titleId} maxLength={PROJECT_PHOTO_TITLE_LIMIT}
            onChange={event => onChange({ title: event.currentTarget.value })}
            onKeyDown={event => {
              const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
              // With a modifier, Down moves or extends the caret as in any text field.
              const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
              if ((event.key === 'Enter' || event.key === 'ArrowDown') && plain && !composing && shown > 0 && onGoToPhotos) {
                event.preventDefault();
                onGoToPhotos();
              }
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              if (composing) return;
              // As in the Hub's search: the first Escape clears, the next leaves the field. It never leaves the project.
              event.preventDefault();
              if (query.title) onChange({ title: '' });
              else event.currentTarget.blur();
            }}
            placeholder={photosOnly ? COPY.photoTitlePlaceholder : COPY.titlePlaceholder} ref={titleInputRef} type="text" value={query.title} />
          {query.title ? null : <FindFieldKeyCap />}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button aria-controls={disclosureId} aria-expanded={expanded} className={PROJECT_TOOLBAR_GHOST}
            data-project-photo-disclosure="true" onClick={() => onExpandedChange(!expanded)} ref={disclosureRef} type="button">
            <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />{COPY.filters}
            {!expanded && activeFilterCount > 0 ? (
              <span
                className="numeric inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-surface px-1 text-[11px] font-medium leading-none text-primary"
                data-project-photo-filter-count="true"
              >
                {activeFilterCount}
              </span>
            ) : null}
            {expanded ? <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-muted" />}
          </button>
          {/* With nothing shown, the empty message below carries the one Clear Filters button. */}
          {active && shown > 0 ? <button className={PROJECT_TOOLBAR_GHOST} data-project-photo-clear="true" type="button"
            onClick={() => { titleInputRef.current?.focus(); onClear(); }}>{COPY.clear}</button> : null}
          <p aria-atomic="true" aria-live="polite" className={count ? 'numeric whitespace-nowrap px-1 text-[11px] text-secondary' : 'sr-only'}
            data-project-photo-count="true">
            {count}
          </p>
        </div>
        {children ? <div className={stackGridControls ? 'flex basis-full flex-wrap items-center gap-x-4 gap-y-2' : 'contents'}>{children}</div> : null}
      </div>
      {summaryShown ? <p className="break-words text-[11px] text-secondary" data-project-photo-summary="true">{summary}</p> : null}
      {dateError ? <p className="rounded border border-danger bg-danger-surface px-2 py-1.5 text-[12px] text-primary"
        id={dateErrorId} role="alert">{dateError === 'inverted' ? COPY.invertedDates : COPY.invalidDates(photosOnly)}</p> : null}
      {/* The summary line already names every pressed chip, so the pressed-chip row is drawn only without it. */}
      {expanded || summaryShown ? null : <ProjectPhotoQuickFilters onChange={onChange} pressedOnly query={query} />}
      <div hidden={!expanded} id={disclosureId}>
        <ProjectPhotoQuickFilters onChange={onChange} query={query} />
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-[11px] text-secondary">{COPY.size}:</span>
            <Select className="w-[168px] [@media(pointer:coarse)]:min-h-11" label={COPY.size} options={SIZE_OPTIONS}
              onChange={value => onChange({ size: value as ProjectPhotoSize })} value={query.size} /></div>
          <div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-[11px] text-secondary">{COPY.shape}:</span>
            <Select className="w-[168px] [@media(pointer:coarse)]:min-h-11" label={COPY.shape} options={SHAPE_OPTIONS}
              onChange={value => onChange({ shape: value as ProjectPhotoShape })} value={query.shape} /></div>
          <div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-[11px] text-secondary">{COPY.lookState}:</span>
            <Select className="w-[168px] [@media(pointer:coarse)]:min-h-11" label={COPY.lookState} options={lookStateOptions}
              onChange={value => onChange({ lookState: value as ProjectPhotoLookStateFilter })} value={query.lookState} /></div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button aria-controls={advancedId} aria-expanded={advanced} className={PROJECT_TOOLBAR_GHOST}
            onClick={() => setAdvanced(!advanced)} type="button">
            {COPY.moreFilters}
            {advanced ? <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-muted" />}
          </button>
        </div>
        <div hidden={!advanced} id={advancedId}>
          {/* Remount only on explicit clearing so native date segments with an empty value cannot retain a partial entry. */}
          <div aria-label={COPY.group} className="mt-2 rounded-panel bg-panel p-3" key={resetVersion} role="group">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.flag}</span>
                <Select className="w-full [@media(pointer:coarse)]:min-h-11" label={COPY.flag} options={FLAG_OPTIONS}
                  onChange={value => onChange({ flag: value as ProjectPhotoFlag })} value={query.flag} /></div>
              <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.rating}</span>
                <Select className="w-full [@media(pointer:coarse)]:min-h-11" label={COPY.rating} options={RATING_OPTIONS}
                  onChange={value => onChange({ rating: (value === 'any' || value === 'unrated' ? value : Number(value)) as ProjectPhotoRating })}
                  value={query.rating.toString()} /></div>
              <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.camera}</span>
                <Select className="w-full [@media(pointer:coarse)]:min-h-11" label={COPY.camera}
                  options={[{ value: 'any', label: COPY.anyCamera }, { value: 'unknown', label: COPY.unknownCamera }, ...cameraOptions]}
                  onChange={value => onChange({ camera: value })} value={query.camera} /></div>
              <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.capture}</span>
                <Select className="w-full [@media(pointer:coarse)]:min-h-11" label={COPY.capture} options={CAPTURE_OPTIONS}
                  onChange={value => onChange({ capture: value as ProjectPhotoQuery['capture'] })} value={query.capture} /></div>
              <label className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.from}</span>
                <input aria-describedby={dateError ? `${dateHelpId} ${dateErrorId}` : dateHelpId} aria-invalid={dateError !== null}
                  className={FIELD_CLASS} data-project-photo-from="true" max="9999-12-31" min="0001-01-01"
                  onChange={changeFrom} onInput={changeFrom}
                  type="date" value={query.from} /></label>
              <label className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.to}</span>
                <input aria-describedby={dateError ? `${dateHelpId} ${dateErrorId}` : dateHelpId} aria-invalid={dateError !== null}
                  className={FIELD_CLASS} data-project-photo-to="true" max="9999-12-31" min="0001-01-01"
                  onChange={changeTo} onInput={changeTo}
                  type="date" value={query.to} /></label>
            </div>
            <p className="mt-2 text-[11px] leading-4 text-secondary" id={dateHelpId}>{COPY.dateHelp(photosOnly)}</p>
            <p className="mt-1 text-[11px] leading-4 text-secondary">{COPY.metadataHelp(photosOnly)}</p>
            {showSourceFields ? <ProjectSourceFilterFields query={query} inventory={sourceInventory} onChange={onChange} /> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
