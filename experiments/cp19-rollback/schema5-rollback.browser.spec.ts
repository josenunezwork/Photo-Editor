import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type * as Probe from './fixtureProbe';
import type * as CandidateProbe from './candidateProbe';

type ProbeModule = typeof Probe;
async function runProbe<K extends keyof ProbeModule>(page: Page, method: K): Promise<Awaited<ReturnType<ProbeModule[K]>>> {
  return page.evaluate(async ({ name, url }) => {
    const module: ProbeModule = await import(url);
    return module[name]();
  }, { name: method, url: '/__probe/probe.js' }) as Promise<Awaited<ReturnType<ProbeModule[K]>>>;
}
/** The candidate-only entry: writers the compatible rollback revision does not have. */
async function runCandidateProbe(page: Page, expectedProjectRevision: number): Promise<Awaited<ReturnType<typeof CandidateProbe.saveOwnedDirection>>> {
  return page.evaluate(async ({ url, revision }) => {
    const module: typeof CandidateProbe = await import(url);
    return module.saveOwnedDirection(revision);
  }, { url: '/__probe/candidate.js', revision: expectedProjectRevision }) as Promise<Awaited<ReturnType<typeof CandidateProbe.saveOwnedDirection>>>;
}
const evidence = '/private/tmp/cp19-rollback-evidence';
const artifacts = process.env.CP19_ARTIFACTS ?? '/private/tmp/cp19-rollback-artifacts';
/**
 * The SHAs are read from the manifest the fixture build wrote, so the candidate
 * is whatever tree was actually built rather than a revision frozen into this
 * spec; the rollback target is separately pinned to the documented compatible
 * build, because which release a rollback may land on is a fixed fact.
 */
const built = JSON.parse(readFileSync(`${artifacts}/manifest.json`, 'utf8'));
const DOCUMENTED_ROLLBACK_SHA = '24a74ead3361953b44a6df21ce806674430cd5dc';
function rows(dump: { rows: Record<string, unknown[]> }, store: string, kind: string): unknown[] {
  return (dump.rows[store] ?? []).filter(row => (row as { kind?: unknown }).kind === kind);
}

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
  expect(candidateArtifact.sha).toBe(built.candidate.sha);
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

  // The candidate's own new context rows: one named direction that owns the
  // preview it created, written through the production API the rollback
  // revision does not have.
  if (saved.context.code !== 'saved') throw new Error(`Candidate context save refused: ${saved.context.code}`);
  const owned = await runCandidateProbe(page, saved.context.projectRevision);
  expect(owned.result).toMatchObject({ code: 'saved' });
  const ownedLibrary = owned.snapshot.library;
  expect(rows(ownedLibrary, 'creativeContinuity', 'context-owned-preview')).toHaveLength(1);
  expect(rows(ownedLibrary, 'creativeContinuity', 'context-record')
    .filter(row => (row as { recordId?: unknown }).recordId === 'candidate-owned-direction')).toHaveLength(1);
  expect((ownedLibrary.rows.creativeContinuity ?? []).some(row => (row as { id?: unknown }).id === 'lifecycle')).toBe(true);
  expect(owned.snapshot.photos).toEqual(upgraded.photos);
  expect(owned.snapshot.jobs.rows.seriesDrafts).toEqual(saved.snapshot.jobs.rows.seriesDrafts);

  // A future record must remain durable while its positive interpretation is unavailable.
  const future = await runProbe(page, 'seedFutureContext');
  expect(future.context).toEqual({ code: 'refused', reason: 'corrupt-store' });
  expect(future.examples).toMatchObject({ code: 'ready' });
  await page.goto('/__seed.html');
  const rollbackArtifact = await (await request.post('/__switch/rollback')).json();
  expect(rollbackArtifact.sha).toBe(built.rollback.sha);
  expect(rollbackArtifact.sha).toBe(DOCUMENTED_ROLLBACK_SHA);
  await page.goto('/');
  await expect(page.locator('[data-project-card="project-1"]')).toBeVisible();
  // No user action or write probe precedes this complete readonly inspection.
  const rollback = await runProbe(page, 'inspect');
  expect(rollback.projectDigest).toBe(future.projectDigest);
  expect(rollback.photos).toEqual(upgraded.photos);
  expect(rollback.tiles.digest).toBe(legacy.tiles.digest);
  expect(rollback.library.rows.creativeContinuity).toEqual(future.library.rows.creativeContinuity);
  // The rollback build has no reader for either new row kind; both must survive it unread.
  // Non-vacuity first: an equality between two empty lists would prove nothing.
  expect(rows(rollback.library, 'creativeContinuity', 'context-owned-preview')).toHaveLength(1);
  expect(rows(rollback.library, 'creativeContinuity', 'context-owned-preview'))
    .toEqual(rows(owned.snapshot.library, 'creativeContinuity', 'context-owned-preview'));
  expect((rollback.library.rows.creativeContinuity ?? []).some(row => (row as { id?: unknown }).id === 'lifecycle')).toBe(true);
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
    built, documentedRollbackSha: DOCUMENTED_ROLLBACK_SHA,
    legacy, upgraded, saved, candidateReopen, owned, future, rollback, afterCollection, opened,
    externalRequests, writes, browser: context.browser()?.version() }, null, 2));
});
