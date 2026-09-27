import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import {
  createProjectTargetCriteriaV1,
  fingerprintProjectTargetCriteriaV1,
  resolveProjectTargetCriteriaV1,
  type ProjectTargetCriteriaCountsV1,
  type ProjectTargetCriteriaResolutionV1,
  type ProjectTargetCriteriaV1,
} from '@/lib/automation/project/projectTargetCriteria';
import {
  createProjectMissionScopeV1,
  type ProjectMissionScopeV1,
} from '@/lib/automation/project/projectMissionScope';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { BatchTreatmentJourney } from '@/ui/automation/shared/BatchTreatmentJourney';
import { formatProjectTargetCriteriaReview } from './projectTargetCriteriaReview';
import { normalizeProjectMissionGoal, PROJECT_MISSION_GOAL_MAX_CHARS, projectMissionTextHasUnsafeControls } from './projectMissionModel';
import { fnv1a64 } from '@/lib/automation/core/fnv1a64';

export { normalizeProjectMissionGoal } from './projectMissionModel';

// Keep the local-companion client graph out of every production artifact. Vite
// replaces DEV at build time, allowing Rollup to remove this dynamic branch
// (and the development-only helper chunk) entirely from static builds.
const DevelopmentCriteriaPlanner = import.meta.env.DEV
  ? lazy(async () => {
      const module = await import('./ProjectMissionDevelopmentCriteriaPlanner');
      return { default: module.ProjectMissionDevelopmentCriteriaPlanner };
    })
  : null;

export const PROJECT_MISSION_TARGET_PAGE_SIZE = 25;

export interface ProjectMissionHandoff {
  readonly goal: string;
  /** Immutable local selection provenance. It is correlation material, never execution authority. */
  readonly scope: ProjectMissionScopeV1;
  readonly criteria: ProjectTargetCriteriaV1;
  /** Exact selected local targets, retained in the Library project’s own order. */
  readonly selectedTargetIds: readonly string[];
  /** An exact member of selectedTargetIds that has a local thumbnail. */
  readonly representativeTargetId: string;
  /** Correlation-only criteria aid; it is not approval or execution authority. */
  readonly criteriaFingerprint: string;
  /** Detached local review counts for the parent’s integration banner. */
  readonly counts: ProjectTargetCriteriaCountsV1;
}

export interface ProjectMissionWorkspaceProps {
  readonly project: LibraryProject;
  /** The last confirmed local mission, retained only while this workspace is openable. */
  readonly initialHandoff?: ProjectMissionHandoff | null;
  readonly onBack: () => void;
  readonly onConfirm: (handoff: ProjectMissionHandoff) => void;
  /** Development-only helper activity; this remains separate from treatment planning. */
  readonly onPlanningChange?: (planning: boolean) => void;
  /** The parent controls whether the development helper may be rendered. */
  readonly showCriteriaPlanner?: boolean;
}

export const PROJECT_MISSION_COPY = Object.freeze({
  boundary:
    'Create a one-time local Batch Treatment mission from images currently in this Library project, not a watched folder. Manual matching makes zero provider requests.',
  preservation:
    'Originals are never overwritten. Later approval creates new PNG copies through browser download requests.',
  freeze:
    'Freezing records this exact local match set for one later review. Changing rules requires a new freeze.',
});

/** A project thumbnail is display and preview authority only when it is a bounded local image data URL. */
export function projectMissionPreviewIsAvailable(
  thumbnail: string | null | undefined,
): thumbnail is string {
  return isBoundedLocalLibraryThumbnail(thumbnail);
}

function projectMissionBlockedReasonFromState(
  goal: string,
  selectedTargetCount: number,
  representativeTargetId: string | null,
  representativeIsValid: boolean,
): string | null {
  if (!normalizeProjectMissionGoal(goal))
    return 'Describe the bounded treatment goal before confirming.';
  if (selectedTargetCount === 0)
    return 'Adjust the local match rules to select at least one available image.';
  if (!representativeTargetId || !representativeIsValid)
    return 'Choose one selected previewable test photo before confirming.';
  return null;
}

export function projectMissionBlockedReason(
  goal: string,
  resolution: ProjectTargetCriteriaResolutionV1,
  representativeTargetId: string | null,
  documents: readonly LibraryDocumentRef[],
): string | null {
  const representative = documents.find(
    (document) => document.id === representativeTargetId,
  );
  return projectMissionBlockedReasonFromState(
    goal,
    resolution.selectedIds.length,
    representativeTargetId,
    Boolean(
      representativeTargetId &&
      resolution.selectedIds.includes(representativeTargetId) &&
      projectMissionPreviewIsAvailable(representative?.thumbnail),
    ),
  );
}

