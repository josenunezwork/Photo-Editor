import { describe, expect, it } from 'vitest';

import type { AutomationJobItem, AutomationJobPlan } from '@/lib/automation/project/jobs/index';

import {
  automationJobArtifactMetadataPage,
  neutralizeCsvFormula,
  serializeAutomationJobTargetResultsCsv,
  serializeAutomationJobTargetResultsSnapshotCsv,
} from './automationJobTargetResults';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY as COPY, automationJobTargetResultReason } from './automationJobTargetResultsCopy';

function projectBatchPlan(): AutomationJobPlan {
  return {
    schemaVersion: 1,
    kind: 'project-batch-v1',
    recipeId: 'target-results-test',
    recipeVersion: '1',
    recipeSnapshot: {
      id: 'target-results-test', name: 'Target Results Test', description: 'Test recipe.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'operator-note', note: 'Record results.' }],
    },
    target: { kind: 'project', projectId: 'project-1', projectName: 'Project One' },
    parameters: {},
    attachments: [
      { kind: 'project-document', id: 'target-2', projectId: 'project-1', documentRefId: 'document-2', name: 'Second, "quoted".png' },
      { kind: 'project-document', id: 'target-1', projectId: 'project-1', documentRefId: 'document-1', name: ' =formula-name.png' },
    ],
    steps: [{ id: 'record', label: 'Record results', sideEffect: 'none' }],
  };
}

function item(overrides: Partial<AutomationJobItem>): AutomationJobItem {
  return {
    jobId: 'job-1', ordinal: 0, attachmentId: 'target-1', documentRefId: 'document-1', status: 'succeeded',
    startedAt: 1, endedAt: 2, exportCount: 1, skipReason: null,
    ...overrides,
  };
}

describe('automation job target results CSV', () => {
  it('keeps the exported column names while the screen speaks of photos', () => {
    const row = { ordinal: 0, name: 'one.png', evidence: 'missing', status: null, downloadRequestCount: null, reason: null } as const;
    const { csv } = serializeAutomationJobTargetResultsSnapshotCsv({ jobId: 'job-1', updatedAt: 1, rows: [row] });
    expect(csv.split('\r\n')[0]).toBe('"Ordinal","Target Name","Status","Download Requests","Reason","Evidence"');
    expect(COPY.name).toBe('Photo Name');
    expect(automationJobTargetResultReason(row)).toBe('No durable ledger entry is available for this captured photo.');
    const { exportedName: _exported, ...onScreen } = COPY;
    for (const line of Object.values(onScreen)) expect(line).not.toMatch(/\btargets?\b/i);
  });

  it('reaches every retained artifact metadata row through bounded pages', () => {
    const artifacts = Array.from({ length: 123 }, (_, index) => ({
      kind: 'report' as const,
      id: `report-${index}`,
      name: `Report ${index}`,
      summary: 'Metadata only.',
      createdAt: index,
    }));

    const first = automationJobArtifactMetadataPage(artifacts, 0);
    const last = automationJobArtifactMetadataPage(artifacts, 2);
    expect(first.artifacts).toHaveLength(50);
    expect(last).toMatchObject({ page: 2, pageCount: 3 });
    expect(last.artifacts.map((artifact) => artifact.id)).toEqual([
      ...Array.from({ length: 23 }, (_, index) => `report-${index + 100}`),
    ]);
  });

  it('orders 1-based target rows and RFC4180-quotes text cells', () => {
    const result = serializeAutomationJobTargetResultsCsv(projectBatchPlan(), [
      item({ ordinal: 1, attachmentId: 'target-2', documentRefId: 'document-2', status: 'skipped', exportCount: 0, skipReason: 'Already exported, then "skipped".' }),
      item({ ordinal: 0 }),
    ]);

    expect(result.rowCount).toBe(2);
    expect(result.csv).toBe([
      '"Ordinal","Target Name","Status","Export Count","Reason"',
      '1,"\' =formula-name.png","succeeded",1,""',
      '2,"Second, ""quoted"".png","skipped",0,"Already exported, then ""skipped""."',
      '',
    ].join('\r\n'));
  });

  it('neutralizes formula-like text after leading whitespace and handles missing attachments', () => {
    expect(neutralizeCsvFormula('\t@SUM(A1:A2)')).toBe("'\t@SUM(A1:A2)");
    expect(neutralizeCsvFormula('plain text')).toBe('plain text');

    const result = serializeAutomationJobTargetResultsCsv(projectBatchPlan(), [
      item({ attachmentId: 'missing', status: 'uncertain', skipReason: '  -external side effect may have run' }),
    ]);

    expect(result.csv).toContain('"Target name unavailable"');
    expect(result.csv).toContain('"\'  -external side effect may have run"');
  });
});
