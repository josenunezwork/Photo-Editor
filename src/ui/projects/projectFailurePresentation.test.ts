import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');

describe('project workflow failure presentation', () => {
  it('does not place raw caught errors into batch export and version save status', () => {
    const batch = source('./useProjectBatchExportWorkflow.ts');
    const versionSave = source('./useProjectVersionSaveWorkflow.ts');
    expect(batch).not.toContain('error.message.slice(0, 1024)');
    expect(batch).not.toContain('failure.reason.slice(0, 1024)');
    expect(versionSave).not.toContain('error.message.slice(0, 1024)');
  });
});
