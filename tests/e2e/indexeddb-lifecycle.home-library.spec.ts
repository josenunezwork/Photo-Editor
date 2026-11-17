import { expect, test } from '@playwright/test';

test('Library raw opens close on versionchange so a second tab can upgrade without blocking', async ({ context, page }) => {
  await page.goto('/');
  const second = await context.newPage();
  await second.goto('/');

  const opened = await page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    const db = await library.openCreativeExampleDatabaseV1();
    (window as typeof window & { __idbLifecycleDb?: IDBDatabase }).__idbLifecycleDb = db;
    return { stores: [...db.objectStoreNames].sort(), version: db.version };
  });
  expect(opened.version).toBe(9);
  expect(opened.stores).toEqual([
    'creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts',
    'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections',
    'imageMethods', 'projects', 'providerKeys', 'recentAssets',
  ]);

  const upgrade = await second.evaluate((nextVersion) => new Promise<{ blocked: boolean; upgraded: boolean }>((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library', nextVersion);
    let blocked = false;
    request.onblocked = () => { blocked = true; };
    request.onupgradeneeded = () => undefined;
    request.onerror = () => reject(request.error ?? new Error('Library upgrade failed.'));
    request.onsuccess = () => {
      request.result.close();
      resolve({ blocked, upgraded: true });
    };
  }), opened.version + 1);
  expect(upgrade).toEqual({ blocked: false, upgraded: true });

  await page.evaluate(() => {
    (window as typeof window & { __idbLifecycleDb?: IDBDatabase }).__idbLifecycleDb?.close();
  });
  await second.close();
});

test('Library custom transactions stay active, atomic, and serialized across tabs', async ({ context, page }) => {
  await page.goto('/');
  const second = await context.newPage();
  await second.goto('/');

  await page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    await library.saveProject({
      id: 'transaction-project',
      name: 'Transaction project',
      createdAt: 1,
      updatedAt: 2,
      documents: [],
    });
    await library.runCreativeExampleTransactionV1(
      'readwrite',
      (_projects, _examples, exampleStore, _continuity, continuityStore) => {
        exampleStore.put({ id: 'transaction-example', projectId: 'transaction-project' });
        continuityStore.put({ id: 'transaction-context', projectId: 'transaction-project' });
      },
    );
  });

  await Promise.all([
    page.evaluate(async () => {
      const { mutateProject } = await import('/src/lib/library/libraryDb.ts');
      await mutateProject('transaction-project', (project) => ({
        ...project,
        notes: 'First tab',
        updatedAt: project.updatedAt + 1,
      }));
    }),
    second.evaluate(async () => {
      const { mutateProject } = await import('/src/lib/library/libraryDb.ts');
      await mutateProject('transaction-project', (project) => ({
        ...project,
        colorTag: 'blue',
        updatedAt: project.updatedAt + 1,
      }));
    }),
  ]);

  const committed = await page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    const project = await library.loadProjectStrict('transaction-project');
    const companions = await library.runCreativeExampleTransactionV1(
      'readonly',
      (_projects, examples, _exampleStore, continuity) => ({ examples, continuity }),
    );
    return { project, companions };
  });
  expect(committed.project).toMatchObject({ notes: 'First tab', colorTag: 'blue', updatedAt: 4 });
  expect(committed.companions.examples).toContainEqual({
    id: 'transaction-example',
    projectId: 'transaction-project',
  });
  expect(committed.companions.continuity).toContainEqual({
    id: 'transaction-context',
    projectId: 'transaction-project',
  });

  const aborted = await page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = original.call(this, value, key);
      if (this.name === 'creativeExamples' && (value as { id?: unknown }).id === 'aborted-example') {
        this.transaction.abort();
      }
      return request;
    };
    let rejected = false;
    try {
      await library.runCreativeExampleTransactionV1(
        'readwrite',
        (_projects, _examples, exampleStore, _continuity, continuityStore) => {
          exampleStore.put({ id: 'aborted-example', projectId: 'transaction-project' });
          continuityStore.put({ id: 'aborted-context', projectId: 'transaction-project' });
        },
      );
    } catch {
      rejected = true;
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    const rows = await library.runCreativeExampleTransactionV1(
      'readonly',
      (_projects, examples, _exampleStore, continuity) => ({ examples, continuity }),
    );
    return {
      rejected,
      hasExample: rows.examples.some((row) => (row as { id?: unknown }).id === 'aborted-example'),
      hasContext: rows.continuity.some((row) => (row as { id?: unknown }).id === 'aborted-context'),
    };
  });
  expect(aborted).toEqual({ rejected: true, hasExample: false, hasContext: false });

  const deleted = await page.evaluate(async () => {
    const library = await import('/src/lib/library/libraryDb.ts');
    await library.saveProject({
      id: 'delete-project',
      name: 'Delete project',
      createdAt: 3,
      updatedAt: 4,
      documents: [],
    });
    await library.runCreativeExampleTransactionV1(
      'readwrite',
      (_projects, _examples, exampleStore, _continuity, continuityStore) => {
        exampleStore.put({ id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(), memoryClosed: true });
        exampleStore.put({
          id: JSON.stringify(['example', 'delete-project', 'owned']),
          projectId: 'delete-project',
        });
        exampleStore.put({
          id: JSON.stringify(['example', 'other-project', 'foreign']),
          projectId: 'other-project',
        });
        continuityStore.put({
          id: JSON.stringify(['context', 'delete-project', 'owned']),
          projectId: 'delete-project',
        });
        continuityStore.put({
          id: JSON.stringify(['context', 'other-project', 'foreign']),
          projectId: 'other-project',
        });
      },
    );
    await library.deleteProjectWithTileIntegrity('delete-project');
    const rows = await library.runCreativeExampleTransactionV1(
      'readonly',
      (_projects, examples, _exampleStore, continuity) => ({ examples, continuity }),
    );
    return {
      project: await library.loadProjectStrict('delete-project'),
      ownedExample: rows.examples.some((row) => (row as { projectId?: unknown }).projectId === 'delete-project'),
      ownedContext: rows.continuity.some((row) => (row as { projectId?: unknown }).projectId === 'delete-project'),
      foreignExample: rows.examples.some((row) => (row as { projectId?: unknown }).projectId === 'other-project'),
      foreignContext: rows.continuity.some((row) => (row as { projectId?: unknown }).projectId === 'other-project'),
      memoryClosed: rows.examples.some((row) => (row as { id?: unknown; memoryClosed?: unknown }).id === 'lifecycle'
        && (row as { memoryClosed?: unknown }).memoryClosed === true),
    };
  });
  expect(deleted).toEqual({
    project: null,
    ownedExample: false,
    ownedContext: false,
    foreignExample: true,
    foreignContext: true,
    memoryClosed: true,
  });

  await second.close();
});
