import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

describe('CanvasView Library archive import boundary', () => {
  it('resolves project-document storage before opening the archive or creating archive state', () => {
    const operationStart = source.indexOf('const importProjectArchiveFile = useCallback');
    const loader = source.indexOf('loadProjectDocuments(),', operationStart);
    const awaitedModules = source.indexOf(']);', loader);
    const open = source.indexOf('openProjectArchive(file)', awaitedModules);
    const create = source.indexOf('createProject: async', open);

    expect(operationStart).toBeGreaterThanOrEqual(0);
    expect(loader).toBeGreaterThan(operationStart);
    expect(awaitedModules).toBeGreaterThan(loader);
    expect(open).toBeGreaterThan(awaitedModules);
    expect(create).toBeGreaterThan(open);
    expect(source).not.toContain("from '@/lib/library/projectDocuments';");
  });

  it('attaches the Open Projects storage action when archive import stops on full storage', () => {
    const operationStart = source.indexOf('const importProjectArchiveFile = useCallback');
    const storageFullBranch = source.indexOf('if (result.storageFull)', operationStart);
    const nextBranch = source.indexOf('} else if (result.added > 0', storageFullBranch);
    const branch = source.slice(storageFullBranch, nextBranch);

    expect(storageFullBranch).toBeGreaterThan(operationStart);
    expect(nextBranch).toBeGreaterThan(storageFullBranch);
    expect(branch).toContain('label: OPEN_PROJECTS_FOR_STORAGE');
    expect(branch).toContain('run: openProjectsForStorage');
  });
});