/**
 * Detaches the reviewed local selection into one closed scope before handing it
 * to AI Treatment. The legacy-shaped fields below are projections of that
 * scope, never a second calculation or selection authority.
 */
export function createProjectMissionHandoff(
  goal: string,
  resolution: ProjectTargetCriteriaResolutionV1,
  representativeTargetId: string | null,
  documents: readonly LibraryDocumentRef[],
): ProjectMissionHandoff | null {
  if (
    projectMissionBlockedReason(
      goal,
      resolution,
      representativeTargetId,
      documents,
    )
  )
    return null;
  const normalizedGoal = normalizeProjectMissionGoal(goal);
  if (!normalizedGoal || !representativeTargetId) return null;
  try {
    // Construct once: createProjectMissionScopeV1 re-resolves against the
    // current project and freezes/detaches its closed provenance.
    const scope = createProjectMissionScopeV1(
      resolution.criteria,
      representativeTargetId,
      documents,
    );
    // Counts are display-only summary material. Never accept a stale or forged
    // resolution count beside the scope that controls the exact target IDs.
    if (scope.selectedTargetCount !== resolution.counts.selected) return null;
    return Object.freeze({
      goal: normalizedGoal,
      scope,
      criteria: scope.criteria,
      selectedTargetIds: scope.documentRefIds,
      representativeTargetId: scope.representativeDocumentRefId,
      criteriaFingerprint: scope.criteriaFingerprint,
      counts: Object.freeze({ ...resolution.counts }),
    });
  } catch {
    return null;
  }
}

function defaultCriteria(): ProjectTargetCriteriaV1 {
  return createProjectTargetCriteriaV1({
    match: 'all',
    predicates: [],
    order: 'project-order',
    take: null,
  });
}

function projectMissionResolutionError(error: unknown): string {
  if (error instanceof RangeError) {
    return error.message;
  }
  if (error instanceof TypeError) {
    return 'This project’s local image list is invalid or incomplete. Refresh the Library project, then try matching again.';
  }
  return 'Local matching could not safely read this project. Refresh the Library project, then try again.';
}

function documentState(document: LibraryDocumentRef | undefined): string {
  if (!document) return 'Unavailable';
  if (document.source.kind === 'placeholder')
    return 'Unavailable on this device';
  if (!projectMissionPreviewIsAvailable(document.thumbnail))
    return 'Missing preview';
  return document.source.kind === 'handle' ? 'Original file' : 'Local snapshot';
}

/**
 * Small invalidation witness for the optional development Rule Helper. It is
 * correlation only and deliberately hashes metadata instead of retaining IDs,
 * titles, or thumbnail material in the helper component.
 */
function projectMissionPlannerProjectWitness(
  project: LibraryProject,
): string {
  const metadata = JSON.stringify({
    documents: project.documents.map((document) => ({
      addedAt: document.addedAt,
      flag: document.flag ?? null,
      height: document.height,
      id: document.id,
      layerCount: document.layerCount,
      previewable: projectMissionPreviewIsAvailable(document.thumbnail),
      rating: document.rating ?? null,
      sourceKind: document.source.kind,
      title: document.title,
      width: document.width,
    })),
    projectId: project.id,
    projectUpdatedAt: project.updatedAt,
  });
  return `project-mission-project-v1:${fnv1a64(metadata)}`;
}

function criteriaWithPredicate(
  criteria: ProjectTargetCriteriaV1,
  field: 'flag' | 'rating' | 'orientation' | 'source-kind' | 'title',
  value: string,
): ProjectTargetCriteriaV1 {
  const remaining = criteria.predicates.filter(
    (predicate) => predicate.field !== field,
  );
  if (!value)
    return createProjectTargetCriteriaV1({
      ...criteria,
      predicates: remaining,
    });
  const predicate =
    field === 'flag'
      ? { field, operator: 'eq', value }
      : field === 'rating'
        ? { field, operator: 'gte', value: Number(value) }
        : field === 'orientation' || field === 'source-kind'
          ? { field, operator: 'eq', value }
          : { field, operator: 'contains', value };
  return createProjectTargetCriteriaV1({
    ...criteria,
    predicates: [...remaining, predicate],
  });
}

function predicateValue(
  criteria: ProjectTargetCriteriaV1,
  field: 'flag' | 'rating' | 'orientation' | 'source-kind' | 'title',
): string {
  const predicate = criteria.predicates.find(
    (candidate) => candidate.field === field,
  );
  return predicate && 'value' in predicate ? String(predicate.value) : '';
}

const ADVANCED_RATING_RULE_VALUE = '__advanced-rating-rule__';

