import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

describe('CanvasView Library archive import boundary', () => {
  it('resolves project-document storage before reading, parsing, or creating archive state', () => {
    const operationStart = source.indexOf('const importProjectArchiveFile = useCallback');
    const loader = source.indexOf('loadProjectDocuments(),', operationStart);
    const awaitedModules = source.indexOf(']);', loader);
    const read = source.indexOf('file.arrayBuffer()', awaitedModules);
    const parse = source.indexOf('parseProjectArchive(bytes)', read);
    const create = source.indexOf('createProject: async', parse);

    expect(operationStart).toBeGreaterThanOrEqual(0);
    expect(loader).toBeGreaterThan(operationStart);
    expect(awaitedModules).toBeGreaterThan(loader);
    expect(read).toBeGreaterThan(awaitedModules);
    expect(parse).toBeGreaterThan(read);
    expect(create).toBeGreaterThan(parse);
    expect(source).not.toContain("from '@/lib/library/projectDocuments';");
  });
});
