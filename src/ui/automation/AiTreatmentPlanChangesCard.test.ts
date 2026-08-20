import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { AiTreatmentPlanComparisonResult } from './aiTreatmentPlanChanges';
import { AiTreatmentPlanChangesCard } from './AiTreatmentPlanChangesCard';

const comparison: AiTreatmentPlanComparisonResult = {
  kind: 'ai-treatment-plan-comparison-result',
  changes: [{ change: 'added', label: 'Apply Photo Action', ordinal: 2 }],
  origin: { effortChanged: 'unknown', planChanged: true, promptChanged: 'unknown' },
  overall: 'changed',
  sources: { currentHandles: 1, currentSnapshots: 1, previousHandles: 1, previousSnapshots: 0 },
  targets: { added: 1, removed: 0, retained: 1, representativeChanged: 'unknown' },
};

describe('AiTreatmentPlanChangesCard', () => {
  it('renders only the safe advisory summary with unknown provenance kept human-readable', () => {
    const html = renderToStaticMarkup(createElement(AiTreatmentPlanChangesCard, { comparison, stage: 'plan-ready' }));
    expect(html).toContain('Plan Changes');
    expect(html).toContain('Local Only');
    expect(html).toContain('Advisory');
    expect(html).toContain('Unverified');
    expect(html).toContain('Not available for one or both plans');
    expect(html).toContain('No prior canary carries forward');
    expect(html).toContain('Run a fresh disposable local canary');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-describedby="ai-treatment-plan-changes-summary"');
    const review = renderToStaticMarkup(createElement(AiTreatmentPlanChangesCard, { comparison, stage: 'review' }));
    expect(review).toContain('fresh and bound to the current plan');
    expect(review).toContain('carries no approval or evidence');
    for (const forbidden of ['project-a', 'private provider', 'secret goal', 'fingerprintMarker']) {
      expect(html).not.toContain(forbidden);
    }
  });
});
