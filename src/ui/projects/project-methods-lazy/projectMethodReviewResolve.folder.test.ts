import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { AutomationJobCoordinator } from '@/lib/automation/project/jobs/coordinator';
import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createProjectMethodSubmission } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { getPlatformHost, installPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import * as subjectCutout from '@/ui/projects/marketplace-batch-lazy/subjectCutout';
import {
  preparePointCutoutInReview,
  resolveNeedCheckGroupInReview,
  scanMarginTextGroupMarks,
} from './projectMethodReviewResolve';

afterEach(() => {
  vi.restoreAllMocks();
});

const GRANT = 'a'.repeat(32);

function paintRect(
  rgba: Uint8Array,
  w: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  rgb: readonly [number, number, number],
) {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = rgb[0];
      rgba[p + 1] = rgb[1];
      rgba[p + 2] = rgb[2];
      rgba[p + 3] = 255;
    }
  }
}

async function makeFolderSmallEligibleSource(identity: string, lastModified: number): Promise<LocalMethodSource> {
  const w = 32, h = 32;
  const rgba = new Uint8Array(w * h * 4);
  // 18 px product in 32x32 frame -> needs 1.42x enlargement (> 1.25x), eligible for keep-size.
  const pw = 14, ph = 18;
  paintRect(rgba, w, Math.floor((w - pw) / 2), Math.floor((h - ph) / 2), pw, ph, [72, 84, 98]);
  const digest = await sha256Bytes(rgba);
  return {
    width: w,
    height: h,
    rgba,
    identity,
    revision: `file:${lastModified}:${rgba.byteLength}`,
    decoder: 'browser-srgb-file-v1',
    orientation: 1,
    profile: 'srgb',
    originalByteDigest: digest,
    originalByteLength: rgba.byteLength,
  };
}

async function makeFolderMarginTextSource(identity: string, lastModified: number): Promise<LocalMethodSource> {
  const w = 400, h = 400;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  paintRect(rgba, w, 210, 40, 145, 320, [68, 76, 88]);
  for (const y0 of [120, 150]) {
    for (let i = 0; i < 7; i++) {
      const gx = 20 + i * 14;
      paintRect(rgba, w, gx, y0, 2, 14, [90, 90, 90]);
      if (i % 3 === 0) {
        paintRect(rgba, w, gx, y0, 8, 2, [90, 90, 90]);
        paintRect(rgba, w, gx, y0 + 6, 6, 2, [90, 90, 90]);
        paintRect(rgba, w, gx, y0 + 12, 8, 2, [90, 90, 90]);
      } else if (i % 3 === 1) {
        paintRect(rgba, w, gx + 6, y0, 2, 14, [90, 90, 90]);
        paintRect(rgba, w, gx, y0 + 6, 8, 2, [90, 90, 90]);
      } else {
        paintRect(rgba, w, gx, y0 + 12, 8, 2, [90, 90, 90]);
      }
    }
  }
  const digest = await sha256Bytes(rgba);
  return {
    width: w,
    height: h,
    rgba,
    identity,
    revision: `file:${lastModified}:${rgba.byteLength}`,
    decoder: 'browser-srgb-file-v1',
    orientation: 1,
    profile: 'srgb',
    originalByteDigest: digest,
    originalByteLength: rgba.byteLength,
  };
}

async function runSingleFolderPhotoJob(sourceAtRun: LocalMethodSource) {
  const version = await sampleTestVersion();
  const { proof } = await sampleTestProof(version);
  const project: LibraryProject = {
    id: 'folder-proj',
    name: 'Folder Photos',
    createdAt: 1,
    updatedAt: 1,
    documents: [{
      id: sourceAtRun.identity,
      title: 'Photo 0',
      thumbnail: null,
      addedAt: 1,
      width: sourceAtRun.width,
      height: sourceAtRun.height,
      layerCount: 1,
      revisionAtAdd: 1,
      source: { kind: 'folder', grantId: GRANT, path: 'shoots/day 1/photo.png' },
      versions: [],
    }],
  };
  const witness = (await methodSampleWitness(sourceAtRun.identity, sourceAtRun))!;
  const submission = await createProjectMethodSubmission({
    id: 'folder-job',
    dedupeKey: 'folder-run-1',
    project,
    version,
    proof,
    targets: [{ documentRefId: sourceAtRun.identity, source: witness }],
  });
  const database = new AutomationJobsDatabase({
    indexedDb: new IDBFactory(),
    databaseName: `folder-resolve-${crypto.randomUUID()}`,
    readProject: async () => project,
  });
  await database.submit(submission);
  const coordinator = new AutomationJobCoordinator({
    database,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => project,
    projectMethod: { readSource: async () => sourceAtRun },
  });
  const previous = getPlatformHost();
  installPlatformHost({
    ...previous,
    folders: {
      read: async () => ({ ok: true as const, value: sourceAtRun.rgba.slice() }),
      grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shoots' }] }),
    } as unknown as PlatformFoldersSection,
  });
  try {
    await coordinator.runNext();
  } finally {
    installPlatformHost(previous);
  }
  return { database, project };
}

