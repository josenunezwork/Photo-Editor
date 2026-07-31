import { LOCAL_REGION_CLEANUP_MAX_REGIONS, type LocalRegionCleanupRect } from './localRegionCleanupModel';
import { isRegionSuggestionVisibleText } from '@/lib/automation/spatial/regionSuggestionText';

export interface RegionSuggestionProposalBounds {
  bottomBp: number;
  leftBp: number;
  rightBp: number;
  topBp: number;
}

export interface RegionSuggestionProposalMetrics {
  areaPercent: string;
  heightPercent: string;
  widthPercent: string;
  xPercent: string;
  yPercent: string;
}

/** Text that can travel through the narrow, one-shot suggestion protocol. */
export function validRegionSuggestionQuery(value: string): value is string {
  return isRegionSuggestionVisibleText(value, 512);
}

/**
 * Freezes the narrow cross-workspace handoff boundary. A caller supplies true
 * only for a strict, recognized local treatment; every other route gets a
 * blank draft. The returned primitive belongs only in component state.
 */
export function reviewedGoalCarryoverQuery(value: string, hasRecognizedTreatment: boolean): string | null {
  return hasRecognizedTreatment && validRegionSuggestionQuery(value) ? value : null;
}

/** Avoids colliding with author-created IDs without reserving any hidden state. */
export function nextSuggestionLocalRegionId(regions: readonly LocalRegionCleanupRect[]): string | null {
  if (regions.length >= LOCAL_REGION_CLEANUP_MAX_REGIONS) return null;
  const known = new Set(regions.map((region) => region.id));
  for (let index = 1; index <= LOCAL_REGION_CLEANUP_MAX_REGIONS + 1; index += 1) {
    const id = `region-${index}`;
    if (!known.has(id)) return id;
  }
  return null;
}

/** Presentation-only geometry for the currently human-selected proposal. */
export function regionSuggestionProposalMetrics(bounds: RegionSuggestionProposalBounds): RegionSuggestionProposalMetrics {
  const widthBp = bounds.rightBp - bounds.leftBp;
  const heightBp = bounds.bottomBp - bounds.topBp;
  const percent = (valueBp: number) => (valueBp / 100).toFixed(2).replace(/\.00$/, '');
  return {
    areaPercent: (widthBp * heightBp / 1_000_000).toFixed(2).replace(/\.00$/, ''),
    heightPercent: percent(heightBp),
    widthPercent: percent(widthBp),
    xPercent: percent(bounds.leftBp),
    yPercent: percent(bounds.topBp),
  };
}

/** Finds one not-yet-reviewed proposal, wrapping after the current review. */
export function nextRegionSuggestionProposalIndex(length: number, currentIndex: number | null, reviewed: ReadonlySet<number>): number | null {
  if (!Number.isSafeInteger(length) || length < 1) return null;
  const start = currentIndex === null || currentIndex < 0 || currentIndex >= length ? 0 : (currentIndex + 1) % length;
  for (let offset = 0; offset < length; offset += 1) {
    const index = (start + offset) % length;
    if (!reviewed.has(index)) return index;
  }
  return null;
}

/** Unlike ordinary advancement, never returns the already-current proposal. */
export function nextDistinctRegionSuggestionProposalIndex(length: number, currentIndex: number | null, reviewed: ReadonlySet<number>): number | null {
  const next = nextRegionSuggestionProposalIndex(length, currentIndex, reviewed);
  return next === currentIndex ? null : next;
}
