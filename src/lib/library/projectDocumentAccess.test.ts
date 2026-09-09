import { describe, expect, it, vi } from 'vitest';

import { createProjectDocumentLoader, type ProjectDocumentsModule } from './projectDocumentAccess';

describe('projectDocumentAccess', () => {
  it('shares one fixed first-use import across concurrent callers', async () => {
    let imports = 0;
    const expected = { marker: 'loaded' } as unknown as ProjectDocumentsModule;
    const importModule = vi.fn(async () => {
      imports += 1;
      return expected;
    });
    const loadProjectDocuments = createProjectDocumentLoader(importModule);

    const [first, second] = await Promise.all([loadProjectDocuments(), loadProjectDocuments()]);

    expect(first).toBe(expected);
    expect(second).toBe(expected);
    expect(imports).toBe(1);
  });

  it('clears a rejected import so an explicit retry can recover', async () => {
    let imports = 0;
    const expected = { marker: 'loaded' } as unknown as ProjectDocumentsModule;
    const loadProjectDocuments = createProjectDocumentLoader(async () => {
      imports += 1;
      if (imports === 1) throw new Error('optional module unavailable');
      return expected;
    });

    await expect(loadProjectDocuments()).rejects.toThrow('optional module unavailable');
    await expect(loadProjectDocuments()).resolves.toBe(expected);
    expect(imports).toBe(2);
  });
});