describe('Review resolution on desktop folder-linked photos (fresh read-time lastModified)', () => {
  // DEFECT: projectMethodReviewResolve.ts:296 (`preparePointCutoutInReview`) compares witnesses with raw
  // `methodJobJson(witness) !== methodJobJson(expected)` instead of `sameProjectMethodFolderWitness`.
  // A desktop folder File's `lastModified` is the time it was read (`file:<now>:<size>`), so a second read
  // of the identical unchanged file always has a different `revision` and `preparePointCutoutInReview` returns null.
  it.fails('preparePointCutoutInReview opens and retries a desktop folder-linked photo when readSource stamps a fresh lastModified', async () => {
    const s = await methodJobTestSetup(undefined, 'folder');
    const source = s.sources[0]!;
    const pixelDigest = await sha256Bytes(source.rgba);
    const runRead = { ...source, revision: `file:1000:${source.originalByteLength}` };
    const reviewRead = { ...source, revision: `file:2000:${source.originalByteLength}` };

    // Run fails subject cutout so photo 0 lands in Need a check.
    s.publication.readSource.mockResolvedValueOnce({
      ...runRead,
      evidence: {
        width: source.width,
        height: source.height,
        pixelDigest,
        refusalReason: 'not-separated; local-object-model-unavailable',
      },
    });
    await s.coordinator.runNext();

    const item = (await s.database.listItems('method-job')).items[0]!;
    expect(item).toMatchObject({ status: 'skipped', needsCheck: true });

    // Review reads the same unchanged folder file later, so File.lastModified is now 2000 instead of 1000.
    const review = await preparePointCutoutInReview({
      database: s.database,
      jobId: 'method-job',
      project: s.project,
      readSource: async () => reviewRead,
      ordinal: 0,
      documentRefId: source.identity,
      signal: new AbortController().signal,
    });

    expect(review).not.toBeNull();
    const alpha = Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!);
    vi.spyOn(subjectCutout, 'computeSubjectCutout').mockResolvedValueOnce({ method: 'contrast', alpha });
    expect(await review!.retry({ x: 0.42, y: 0.54 }, new AbortController().signal)).toBe(true);
  });

  // DEFECT: projectMethodReviewResolve.ts:572 (`resolveHeldReviewRows` / `resolveNeedCheckGroupInReview`)
  // uses raw `methodJobJson(witness) !== methodJobJson(projectMethodSource(target))` instead of
  // `sameProjectMethodFolderWitness`, rejecting every desktop folder-linked photo as `stillNeedsCheck`.
  it.fails('resolveNeedCheckGroupInReview promotes a desktop folder-linked photo held for enlargement when readSource stamps a fresh lastModified', async () => {
    const smallAtRun = await makeFolderSmallEligibleSource('photo-0', 1000);
    const { database, project } = await runSingleFolderPhotoJob(smallAtRun);

    const item = (await database.listItems('folder-job')).items[0]!;
    expect(item).toMatchObject({ status: 'skipped', needsCheck: true });

    const smallAtReview = await makeFolderSmallEligibleSource('photo-0', 2500);
    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'folder-job',
      ordinals: [0],
      override: 'keep-size',
      project,
      database,
      readSource: async () => smallAtReview,
    });

    expect(outcome).toEqual({ promoted: 1, stillNeedsCheck: 0, total: 1 });
  });

  // DEFECT: projectMethodReviewResolve.ts:160 (`scanMarginTextGroupMarks`) uses raw
  // `methodJobJson(witness) !== methodJobJson(projectMethodSource(target))` instead of
  // `sameProjectMethodFolderWitness`, skipping every desktop folder-linked photo during margin-text scan.
  it.fails('scanMarginTextGroupMarks scans a desktop folder-linked photo when readSource stamps a fresh lastModified', async () => {
    const marginAtRun = await makeFolderMarginTextSource('photo-0', 1000);
    const { database, project } = await runSingleFolderPhotoJob(marginAtRun);

    // Control: when lastModified happens to match the run's read time, the same photo scans cleanly.
    const sameTimestampScan = await scanMarginTextGroupMarks({
      jobId: 'folder-job',
      ordinals: [0],
      project,
      database,
      readSource: async () => marginAtRun,
    });
    expect(sameTimestampScan.marks.length).toBeGreaterThan(0);

    // Real desktop folder behavior: the second read stamps a newer lastModified for identical bytes.
    const marginAtReview = await makeFolderMarginTextSource('photo-0', 3000);
    const scanned = await scanMarginTextGroupMarks({
      jobId: 'folder-job',
      ordinals: [0],
      project,
      database,
      readSource: async () => marginAtReview,
    });

    expect(scanned.marks.length).toBeGreaterThan(0);
    expect(scanned.markIdsByOrdinal.get(0)).not.toBeNull();
  });
});
