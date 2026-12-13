import { describe, expect, it } from 'vitest';
import { PROJECT_SERIES_REVIEW_COPY } from '@/ui/automation/agentRun/project/projectSeriesCopy';
import { ASK_STATUS_COPY } from '@/ui/automation/agentRun/creative/partner/activity/askStatusCopy';
import { VECTOR_ANCHOR_GEOMETRY_COPY } from '@/ui/layout/vectorAnchorGeometryCopy';
import { BLEND_IF_EDITOR_COPY } from './blendIfReviewCopy';

// The Blend If and anchor dialogs and the project series review use the same plain words as the Properties panel
// and Ask: no engineering terms, and one name per photo status.
const JARGON = /\b(native|retired?|no longer current|normaliz\w*|candidate|finite|authored|layer-local|schematic|luma|remain drafts|replacing drafts|integers?|anchor review|this review and open|fresh visit|Inspect|Completion unconfirmed|reconcile)\b/i;

function strings(copy: Record<string, unknown>): string[] {
  return Object.values(copy).flatMap(value => {
    if (typeof value === 'string') return [value];
    if (typeof value === 'function') return [String((value as (...a: unknown[]) => unknown)('Layer', 'Endpoint', 0, 0, 0))];
    if (value && typeof value === 'object') return strings(value as Record<string, unknown>);
    return [];
  });
}

describe('copy follow-up plain words', () => {
  it('the Blend If ranges dialog uses plain words and keeps its limits', () => {
    const all = strings(BLEND_IF_EDITOR_COPY);
    expect(all.filter(line => JARGON.test(line))).toEqual([]);
    expect(BLEND_IF_EDITOR_COPY.invalid).toContain('0 to 255');
    expect(BLEND_IF_EDITOR_COPY.description).toContain('one Undo step');
    expect(BLEND_IF_EDITOR_COPY.unavailable).toBe('Close this and open it again to keep editing.');
  });

  it('the anchor dialog uses plain words and keeps its limits', () => {
    const all = strings(VECTOR_ANCHOR_GEOMETRY_COPY);
    expect(all.filter(line => JARGON.test(line))).toEqual([]);
    expect(VECTOR_ANCHOR_GEOMETRY_COPY.invalid).toContain('−1,000,000 to 1,000,000 px');
    expect(VECTOR_ANCHOR_GEOMETRY_COPY.bounds).toContain('−1,000,000 to 1,000,000 px');
    expect(VECTOR_ANCHOR_GEOMETRY_COPY.unconfirmed).toBe('Could not confirm the change. Check the layer and History before trying again.');
  });

  it('the project series review uses the shared Ask status words', () => {
    expect(PROJECT_SERIES_REVIEW_COPY.unconfirmedLabel).toBe(ASK_STATUS_COPY.mayNotHaveFinished);
    const labels = [PROJECT_SERIES_REVIEW_COPY.pendingLabel, PROJECT_SERIES_REVIEW_COPY.skippedLabel, PROJECT_SERIES_REVIEW_COPY.unconfirmedLabel];
    expect(new Set(labels).size).toBe(labels.length);
    const lines = [PROJECT_SERIES_REVIEW_COPY.unconfirmed, PROJECT_SERIES_REVIEW_COPY.uncertain, PROJECT_SERIES_REVIEW_COPY.recovery, PROJECT_SERIES_REVIEW_COPY.unconfirmedLabel];
    expect(lines.filter(line => JARGON.test(line))).toEqual([]);
  });
});
