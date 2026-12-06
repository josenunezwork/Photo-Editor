import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { ProjectMethodTarget } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { PixelBuffer } from '@/lib/export/encode';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, PROJECT_SNAPSHOT_TILE_DATABASE } from '@/lib/library/projectDocuments';
import { IndexedDbTileStore, extractRgbaTiles } from '@/lib/platform/tileStore';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as sessions from '@/ui/projects/projectEditorSession';
import { projectMethodKeepPorts, type ProjectMethodKeepEstimate } from './projectMethodKeepHost';

const PROJECT_ID = 'project';
const LIMIT = 16384;
const actions = { projectMethodRenderer: () => ({ maxTextureSize: LIMIT }) } as unknown as CanvasActions;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

async function profile() {
  const { definition } = await sampleTestVersion();
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected an editable photo look');
  return { ...definition.artifact.targetProfile, width: 1200, height: 1200, shadow: 'keep' as const };
}

/** A composite-only saved original; `corrupt` declares editable fidelity without its layer resources. */
async function storeSnapshot(tileDocumentId: string, size: number, corrupt = false): Promise<void> {
  const document = createDocument({ name: tileDocumentId, width: size, height: size,
    layers: [createRasterLayer({ name: 'Photo', width: size, height: size })] });
  const composite: PixelBuffer = { width: size, height: size, data: new Uint8Array(size * size * 4).fill(90) };
  await new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE }).saveDocument({
    documentId: tileDocumentId,
    estimatedBytes: composite.data.byteLength,
    payload: corrupt ? { version: 1 as const, document, fidelity: 'editable' as const } : { version: 1 as const, document },
    resourceIds: [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID],
    savedAt: 10,
    sessionKey: tileDocumentId,
    version: 1,
  }, [{
    checkpoint: { documentId: tileDocumentId, height: size, layerId: PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
      revision: document.revision, savedAt: 10, tileSize: 256, width: size },
    mode: 'replace',
    tiles: extractRgbaTiles(composite.data, size, size),
  }]);
}

function target(documentRefId: string, size: number, head: string | null, versionCount = 0): ProjectMethodTarget {
  return { documentRefId, headTileDocumentId: head, revisionAtAdd: null, versionCount, sourceJson: JSON.stringify({ width: size, height: size }) };
}

/** 300 targets: saved originals plus one of each case the single estimate distinguishes. */
async function reviewTargets(): Promise<ProjectMethodTarget[]> {
  const targets: ProjectMethodTarget[] = [];
  for (let index = 0; index < 300; index++) {
    const size = 6 + (index % 7);
    const head = `tile-${index}`;
    if (index === 0) { await storeSnapshot(head, size, true); targets.push(target(`photo-${index}`, size, head)); continue; }
    if (index === 1) { targets.push(target(`photo-${index}`, size, 'missing-tile')); continue; }
    if (index === 2) { targets.push(target(`photo-${index}`, LIMIT + 1, null)); continue; }
    if (index === 3) { targets.push(target('open-photo', size, 'not-read-because-open')); continue; }
    if (index === 4) { targets.push(target(`photo-${index}`, size, null, MAX_DOCUMENT_VERSIONS)); continue; }
    if (index === 5) { targets.push(target(`photo-${index}`, LIMIT, null)); continue; }
    if (index === 6) { targets.push(target(`photo-${index}`, 2000, null)); continue; }
    await storeSnapshot(head, size);
    targets.push(target(`photo-${index}`, size, head));
  }
  return targets;
}

function openTabForOpenPhoto() {
  const document = createDocument({ name: 'Open', width: 40, height: 30, layers: [createRasterLayer({ name: 'Open', width: 40, height: 30 })] });
  vi.spyOn(sessions, 'projectEditorSession').mockImplementation((projectId, refId) => projectId === PROJECT_ID && refId === 'open-photo'
    ? { tabId: 'tab', document, preview: undefined, revisionAtOpen: document.revision }
    : null as unknown as ReturnType<typeof sessions.projectEditorSession>);
}

function countSnapshotTransactions() {
  const original = IDBDatabase.prototype.transaction;
  let count = 0;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    if (this.name === PROJECT_SNAPSHOT_TILE_DATABASE) count++;
    return original.apply(this, args);
  });
  return () => count;
}

it('estimates 300 review photos in one header transaction with the single estimate\'s answer for each', async () => {
  const targets = await reviewTargets();
  openTabForOpenPhoto();
  const ports = projectMethodKeepPorts(actions);
  const output = await profile();
  const transactions = countSnapshotTransactions();

  const batch = await ports.estimatePublications(PROJECT_ID, targets.map((item, ordinal) => ({ ordinal, target: item, profile: output })));
  expect(transactions()).toBe(1);

  const singles: ProjectMethodKeepEstimate[] = [];
  for (const item of targets) singles.push(await ports.estimatePublication(PROJECT_ID, item, output));
  expect(transactions()).toBeGreaterThan(250);
  expect(targets.map((_, ordinal) => batch.get(ordinal))).toEqual(singles);

  expect(singles.slice(0, 7)).toEqual([null, null, 'cannot-open', expect.any(Number), 'versions-full', 'keep-storage', expect.any(Number)]);
  expect(new Set(singles.map(value => typeof value === 'number' ? 'bytes' : value))).toEqual(
    new Set(['bytes', null, 'cannot-open', 'versions-full', 'keep-storage']));
});

it('answers null for every photo when the texture limit is unknown, as the single estimate does', async () => {
  const unknownLimit = { projectMethodRenderer: () => ({ maxTextureSize: null }) } as unknown as CanvasActions;
  await storeSnapshot('tile', 8);
  const targets = [target('a', 8, 'tile'), target('b', 8, null), target('c', 8, null, MAX_DOCUMENT_VERSIONS)];
  const ports = projectMethodKeepPorts(unknownLimit);
  const output = await profile();
  const batch = await ports.estimatePublications(PROJECT_ID, targets.map((item, ordinal) => ({ ordinal, target: item, profile: output })));
  const singles = await Promise.all(targets.map(item => ports.estimatePublication(PROJECT_ID, item, output)));
  expect([...batch.values()]).toEqual(singles);
  expect(singles).toEqual([null, null, 'versions-full']);
  expect((await ports.estimatePublications(PROJECT_ID, [])).size).toBe(0);
});
