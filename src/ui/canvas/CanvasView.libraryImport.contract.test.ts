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
});
