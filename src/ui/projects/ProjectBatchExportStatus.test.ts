import { describe, expect, it } from 'vitest';
import { projectBatchExportStatusShown } from './ProjectBatchExportStatus';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';

const view = (patch: Partial<ProjectBatchExportView>) => ({ phase: 'completed', failed: 0, unrequested: 0, delivery: 'zip', ...patch }) as ProjectBatchExportView;

describe('projectBatchExportStatusShown', () => {
  it('is empty without a view, and for a finished export whose receipt lives elsewhere', () => {
    expect(projectBatchExportStatusShown(null, false)).toBe(false);
    expect(projectBatchExportStatusShown(view({}), true)).toBe(false);
    expect(projectBatchExportStatusShown(view({ delivery: undefined }), true)).toBe(false);
  });
  it('shows while running and for a problem', () => {
    expect(projectBatchExportStatusShown(view({ phase: 'running' }), true)).toBe(true);
    expect(projectBatchExportStatusShown(view({ failed: 1, delivery: undefined }), true)).toBe(true);
    expect(projectBatchExportStatusShown(view({}), false)).toBe(true);
  });
});