/** The quick title input can faithfully express only a contains predicate. */
function projectMissionTitleQuickValue(
  criteria: ProjectTargetCriteriaV1,
): string {
  const predicate = criteria.predicates.find(
    (candidate) => candidate.field === 'title',
  );
  return predicate?.operator === 'contains' ? predicate.value : '';
}

/** The quick control can faithfully express only “at least” ratings (and exact five stars). */
function projectMissionRatingQuickValue(
  criteria: ProjectTargetCriteriaV1,
): string {
  const predicate = criteria.predicates.find(
    (candidate) => candidate.field === 'rating',
  );
  if (!predicate) return '';
  if (predicate.operator === 'gte') return String(predicate.value);
  if (predicate.operator === 'eq' && predicate.value === 5) return '5';
  return ADVANCED_RATING_RULE_VALUE;
}

const PATH_LIKE_TITLE =
  /[\\/]|(?:^|\s)~|(?:^|[^.])\.\.(?:[^.]|$)|^[A-Za-z]:|^[A-Za-z][A-Za-z0-9+.-]*:\/\//u;

/**
 * Admission guards for the two free-text criteria drafts. Both gate
 * confirmation (see `criteriaInputError`), and the title guard is the boundary
 * that keeps a path or URL literal out of a rule the optional Rule Helper may
 * be asked to interpret.
 *
 * Deliberately exported with no current out-of-file consumer: this module's
 * convention is that its admission logic is exported so the colocated test can
 * assert it (`projectMissionPreviewIsAvailable`, `normalizeProjectMissionGoal`
 * and `projectMissionBlockedReason` all are). These two have no coverage yet;
 * un-exporting them would cement that gap rather than record it.
 */
export function projectMissionTitleDraftError(value: string): string | null {
  if (!value) return null;
  if (value.normalize('NFC').length > 128 || projectMissionTextHasUnsafeControls(value))
    return 'Use a short local title literal.';
  if (PATH_LIKE_TITLE.test(value))
    return 'Use local title text, not a path or URL.';
  return null;
}

export function projectMissionMaximumDraftError(value: string): string | null {
  if (!value) return null;
  if (!/^[1-9]\d{0,3}$/u.test(value))
    return 'Enter a whole number from 1 through 1000, or leave this blank.';
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 && number <= 1000
    ? null
    : 'Enter a whole number from 1 through 1000, or leave this blank.';
}

