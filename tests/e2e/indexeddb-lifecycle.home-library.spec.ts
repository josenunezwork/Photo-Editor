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
  expect(opened.version).toBe(5);
  expect(opened.stores).toEqual(['creativeContinuity', 'creativeExamples', 'projects', 'providerKeys', 'recentAssets']);

  const upgrade = await second.evaluate(() => new Promise<{ blocked: boolean; upgraded: boolean }>((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library', 6);
    let blocked = false;
    request.onblocked = () => { blocked = true; };
    request.onupgradeneeded = () => undefined;
    request.onerror = () => reject(request.error ?? new Error('Library upgrade failed.'));
    request.onsuccess = () => {
      request.result.close();
      resolve({ blocked, upgraded: true });
    };
  }));
  expect(upgrade).toEqual({ blocked: false, upgraded: true });

  await page.evaluate(() => {
    (window as typeof window & { __idbLifecycleDb?: IDBDatabase }).__idbLifecycleDb?.close();
  });
  await second.close();
});
