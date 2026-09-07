import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import type * as Probe from './fixtureProbe';

type ProbeModule = typeof Probe;
async function runProbe<K extends keyof ProbeModule>(page: Page, method: K): Promise<Awaited<ReturnType<ProbeModule[K]>>> {
  return page.evaluate(async ({ name, url }) => {
    const module: ProbeModule = await import(url);
    return module[name]();
  }, { name: method, url: '/__probe/probe.js' }) as Promise<Awaited<ReturnType<ProbeModule[K]>>>;
}
const evidence = '/private/tmp/cp19-rollback-evidence';

test('native Chromium preserves populated v4 Library and Jobs through candidate v5 and compatible rollback', async ({ page, context, request }) => {
  mkdirSync(evidence, { recursive: true });
  const externalRequests: string[] = [];
  const writes: string[] = [];
  context.on('request', event => {
    const url = new URL(event.url());
    if (url.protocol.startsWith('http') && url.origin !== 'http://127.0.0.1:4238') externalRequests.push(event.url());
    if (!['GET', 'HEAD', 'OPTIONS'].includes(event.method())) writes.push(`${event.method()} ${event.url()}`);
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.protocol.startsWith('http') && url.origin !== 'http://127.0.0.1:4238' ? route.abort() : route.continue();
  });
  const candidateArtifact = await (await request.post('/__switch/candidate')).json();
  expect(candidateArtifact.sha).toBe('389e96d82a559df8117fe2cebbcebc5fed13986d');
  await page.goto('/__seed.html');
  const legacy = await runProbe(page, 'seedLegacyV4');
  expect(legacy.library.version).toBe(4);
  expect(legacy.jobs.version).toBe(4);
  expect(legacy.tiles.version).toBe(2);
  await page.goto('/');
  await expect(page.locator('[data-project-card="project-1"]')).toBeVisible();
  const upgraded = await runProbe(page, 'inspect');
  expect(upgraded.library.version).toBe(5);
  expect(upgraded.jobs.version).toBe(5);
  expect(upgraded.projectDigest).toBe(legacy.projectDigest);
  expect(upgraded.tiles.digest).toBe(legacy.tiles.digest);
  expect(upgraded.examples).toMatchObject({ code: 'ready', examples: [{ example: { id: 'legacy-example' } }], events: [{ eventId: 'legacy-event' }] });
  for (const name of ['jobs', 'events', 'jobItems', 'interactiveRunCheckpoints']) expect(upgraded.jobs.rows[name]).toEqual(legacy.jobs.rows[name]);
  expect(upgraded.photos.every(photo => photo.fidelity === 'editable')).toBe(true);
  expect(upgraded.photos[0]?.compositeDigest).not.toBe(upgraded.photos[1]?.compositeDigest);
  expect(await runProbe(page, 'oldOpeners')).toEqual(['VersionError', 'VersionError']);

  const saved = await runProbe(page, 'saveCurrentData');
  expect(saved.context).toMatchObject({ code: 'saved', revision: 1, projectRevision: 2 });
  expect(saved.series).toMatchObject({ status: 'stored', record: { revision: 0, payload: { status: 'idle' } } });
  expect(saved.snapshot.context).toMatchObject({ code: 'ready', records: [{ id: 'candidate-direction', disposition: 'usable' }] });
  expect(saved.snapshot.photos).toEqual(upgraded.photos);
  expect(saved.snapshot.tiles.digest).toBe(legacy.tiles.digest);
  await page.reload();
  await expect(page.locator('[data-project-card="project-1"]')).toBeVisible();
  const candidateReopen = await runProbe(page, 'inspect');
  expect(candidateReopen.projectDigest).toBe(saved.snapshot.projectDigest);
  expect(candidateReopen.jobs.rows.seriesDrafts).toEqual(saved.snapshot.jobs.rows.seriesDrafts);
  expect(candidateReopen.photos).toEqual(upgraded.photos);

  // A future record must remain durable while its positive interpretation is unavailable.
  const future = await runProbe(page, 'seedFutureContext');
  expect(future.context).toEqual({ code: 'refused', reason: 'corrupt-store' });
  expect(future.examples).toMatchObject({ code: 'ready' });
  await page.goto('/__seed.html');
  const rollbackArtifact = await (await request.post('/__switch/rollback')).json();
  expect(rollbackArtifact.sha).toBe('24a74ead3361953b44a6df21ce806674430cd5dc');
  await page.goto('/');
  await expect(page.locator('[data-project-card="project-1"]')).toBeVisible();
  // No user action or write probe precedes this complete readonly inspection.
  const rollback = await runProbe(page, 'inspect');
  expect(rollback.projectDigest).toBe(future.projectDigest);
  expect(rollback.photos).toEqual(upgraded.photos);
  expect(rollback.tiles.digest).toBe(legacy.tiles.digest);
  expect(rollback.library.rows.creativeContinuity).toEqual(future.library.rows.creativeContinuity);
  expect(rollback.examples).toEqual(future.examples);
  expect(rollback.context).toEqual({ code: 'refused', reason: 'corrupt-store' });
  expect(rollback.jobs.rows).toEqual(future.jobs.rows);
  expect(rollback.seriesInspection).toMatchObject({ writesEnabled: false, influenceEnabled: false, unknownRecords: 1, overLimit: null });
  const afterCollection = await runProbe(page, 'collectInertSeries');
  expect(afterCollection.jobs.rows.seriesDrafts).toEqual(future.jobs.rows.seriesDrafts);
  expect(await runProbe(page, 'oldOpeners')).toEqual(['VersionError', 'VersionError']);
  expect(externalRequests).toEqual([]);
  expect(writes).toEqual([]);
  await page.screenshot({ path: `${evidence}/rollback-hub.png`, fullPage: true });

  // Actual public UI reopens the retained native history snapshot after rollback.
  await page.locator('[data-project-card="project-1"]').click();
  await page.locator('[data-doc-versions]').click();
  await expect(page.locator('[data-doc-versions-popover]')).toBeVisible();
  await page.locator('[data-doc-version-open]').first().click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(page.locator('#canvas-workspace > canvas[data-effect-comparison-active]')).toBeVisible();
  const opened = await runProbe(page, 'inspect');
  expect(opened.photos).toEqual(upgraded.photos);
  expect(opened.project?.documents[0]?.versions).toEqual(upgraded.project?.documents[0]?.versions);
  await page.screenshot({ path: `${evidence}/rollback-native-history.png`, fullPage: true });
  writeFileSync(`${evidence}/qualification.json`, JSON.stringify({ candidateArtifact, rollbackArtifact,
    legacy, upgraded, saved, candidateReopen, future, rollback, afterCollection, opened,
    externalRequests, writes, browser: context.browser()?.version() }, null, 2));
});