function CriteriaControls({
  criteria,
  maximumDraft,
  onChange,
  onMaximumDraftChange,
  onTitleDraftChange,
  titleDraft,
}: {
  readonly criteria: ProjectTargetCriteriaV1;
  readonly maximumDraft: string;
  readonly onChange: (criteria: ProjectTargetCriteriaV1) => void;
  readonly onMaximumDraftChange: (value: string) => void;
  readonly onTitleDraftChange: (value: string) => void;
  readonly titleDraft: string;
}) {
  const setPredicate = (
    field: 'flag' | 'rating' | 'orientation' | 'source-kind' | 'title',
    value: string,
  ) => onChange(criteriaWithPredicate(criteria, field, value));
  const titlePredicate = criteria.predicates.find(
    (candidate) => candidate.field === 'title',
  );
  const hasAdvancedTitleRule = Boolean(
    titlePredicate && titlePredicate.operator !== 'contains',
  );
  const titleError = projectMissionTitleDraftError(titleDraft);
  const maximumError = projectMissionMaximumDraftError(maximumDraft);
  return (
    <fieldset
      className="grid w-full min-w-0 gap-3 rounded border border-border bg-input p-3"
      aria-label="Local match rules"
    >
      <legend className="px-1 text-[12px] font-medium text-primary">
        Local Match Rules
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>Flag</span>
          <select
            aria-label="Flag rule"
            className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-primary"
            onChange={(event) => setPredicate('flag', event.target.value)}
            value={predicateValue(criteria, 'flag')}
          >
            <option value="">Any flag</option>
            <option value="pick">Picked</option>
            <option value="reject">Rejected</option>
            <option value="unflagged">Unflagged</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>At least rating</span>
          <select
            aria-label="At least rating rule"
            className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-primary"
            onChange={(event) => setPredicate('rating', event.target.value)}
            value={projectMissionRatingQuickValue(criteria)}
          >
            <option value="">Any rating</option>
            <option value="1">1+ stars</option>
            <option value="2">2+ stars</option>
            <option value="3">3+ stars</option>
            <option value="4">4+ stars</option>
            <option value="5">5 stars</option>
            <option disabled value={ADVANCED_RATING_RULE_VALUE}>
              Advanced rating rule — see Current Local Rules
            </option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>Orientation</span>
          <select
            aria-label="Orientation rule"
            className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-primary"
            onChange={(event) =>
              setPredicate('orientation', event.target.value)
            }
            value={predicateValue(criteria, 'orientation')}
          >
            <option value="">Any orientation</option>
            <option value="landscape">Landscape</option>
            <option value="portrait">Portrait</option>
            <option value="square">Square</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>Source kind</span>
          <select
            aria-label="Source kind rule"
            className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-primary"
            onChange={(event) =>
              setPredicate('source-kind', event.target.value)
            }
            value={predicateValue(criteria, 'source-kind')}
          >
            <option value="">Any local source</option>
            <option value="handle">Original file</option>
            <option value="snapshot">Local snapshot</option>
          </select>
        </label>
      </div>
      {hasAdvancedTitleRule ? (
        <div className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>Title rule</span>
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded border border-border bg-panel px-2 py-1.5">
            <span>Advanced title rule active—see Current Local Rules</span>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[11px] font-medium text-primary hover:bg-hover"
              onClick={() => {
                onTitleDraftChange('');
                setPredicate('title', '');
              }}
              type="button"
            >
              Remove Title Rule
            </button>
          </div>
        </div>
      ) : (
        <label className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>Title contains</span>
          <input
            aria-describedby={
              titleError ? 'project-mission-title-error' : undefined
            }
            aria-invalid={Boolean(titleError)}
            aria-label="Title literal rule"
            className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-primary"
            maxLength={128}
            onChange={(event) => {
              const value = event.target.value;
              onTitleDraftChange(value);
              if (!projectMissionTitleDraftError(value))
                setPredicate('title', value);
            }}
            placeholder="Exact local title text"
            value={titleDraft}
          />
          {titleError ? (
            <span
              className="text-[11px] text-primary"
              id="project-mission-title-error"
            >
              {titleError}
            </span>
          ) : null}
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>Match Priority</span>
          <select
            aria-label="Match priority"
            className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-primary"
            onChange={(event) =>
              onChange(
                createProjectTargetCriteriaV1({
                  ...criteria,
                  order: event.target.value,
                }),
              )
            }
            value={criteria.order}
          >
            <option value="project-order">Project order</option>
            <option value="rating-desc">Highest rating first</option>
            <option value="added-newest">Newest added first</option>
            <option value="title-asc">Title A–Z</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-[11px] text-secondary">
          <span>Maximum matches</span>
          <input
            aria-describedby={
              maximumError ? 'project-mission-maximum-error' : undefined
            }
            aria-invalid={Boolean(maximumError)}
            aria-label="Maximum matches (blank for all)"
            className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-primary"
            inputMode="numeric"
            onChange={(event) => {
              const value = event.target.value;
              onMaximumDraftChange(value);
              const error = projectMissionMaximumDraftError(value);
              if (error) return;
              onChange(
                createProjectTargetCriteriaV1({
                  ...criteria,
                  take: value === '' ? null : Number(value),
                }),
              );
            }}
            placeholder="All"
            type="text"
            value={maximumDraft}
          />
          {maximumError ? (
            <span
              className="text-[11px] text-primary"
              id="project-mission-maximum-error"
            >
              {maximumError}
            </span>
          ) : null}
        </label>
      </div>
      <p className="text-[11px] leading-4 text-secondary">
        Match priority decides which photos enter the maximum. Processing
        remains in the current project order.
      </p>
    </fieldset>
  );
}

export interface ProjectMissionTargetPage {
  readonly end: number;
  readonly page: number;
  readonly pageCount: number;
  readonly start: number;
}

function projectMissionTargetPage(
  total: number,
  requestedPage: number,
): ProjectMissionTargetPage {
  const safeTotal = Number.isSafeInteger(total) && total > 0 ? total : 0;
  const pageCount = Math.max(
    1,
    Math.ceil(safeTotal / PROJECT_MISSION_TARGET_PAGE_SIZE),
  );
  const safeRequestedPage = Number.isSafeInteger(requestedPage)
    ? requestedPage
    : 0;
  const page = Math.min(Math.max(0, safeRequestedPage), pageCount - 1);
  const start = page * PROJECT_MISSION_TARGET_PAGE_SIZE;
  return Object.freeze({
    end: Math.min(safeTotal, start + PROJECT_MISSION_TARGET_PAGE_SIZE),
    page,
    pageCount,
    start,
  });
}

function TargetList({
  documents,
  headingRef,
  representativeTargetId,
  resolution,
  onRepresentativeChange,
}: {
  readonly documents: readonly LibraryDocumentRef[];
  readonly headingRef: (node: HTMLHeadingElement | null) => void;
  readonly representativeTargetId: string | null;
  readonly resolution: ProjectTargetCriteriaResolutionV1;
  readonly onRepresentativeChange: (id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const byId = useMemo(
    () => new Map(documents.map((document) => [document.id, document])),
    [documents],
  );
  const ordinalById = useMemo(
    () => new Map(resolution.selectedIds.map((id, index) => [id, index + 1])),
    [resolution.selectedIds],
  );
  const normalizedSearch = search.normalize('NFC').trim().toLocaleLowerCase();
  const filteredIds = useMemo(
    () =>
      normalizedSearch
        ? resolution.selectedIds.filter((id) =>
            (byId.get(id)?.title ?? '')
              .normalize('NFC')
              .toLocaleLowerCase()
              .includes(normalizedSearch),
          )
        : resolution.selectedIds,
    [byId, normalizedSearch, resolution.selectedIds],
  );
  const bounds = projectMissionTargetPage(filteredIds.length, page);
  const visibleIds = filteredIds.slice(bounds.start, bounds.end);
  const representative = representativeTargetId
    ? byId.get(representativeTargetId)
    : undefined;

  useEffect(() => {
    setPage(0);
  }, [resolution]);

  return (
    <section
      aria-labelledby="project-mission-match-heading"
      className="min-w-0"
    >
      <h2
        className="text-[12px] font-medium text-primary"
        id="project-mission-match-heading"
        ref={headingRef}
        tabIndex={-1}
      >
        Selected Match Review
      </h2>
      {resolution.selectedIds.length > 0 ? (
        <>
          <div className="mt-2 grid gap-2 rounded border border-border bg-panel p-3 text-[11px] text-secondary sm:grid-cols-[minmax(0,1fr)_minmax(180px,0.6fr)] sm:items-end">
            <p className="min-w-0 break-words">
              <span className="font-medium text-primary">Test photo:</span>{' '}
              {representative
                ? representative.title
                : 'Choose one previewable selected photo below.'}
            </p>
            <label className="grid min-w-0 gap-1">
              <span>Find a selected photo</span>
              <input
                aria-label="Find a selected photo"
                className="focus-ring min-h-11 w-full min-w-0 rounded border border-border bg-input px-2 text-[12px] text-primary"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(0);
                }}
                placeholder="Search local titles"
                type="search"
                value={search}
              />
            </label>
          </div>
          <div className="mt-2 text-[11px] text-secondary">
            <p aria-atomic="true" role="status">
              {filteredIds.length === 0
                ? `No selected titles match this search. Page ${bounds.page + 1} of ${bounds.pageCount}.`
                : `Showing ${bounds.start + 1}–${bounds.end} of ${filteredIds.length} selected · Page ${bounds.page + 1} of ${bounds.pageCount}`}
            </p>
          </div>
          {visibleIds.length > 0 ? (
            <ul
              className="mt-2 grid gap-2 sm:grid-cols-2"
              aria-label="Matched project images"
            >
              {visibleIds.map((id) => {
                const document = byId.get(id);
                const previewThumbnail = isBoundedLocalLibraryThumbnail(
                  document?.thumbnail,
                )
                  ? document.thumbnail
                  : undefined;
                const previewable = Boolean(previewThumbnail);
                return (
                  <li
                    className="min-w-0 rounded border border-border bg-input p-2"
                    key={id}
                  >
                    <div className="flex gap-2">
                      <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded border border-border bg-panel text-[10px] text-muted">
                        {previewable ? (
                          <img
                            alt=""
                            className="h-full w-full object-cover"
                            src={previewThumbnail}
                          />
                        ) : (
                          'No preview'
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[12px] font-medium text-primary">
                          {ordinalById.get(id)}.{' '}
                          {document?.title ?? 'Unavailable image'}
                        </p>
                        <p className="mt-0.5 break-words text-[10px] leading-4 text-secondary">
                          {documentState(document)}
                        </p>
                        {previewable ? (
                          <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2 text-[11px] text-primary">
                            <input
                              aria-label={`Use ${document?.title ?? 'this image'} as test photo`}
                              checked={representativeTargetId === id}
                              name="project-mission-test-photo"
                              onChange={() => onRepresentativeChange(id)}
                              type="radio"
                              value={id}
                            />
                            Use as test photo
                          </label>
                        ) : (
                          <p className="mt-1 text-[10px] text-muted">
                            A bounded local image preview is required for the
                            test photo.
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {bounds.pageCount > 1 ? (
            <nav
              aria-label="Selected match review pages"
              className="mt-3 flex items-center justify-end gap-2"
            >
              <button
                className="focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[11px] font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                disabled={bounds.page === 0}
                onClick={() => setPage((current) => Math.max(0, current - 1))}
                type="button"
              >
                Previous
              </button>
              <button
                className="focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[11px] font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                disabled={bounds.page >= bounds.pageCount - 1}
                onClick={() =>
                  setPage((current) =>
                    Math.min(bounds.pageCount - 1, current + 1),
                  )
                }
                type="button"
              >
                Next
              </button>
            </nav>
          ) : null}
        </>
      ) : (
        <p
          className="mt-2 rounded border border-danger bg-panel p-3 text-[12px] text-primary"
          role="alert"
        >
          No available project images match these local rules.
        </p>
      )}
    </section>
  );
}

/** Local-only first screen for turning a Library project into a bounded AI Treatment handoff. */
export function ProjectMissionWorkspace({
  initialHandoff = null,
  project,
  onBack,
  onConfirm,
  onPlanningChange,
  showCriteriaPlanner = false,
}: ProjectMissionWorkspaceProps) {
  const workspaceRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const matchReviewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const [goal, setGoal] = useState(() => initialHandoff?.goal ?? '');
  const [goalTouched, setGoalTouched] = useState(false);
  const [criteria, setCriteria] = useState<ProjectTargetCriteriaV1>(
    () => initialHandoff?.criteria ?? defaultCriteria(),
  );
  const [titleDraft, setTitleDraft] = useState(() =>
    initialHandoff
      ? projectMissionTitleQuickValue(initialHandoff.criteria)
      : '',
  );
  const [maximumDraft, setMaximumDraft] = useState(
    () => initialHandoff?.criteria.take?.toString() ?? '',
  );
  const resolutionResult = useMemo(() => {
    try {
      return {
        error: null,
        resolution: resolveProjectTargetCriteriaV1(criteria, project.documents),
      };
    } catch (error) {
      return { error: projectMissionResolutionError(error), resolution: null };
    }
  }, [criteria, project.documents]);
  const resolution = resolutionResult.resolution;
  const [representativeTargetId, setRepresentativeTargetId] = useState<
    string | null
  >(() => initialHandoff?.representativeTargetId ?? null);
  const [criteriaPlanning, setCriteriaPlanning] = useState(false);
  const [focusMatchReview, setFocusMatchReview] = useState(false);
  const [freezeError, setFreezeError] = useState<string | null>(null);
  const activeRepresentativeTargetId = representativeTargetId;
  const criteriaInputError =
    projectMissionTitleDraftError(titleDraft) ??
    projectMissionMaximumDraftError(maximumDraft);
  const representativeIsValid = useMemo(
    () =>
      Boolean(
        resolution &&
        activeRepresentativeTargetId &&
        resolution.selectedIds.includes(activeRepresentativeTargetId) &&
        projectMissionPreviewIsAvailable(
          project.documents.find(
            (document) => document.id === activeRepresentativeTargetId,
          )?.thumbnail,
        ),
      ),
    [activeRepresentativeTargetId, project.documents, resolution],
  );
  const blockedReason =
    resolutionResult.error ??
    criteriaInputError ??
    (resolution
      ? projectMissionBlockedReasonFromState(
          goal,
          resolution.selectedIds.length,
          activeRepresentativeTargetId,
          representativeIsValid,
        )
      : null);
  const counts = resolution?.counts;
  const [announcedCounts, setAnnouncedCounts] =
    useState<ProjectTargetCriteriaCountsV1 | null>(() => counts ?? null);
  const projectWitness = useMemo(
    () => projectMissionPlannerProjectWitness(project),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- These three fields are the complete witness fingerprint; unrelated project identity changes must not reset criteria planning.
    [project.documents, project.id, project.updatedAt],
  );
  const criteriaPlannerInvalidationKey = useMemo(
    () =>
      JSON.stringify({
        criteriaFingerprint: fingerprintProjectTargetCriteriaV1(criteria),
        maximumDraft,
        projectWitness,
        titleDraft,
      }),
    [criteria, maximumDraft, projectWitness, titleDraft],
  );
  const currentLocalRules = useMemo(
    () => formatProjectTargetCriteriaReview(criteria),
    [criteria],
  );
  const freezeLabel = counts
    ? `Freeze ${counts.selected} Target${counts.selected === 1 ? '' : 's'}`
    : 'Freeze Targets';
  const actionBlockedReason = blockedReason ?? freezeError;

  const applyCriteriaProposal = (nextCriteria: ProjectTargetCriteriaV1) => {
    const normalized = createProjectTargetCriteriaV1(nextCriteria);
    setCriteria(normalized);
    setTitleDraft(projectMissionTitleQuickValue(normalized));
    setMaximumDraft(normalized.take?.toString() ?? '');
    try {
      const nextResolution = resolveProjectTargetCriteriaV1(
        normalized,
        project.documents,
      );
      const representative =
        representativeTargetId &&
        nextResolution.selectedIds.includes(representativeTargetId) &&
        projectMissionPreviewIsAvailable(
          project.documents.find(
            (document) => document.id === representativeTargetId,
          )?.thumbnail,
        )
          ? representativeTargetId
          : null;
      setRepresentativeTargetId(representative);
    } catch {
      setRepresentativeTargetId(null);
    }
    setFocusMatchReview(true);
  };

  const resetAllLocalRules = () => {
    setCriteria(defaultCriteria());
    setTitleDraft('');
    setMaximumDraft('');
    setRepresentativeTargetId(null);
  };

  useEffect(() => {
    // The parent dialog and the optional helper can both finish mounting after
    // this workspace. Deferred entry focus yields to a control already claimed
    // within this workspace or to a newer pointer or keyboard action.
    let explicitInteraction = false;
    const claimFocus = () => {
      explicitInteraction = true;
    };
    document.addEventListener('pointerdown', claimFocus, true);
    document.addEventListener('keydown', claimFocus, true);
    const stopWatching = () => {
      document.removeEventListener('pointerdown', claimFocus, true);
      document.removeEventListener('keydown', claimFocus, true);
    };
    let innerFrame: number | null = null;
    const outerFrame = requestAnimationFrame(() => {
      innerFrame = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (
          !explicitInteraction &&
          !workspaceRef.current?.contains(active)
        ) {
          headingRef.current?.focus({ preventScroll: true });
        }
        stopWatching();
      });
    });
    return () => {
      cancelAnimationFrame(outerFrame);
      if (innerFrame !== null) cancelAnimationFrame(innerFrame);
      stopWatching();
    };
  }, [project.id]);
  useEffect(() => {
    onPlanningChange?.(criteriaPlanning);
    return () => onPlanningChange?.(false);
  }, [criteriaPlanning, onPlanningChange]);
  useEffect(() => {
    if (!focusMatchReview || !resolution) return;
    const frame = requestAnimationFrame(() => {
      matchReviewHeadingRef.current?.focus({ preventScroll: true });
      setFocusMatchReview(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusMatchReview, resolution]);
  useEffect(() => {
    setFreezeError(null);
  }, [
    activeRepresentativeTargetId,
    criteria,
    goal,
    project.documents,
    project.id,
    project.updatedAt,
  ]);
  useEffect(() => {
    if (!counts) {
      setAnnouncedCounts(null);
      return;
    }
    const timeout = setTimeout(() => setAnnouncedCounts(counts), 300);
    return () => clearTimeout(timeout);
  }, [counts]);

  return (
    <section
      aria-labelledby="project-mission-heading"
      className="flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto"
      data-project-mission-workspace
      ref={workspaceRef}
    >
      <header className="min-w-0">
        <p className="text-[11px] text-accent-hover">AI Treatment</p>
        <h1
          className="mt-1 text-[18px] font-semibold text-primary"
          id="project-mission-heading"
          ref={headingRef}
          tabIndex={-1}
        >
          Batch Treatment Scope
        </h1>
        <p className="mt-2 max-w-3xl break-words text-[12px] leading-5 text-secondary">
          {PROJECT_MISSION_COPY.boundary} {PROJECT_MISSION_COPY.preservation}
        </p>
      </header>
      <BatchTreatmentJourney
        current="scope"
        targetCount={counts?.selected ?? null}
      />
      {announcedCounts ? (
        <p
          aria-atomic="true"
          aria-live="polite"
          className="sr-only"
          role="status"
        >
          {announcedCounts.matched} matched, {announcedCounts.selected}{' '}
          selected, and {announcedCounts.overflow} over the maximum. Across the
          project, {announcedCounts.unavailable} unavailable and{' '}
          {announcedCounts.missingThumbnail} missing preview.
        </p>
      ) : null}
      <label className="grid min-w-0 gap-1 text-[12px] text-primary">
        <span className="font-medium">
          What should this bounded treatment do?
        </span>
        <textarea
          aria-describedby="project-mission-goal-help"
          aria-invalid={goal.length > 0 && !normalizeProjectMissionGoal(goal)}
          className="focus-ring min-h-24 w-full min-w-0 resize-y rounded border border-border bg-input p-2 text-[12px] [overflow-wrap:anywhere]"
          maxLength={PROJECT_MISSION_GOAL_MAX_CHARS}
          onChange={(event) => {
            setGoalTouched(true);
            setGoal(event.target.value);
          }}
          placeholder="For example: make selected outdoor portraits consistent and warm"
          value={goal}
        />
      </label>
      <p
        className="text-[11px] leading-4 text-secondary"
        id="project-mission-goal-help"
      >
        Use a concrete treatment goal. Manual matching below is app-owned and
        makes zero provider calls.
      </p>
      <CriteriaControls
        criteria={criteria}
        maximumDraft={maximumDraft}
        onChange={setCriteria}
        onMaximumDraftChange={setMaximumDraft}
        onTitleDraftChange={setTitleDraft}
        titleDraft={titleDraft}
      />
      <section
        aria-label="Current local rules"
        className="grid min-w-0 gap-2 rounded border border-border bg-panel p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[12px] font-medium text-primary">
            Current Local Rules
          </h2>
          <button
            className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] font-medium text-primary hover:bg-hover"
            onClick={resetAllLocalRules}
            type="button"
          >
            Reset All Local Rules
          </button>
        </div>
        <ul className="grid gap-1 text-[11px] leading-4 text-secondary">
          {currentLocalRules.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      {showCriteriaPlanner && DevelopmentCriteriaPlanner ? (
        <Suspense
          fallback={
            <p className="text-[11px] leading-4 text-secondary">
              Loading development rule helper…
            </p>
          }
        >
          <DevelopmentCriteriaPlanner
            invalidationKey={criteriaPlannerInvalidationKey}
            onApply={applyCriteriaProposal}
            onPlanningChange={setCriteriaPlanning}
          />
        </Suspense>
      ) : null}
      {counts ? (
        <section
          className="rounded border border-accent-muted bg-accent-surface p-3 text-[11px] leading-5 text-secondary"
          aria-label="Local match count"
        >
          <span className="font-medium text-primary">Match result:</span>{' '}
          {counts.matched} matched · {counts.selected} selected ·{' '}
          {counts.overflow} overflow
          <br />
          <span className="font-medium text-primary">
            Project-wide availability:
          </span>{' '}
          {counts.unavailable} unavailable · {counts.missingThumbnail} missing
          preview
          <br />
          <span className="font-medium text-primary">Project size:</span>{' '}
          {counts.candidate} {counts.candidate === 1 ? 'image' : 'images'} ·{' '}
          <span className="font-medium text-primary">Frozen scope:</span>{' '}
          {counts.selected > 0
            ? `Freeze ${counts.selected === 1 ? 'this' : 'these'} ${counts.selected} exact local target${counts.selected === 1 ? '' : 's'} for later review.`
            : 'Choose rules that select at least one local target.'}
        </section>
      ) : null}
      {resolution ? (
        <TargetList
          documents={project.documents}
          headingRef={(node) => {
            matchReviewHeadingRef.current = node;
          }}
          onRepresentativeChange={setRepresentativeTargetId}
          representativeTargetId={activeRepresentativeTargetId}
          resolution={resolution}
        />
      ) : null}
      <p className="mt-1 text-[11px] leading-4 text-secondary">
        {PROJECT_MISSION_COPY.freeze} The test photo is the sole later Gemini
        planning preview only after separate review and consent. Its local
        source is used for a separate local canary.
      </p>
      {actionBlockedReason &&
      (freezeError ||
        ((resolution ? resolution.selectedIds.length > 0 : true) &&
          (goalTouched ||
            activeRepresentativeTargetId !== null ||
            criteriaInputError ||
            resolutionResult.error))) ? (
        <p
          className="rounded border border-danger bg-panel p-3 text-[12px] text-primary"
          role="alert"
        >
          {actionBlockedReason}
        </p>
      ) : null}
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        <button
          aria-label="Back to AI Treatment"
          className="focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary hover:bg-hover"
          disabled={criteriaPlanning}
          onClick={onBack}
          type="button"
        >
          Back
        </button>
        <button
          aria-describedby={
            actionBlockedReason ? 'project-mission-confirm-blocked' : undefined
          }
          aria-label={freezeLabel}
          className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
          disabled={Boolean(blockedReason || freezeError) || criteriaPlanning}
          onClick={() => {
            if (!resolution || blockedReason || criteriaPlanning) return;
            const handoff = createProjectMissionHandoff(
              goal,
              resolution,
              activeRepresentativeTargetId,
              project.documents,
            );
            if (!handoff) {
              setFreezeError(
                'The exact local scope could not be frozen safely. Refresh the Library project, then try again.',
              );
              return;
            }
            setFreezeError(null);
            onConfirm(handoff);
          }}
          type="button"
        >
          {freezeLabel}
        </button>
      </footer>
      {actionBlockedReason ? (
        <span className="sr-only" id="project-mission-confirm-blocked">
          {actionBlockedReason}
        </span>
      ) : null}
    </section>
  );
}
