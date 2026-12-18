/**
 * `seedHeldRunWith` on fake IndexedDB with the real runner, executor, look save and notes store: the run it seeds
 * must give the repeat offer exactly `held - 1` photos of one reason. Only the page bindings differ from the page:
 * the project is written with `saveProject` instead of a drop, JPEGs are made and read with jpeg-js instead of a
 * canvas and the browser decoder, and the run is claimed and executed here instead of by the page's coordinator.
 * Node environment, not jsdom: under jsdom the candidate store refuses every finished photo as an invalid transition,
 * so a jsdom run holds all of them for a reason the page never gives.
 */
import { IDBFactory } from 'fake-indexeddb';
import jpeg from 'jpeg-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectMethodContextShadow } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { readContextNotes } from '@/lib/automation/project/context/contextNotesStore';
import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { runProjectMethodJob } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { readAskProjectNextStep } from '@/ui/automation/agentRun/creative/partner/AskProjectNextStep';
import { askProjectRepeatFix } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import { seedHeldRunWith, type SeedHeldRunPorts } from './pageSeed';

const link = vi.hoisted(() => vi.fn());
vi.mock('@/ui/projects/projectDocumentLinkage', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/projectDocumentLinkage')>(), getProjectDocumentLink: link,
}));

/** The page's localStorage, for the notes, decisions and fixes stores. */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); }, clear: () => { map.clear(); },
    key: index => [...map.keys()][index] ?? null, get length() { return map.size; },
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', memoryStorage());
});
afterEach(() => { vi.unstubAllGlobals(); link.mockReset(); useLibraryStore.setState({ projects: [] }); });

/** Fake-IndexedDB stores standing in for the page's; everything the seed calls between them is real. */
function testPorts() {
  const bytesByRef = new Map<string, Uint8Array>();
  let project = null as LibraryProject | null;
  const database = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `seed-${crypto.randomUUID()}`,
    readProject: async () => project });
  const readSource = async (_project: LibraryProject, refId: string): Promise<LocalMethodSource> => {
    const bytes = bytesByRef.get(refId)!;
    const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
    return { width: decoded.width, height: decoded.height, rgba: new Uint8Array(decoded.data), identity: refId, revision: '1',
      decoder: 'jpeg-js', orientation: 1, profile: 'srgb', originalByteDigest: await sha256Bytes(bytes), originalByteLength: bytes.byteLength };
  };
  const ports: SeedHeldRunPorts = {
    encode: async picture => jpeg.encode({ data: picture.rgba, width: picture.width, height: picture.height }, 90).data,
    async createProject(name, files) {
      const made: LibraryProject = { id: 'seed-project', name, createdAt: 10, updatedAt: 10, documents: files.map((file, index) => {
        const id = `ref-${index.toString()}`;
        bytesByRef.set(id, file.bytes);
        return { id, title: file.name, thumbnail: null, addedAt: 10, width: 320, height: 320, layerCount: 1, revisionAtAdd: 1,
          source: { kind: 'snapshot' as const, tileDocumentId: `head-${id}`, fidelity: 'editable' as const }, versions: [] };
      }) };
      await saveProject(made);
      project = made;
      return made;
    },
    readSource,
    async runLook(submission) {
      const submitted = await database.submit(submission);
      if (submitted.status === 'conflict') throw new Error('conflict');
      const claimed = await database.claim(submitted.job.id, 'tab', 600_000);
      if (claimed.status !== 'claimed') throw new Error(`claim ${claimed.status}`);
      await runProjectMethodJob(claimed.job, claimed.fence, database, {
        readSource,
        contextShadow: createProjectMethodContextShadow({ loadProject: async () => project, database }),
      }, async () => project, { assertActive() {} });
      return submitted.job.id;
    },
    database,
    readNotes: (projectId, jobId) => readContextNotes(projectId).jobs.find(entry => entry.jobId === jobId)?.notes ?? [],
  };
  return { ports, database, project: () => project! };
}

describe('seedHeldRunWith', () => {
  it('runs the look for real: the held photos and notes it leaves give the repeat offer exactly held - 1 photos', async () => {
    const { ports, database, project } = testPorts();
    const seeded = await seedHeldRunWith(ports, { held: 6, ready: 3 });

    expect(seeded.mode).toBe('real-run');
    expect(seeded.heldRefIds).toEqual(['ref-3', 'ref-4', 'ref-5', 'ref-6', 'ref-7', 'ref-8']);
    expect(seeded.readyRefIds).toEqual(['ref-0', 'ref-1', 'ref-2']);
    expect(seeded.reason).toBe('source-enlargement-required');
    expect(seeded.pictureIndex).toEqual(Object.fromEntries(project().documents.map((ref, index) => [ref.id, index])));

    // The runner, not this file, measured the holds: each skipped item carries its own enlargement figures.
    const { items } = await database.listItems(seeded.jobId);
    for (const item of items.filter(row => row.status === 'skipped')) {
      const receipt = JSON.parse(item.methodFailureJson!) as { failures: string[]; requiredEnlargement: number; enlargementLimit: number };
      expect(receipt.failures).toEqual(['source-enlargement-required']);
      expect(receipt.requiredEnlargement).toBeGreaterThan(receipt.enlargementLimit);
    }

    // The offer, read the way Ask reads it after a Keep on the first held photo, through the default notes,
    // decisions and fixes stores.
    useLibraryStore.setState({ projects: [project()] });
    link.mockReturnValue({ projectId: seeded.projectId, refId: seeded.heldRefIds[0], projectCreatedAt: project().createdAt });
    const read = await readAskProjectNextStep('open-photo', new AbortController().signal, { database });
    expect(read?.step).toMatchObject({ jobId: seeded.jobId, remaining: 5, reason: seeded.reason });
    const plan = askProjectRepeatFix({ projectId: seeded.projectId, jobId: seeded.jobId, kept: { words: 'Make it warmer', madeBy: 'engine' },
      keptRefId: seeded.heldRefIds[0]!, reason: read!.step.reason, held: read!.held, perPhotoCostMicros: 11_000 });
    expect(plan).toMatchObject({ kind: 'needs-consent', reason: 'source-enlargement-required', count: 5, total: 55_000 });
    expect(new Set(plan!.refIds)).toEqual(new Set(seeded.heldRefIds.slice(1)));
  }, 120_000);

  it('refuses too few photos to prove a look or to make an offer, before drawing anything', async () => {
    const { ports } = testPorts();
    const encode = vi.spyOn(ports, 'encode');
    await expect(seedHeldRunWith(ports, { held: 6, ready: 2 })).rejects.toThrow('ready >= 3');
    await expect(seedHeldRunWith(ports, { held: 1, ready: 3 })).rejects.toThrow('held >= 2');
    await expect(seedHeldRunWith(ports, { held: 25, ready: 3 })).rejects.toThrow('at most 27');
    expect(encode).not.toHaveBeenCalled();
  });
});
