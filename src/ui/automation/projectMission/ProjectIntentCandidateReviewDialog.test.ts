import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  PROJECT_INTENT_CANDIDATE_REVIEW_BOUNDARY,
  PROJECT_INTENT_IMPORTED_OUTCOME_FALLBACK,
  ProjectIntentCandidateReviewBoundary,
  ProjectIntentCandidateReviewCopyFeedbackNotice,
  ProjectIntentCandidateReviewDownloadFeedbackNotice,
  ProjectIntentCandidateReviewJsonDisclosure,
  projectIntentCandidateReviewExactJsonVisible,
  projectIntentCandidateReviewOutcome,
  projectIntentCandidateReviewSurfaceMaxHeight,
  projectIntentCandidateReviewSurfaceWidth,
} from './ProjectIntentCandidateReviewDialog';

describe('ProjectIntentCandidateReviewDialog review helpers', () => {
  it('keeps imported candidates on the static local fallback and does not echo a supplied outcome', () => {
    expect(projectIntentCandidateReviewOutcome('Imported Plan', 'private provider request')).toBe(PROJECT_INTENT_IMPORTED_OUTCOME_FALLBACK);
    expect(projectIntentCandidateReviewOutcome('Local Companion Proposal', 'Restore local contrast')).toBe('Restore local contrast');
  });

  it('keeps exact JSON hidden until an open dialog receives an explicit reveal action, then resets on close', () => {
    expect(projectIntentCandidateReviewExactJsonVisible(true, false)).toBe(false);
    expect(projectIntentCandidateReviewExactJsonVisible(true, true)).toBe(true);
    expect(projectIntentCandidateReviewExactJsonVisible(false, true)).toBe(false);
  });

  it('states the advisory-only boundary exactly', () => {
    expect(PROJECT_INTENT_CANDIDATE_REVIEW_BOUNDARY).toBe('Review does not approve, queue, run, contact provider, or authorize.');
  });

  it('renders the shared review boundary with all required advisory badges', () => {
    const html = renderToStaticMarkup(createElement(ProjectIntentCandidateReviewBoundary));
    expect(html).toContain('Local Review');
    expect(html).toContain('Unverified Proposal');
    expect(html).toContain('Current Plan Unchanged');
    expect(html).toContain(PROJECT_INTENT_CANDIDATE_REVIEW_BOUNDARY);
  });

  it('does not mount canonical JSON until the reviewer explicitly reveals it', () => {
    const canonicalJson = '{"private":"local candidate"}';
    const hidden = renderToStaticMarkup(createElement(ProjectIntentCandidateReviewJsonDisclosure, { canonicalJson, onCopy: () => undefined, onVisibilityChange: () => undefined, visible: false }));
    const revealed = renderToStaticMarkup(createElement(ProjectIntentCandidateReviewJsonDisclosure, { canonicalJson, onCopy: () => undefined, onVisibilityChange: () => undefined, visible: true }));
    expect(hidden).toContain('Show Exact Candidate JSON');
    expect(hidden).not.toContain('Copy Candidate JSON');
    expect(hidden).not.toContain('local candidate');
    expect(revealed).toContain('Copy Candidate JSON');
    expect(revealed).toContain('min-h-11 max-w-full');
    expect(revealed).toContain('local candidate');
  });

  it('derives a physical-viewport-safe max height only from sane zoom and viewport values', () => {
    expect(projectIntentCandidateReviewSurfaceMaxHeight(900, '2')).toBe('426px');
    expect(projectIntentCandidateReviewSurfaceMaxHeight(900, 1)).toBeUndefined();
    expect(projectIntentCandidateReviewSurfaceMaxHeight(900, 'normal')).toBeUndefined();
    expect(projectIntentCandidateReviewSurfaceMaxHeight(900, '2not-a-zoom')).toBeUndefined();
    expect(projectIntentCandidateReviewSurfaceMaxHeight(900, 0)).toBeUndefined();
    expect(projectIntentCandidateReviewSurfaceMaxHeight(24, 2)).toBeUndefined();
    expect(projectIntentCandidateReviewSurfaceMaxHeight(Number.NaN, 2)).toBeUndefined();
  });

  it('derives an inherited-zoom-safe width while preserving the unzoomed shared width', () => {
    expect(projectIntentCandidateReviewSurfaceWidth(375, 2)).toBe('163px');
    expect(projectIntentCandidateReviewSurfaceWidth(375, 1)).toBeUndefined();
    expect(projectIntentCandidateReviewSurfaceWidth(375, 'not-a-zoom')).toBeUndefined();
    expect(projectIntentCandidateReviewSurfaceWidth(24, 2)).toBeUndefined();
  });

  it('renders only the parent-supplied fixed feedback with the matching live role', () => {
    const status = renderToStaticMarkup(createElement(ProjectIntentCandidateReviewDownloadFeedbackNotice, { feedback: { kind: 'status', message: 'Candidate download started locally.' } }));
    const failure = renderToStaticMarkup(createElement(ProjectIntentCandidateReviewDownloadFeedbackNotice, { feedback: { kind: 'failure', message: 'Could not download the candidate. Try again.' } }));
    expect(status).toContain('role="status"');
    expect(status).toContain('aria-atomic="true"');
    expect(status).toContain('Candidate download started locally.');
    expect(failure).toContain('role="alert"');
    expect(failure).toContain('Could not download the candidate. Try again.');
  });

  it('keeps copy feedback separate and gives its fixed parent-supplied result the matching live role', () => {
    const status = renderToStaticMarkup(createElement(ProjectIntentCandidateReviewCopyFeedbackNotice, { feedback: { kind: 'status', message: 'Candidate JSON copied locally.' } }));
    const failure = renderToStaticMarkup(createElement(ProjectIntentCandidateReviewCopyFeedbackNotice, { feedback: { kind: 'failure', message: 'The candidate JSON could not be copied. The current plan and local candidate review remain unchanged.' } }));
    expect(status).toContain('role="status"');
    expect(status).toContain('Candidate JSON copied locally.');
    expect(failure).toContain('role="alert"');
    expect(failure).toContain('The candidate JSON could not be copied. The current plan and local candidate review remain unchanged.');
  });
});
