/**
 * Per-photo settle cost of a Saved-Look (project-method) job as its plan grows.
 * Hand-run, in no gate. Synthetic sources only; never opens a photo.
 *
 *   npx vite-node scripts/bench/settleCost/measure.ts [-- --sizes 50,300,600,1200 --settles 40 --json <out.json>]
 *
 * For each plan size it submits one method job to a fresh fake-indexeddb, claims it, then times
 * `skipNextMethodItem` for `--settles` consecutive photos (the per-photo settle every run takes; fake-indexeddb clones
 * in JS and rescans index entries on every put, which a browser does natively, so this column stays O(plan) here).
 * It then splits one settle on the stored record:
 *   idb        a bare fake-indexeddb get+put of the job row and one item row in one readwrite transaction
 *   main plan  the settle's own plan work before this change: two full record decodes (read, validate-before-write)
 *              plus the plan byte count
 *   new plan   the settle's own plan work after its first photo: one strict equality walk against the proven plan
 *              plus two record decodes that skip the plan decoder
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { IDBFactory } from 'fake-indexeddb';

import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LibraryProject } from '@/lib/library/types';
import { AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_JOBS_STORE, AutomationJobsDatabase, sameStoredPlanValue } from '@/lib/automation/project/jobs/database';
import { createProjectMethodSubmission } from '@/lib/automation/project/jobs/projectMethodPlan';
import { decodeAutomationJobRecord, decodeAutomationJobRecordWithDecodedPlan, utf8AutomationBytes } from '@/lib/automation/project/jobs/types';

function refuse(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error(`Refusing held-out path ${path}`);
  return path;
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const sizes = (arg('sizes') ?? '50,300,600,1200').split(',').map(Number);
const settles = Number(arg('settles') ?? 40);
const jsonOut = arg('json');

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function timeMany(repeats: number, run: () => void): number {
  const times: number[] = [];
  for (let index = 0; index < repeats; index += 1) {
    const start = performance.now(); run(); times.push(performance.now() - start);
  }
  return median(times);
}

async function measure(total: number) {
  const version = await sampleTestVersion(32);
  const { proof, sources: samples } = await sampleTestProof(version, 3, undefined, 1);
  const sources = [...samples, ...Array.from({ length: total - samples.length }, (_, index) => ({ ...samples[0]!, identity: `photo-${index + 3}` }))];
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1, documents: sources.map((source, index) => ({
    thumbnail: null, id: source.identity, title: `Photo ${index}`, addedAt: 1, width: source.width, height: source.height, layerCount: 1,
    revisionAtAdd: 1, source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const }, versions: [],
  })) };
  const witnesses = await Promise.all(sources.map(source => methodSampleWitness(source.identity, source)));
  const submission = await createProjectMethodSubmission({ id: 'method-job', dedupeKey: 'run-1', project, version, proof, reviewDrafts: true,
    targets: witnesses.map((source, index) => ({ documentRefId: sources[index]!.identity, source: source! })) });
  const indexedDb = new IDBFactory();
  const database = new AutomationJobsDatabase({ indexedDb, databaseName: `settle-${total}`, readProject: async () => project });
  await database.submit(submission);
  const claim = await database.claim('method-job', 'bench', 3_600_000);
  if (claim.status !== 'claimed') throw new Error('claim failed');
  const perSettle: number[] = [];
  for (let ordinal = 0; ordinal < Math.min(settles, total); ordinal += 1) {
    const start = performance.now();
    const result = await database.skipNextMethodItem('method-job', claim.fence, ordinal, 'Needs a check.');
    perSettle.push(performance.now() - start);
    if (result.status !== 'updated') throw new Error(`settle ${ordinal}: ${result.status}`);
  }
  const { job } = await database.load('method-job');
  if (!job) throw new Error('job missing');
  const stored = structuredClone(job);
  const repeats = 15;
  const split = {
    mainPlanMs: timeMany(repeats, () => { decodeAutomationJobRecord(stored); decodeAutomationJobRecord(job); utf8AutomationBytes(job.plan); }),
    newPlanMs: timeMany(repeats, () => {
      if (!sameStoredPlanValue(stored.plan, job.plan)) throw new Error('plans differ');
      decodeAutomationJobRecordWithDecodedPlan(stored, stored.plan); decodeAutomationJobRecordWithDecodedPlan(job, job.plan);
    }),
  };
  const raw = await new Promise<IDBDatabase>((done, fail) => {
    const open = indexedDb.open(`settle-${total}`); open.onsuccess = () => done(open.result); open.onerror = () => fail(open.error);
  });
  const idbTimes: number[] = [];
  for (let index = 0; index < repeats; index += 1) {
    const start = performance.now();
    await new Promise<void>((done, fail) => {
      const transaction = raw.transaction([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite');
      const jobs = transaction.objectStore(AUTOMATION_JOBS_STORE), items = transaction.objectStore(AUTOMATION_JOB_ITEMS_STORE);
      const get = jobs.get('method-job'); get.onsuccess = () => { jobs.put(get.result); };
      const item = items.get(['method-job', 0]); item.onsuccess = () => { items.put(item.result); };
      transaction.oncomplete = () => done(); transaction.onerror = () => fail(transaction.error);
    });
    idbTimes.push(performance.now() - start);
  }
  raw.close();
  const settleMedianMs = median(perSettle.slice(1)), idbMs = median(idbTimes);
  return { total, planBytes: utf8AutomationBytes(job.plan), settleMedianMs, settleFirstMs: perSettle[0]!, idbMs, ...split };
}

const rows = [];
for (const total of sizes) {
  const row = await measure(total);
  rows.push(row);
  console.log(`${String(total).padStart(5)} targets  plan ${(row.planBytes / 1024).toFixed(0).padStart(4)} KiB  settle ${row.settleMedianMs.toFixed(2).padStart(6)} ms`
    + ` (first ${row.settleFirstMs.toFixed(1)})  idb ${row.idbMs.toFixed(2).padStart(6)}  main plan ${row.mainPlanMs.toFixed(3).padStart(6)}  new plan ${row.newPlanMs.toFixed(3).padStart(6)} ms`);
}
const base = rows.find(row => row.total === 50) ?? rows[0]!;
for (const row of rows) {
  console.log(`ratio ${row.total}/${base.total}: settle ${(row.settleMedianMs / base.settleMedianMs).toFixed(2)}x`
    + `  main plan ${(row.mainPlanMs / base.mainPlanMs).toFixed(2)}x  new plan ${(row.newPlanMs / base.newPlanMs).toFixed(2)}x`);
}
if (jsonOut) writeFileSync(resolve(refuse(jsonOut)), `${JSON.stringify({ settles, rows }, null, 2)}\n`);
