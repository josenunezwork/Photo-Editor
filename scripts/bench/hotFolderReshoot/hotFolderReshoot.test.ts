// E13: Unit test against createHotFolder(config, deps) using made picture bytes from scripts/laneCheck/photos.mjs.
// Delivers a.jpg, lets it settle, then delivers a.jpg again with different bytes and a later modified time,
// recording every call the watched folder makes.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  type HotFolderConfig,
  type HotFolderDeps,
} from '@/lib/automation/project/hotFolder/hotFolder';
import { HOT_FOLDER_DEFAULT_OUTPUT, createHotFolder } from '@/lib/automation/project/hotFolder/hotFolderRun';
import { parseHotFolderLedger } from '@/lib/automation/project/hotFolder/hotFolderLedger';
import { HOT_FOLDER_LEDGER_FILE } from '@/lib/automation/project/hotFolder/hotFolderLedgerFile';
import type { DesktopErrorCode, DesktopFolderEntry, DesktopReply } from '@/lib/platform/host/desktopBridgeContract';
import { photo } from '../../laneCheck/photos.mjs';

const GRANT = '0123456789abcdef0123456789abcdef';
const OUT = HOT_FOLDER_DEFAULT_OUTPUT;
const LEDGER = `${OUT}/${HOT_FOLDER_LEDGER_FILE}`;
const CONFIG: HotFolderConfig = {
  grantId: GRANT,
  grantName: 'Watched',
  projectId: 'proj-e13',
  methodId: 'look-e13',
  outputSubfolder: OUT,
};

const ok = <T,>(value: T): DesktopReply<T> => ({ ok: true, value });
const fail = (code: DesktopErrorCode) => ({ ok: false as const, code });
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

interface RecordedAdd {
  readonly name: string;
  readonly byteLength: number;
  readonly digest: string;
  readonly documentId: string;
}

function makeHarness() {
  const files = new Map<string, { bytes: Uint8Array; modified: number }>();
  const dirs = new Set<string>([OUT]);
  let listener = null as ((change: { grantId: string; paths: readonly string[] }) => void) | null;

  const reads: string[] = [];
  const writes: Array<{ path: string; replace: boolean }> = [];
  const added: RecordedAdd[] = [];
  const runs: string[][] = [];
  const projectDocs = new Map<string, { name: string; digest: string; head: string }>();
  const timers: Array<() => void> = [];
  let nextDoc = 0;

  const putFile = (path: string, bytes: Uint8Array, modified: number) => {
    files.set(path, { bytes: new Uint8Array(bytes), modified });
  };
  const emit = (paths: string[]) => { listener?.({ grantId: GRANT, paths }); };

  const deps: HotFolderDeps = {
    folders: {
      entries: async () => {
        const list: DesktopFolderEntry[] = [...dirs].map(path => ({ path, kind: 'folder', size: 0, modified: 0 }));
        for (const [path, file] of files) {
          list.push({ path, kind: 'file', size: file.bytes.byteLength, modified: file.modified });
        }
        return ok(list);
      },
      read: async ({ path }) => {
        if (path !== LEDGER) reads.push(path);
        const file = files.get(path);
        return file ? ok(file.bytes) : fail('not-found');
      },
      write: async ({ path, bytes, replace }) => {
        const parent = path.slice(0, path.lastIndexOf('/'));
        if (parent && !dirs.has(parent)) return fail('not-found');
        if (files.has(path) && replace !== true) return fail('exists');
        writes.push({ path, replace: replace === true });
        files.set(path, { bytes: new Uint8Array(bytes), modified: 9999 });
        emit([path]);
        return ok(null);
      },
      watch: async () => ok(null),
      unwatch: async () => ok(null),
      onChanged: (cb) => { listener = cb; return () => { listener = null; }; },
    },
    isIngestable: (name) => /\.(jpe?g|png)$/iu.test(name),
    projectDeleted: () => false,
    // Mirrors HotFolderPanel.tsx addPhoto -> ingestFilesToProject: same exact name + same bytes
    // deduplicates to already-in-project; different bytes always adds a new project document.
    addPhoto: async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const digest = sha256(bytes);
      for (const [documentId, existing] of projectDocs) {
        if (existing.name === file.name && existing.digest === digest) {
          return { kind: 'already-in-project', documentId, head: existing.head };
        }
      }
      const documentId = `doc-${++nextDoc}`;
      projectDocs.set(documentId, { name: file.name, digest, head: 'h0' });
      added.push({ name: file.name, byteLength: bytes.byteLength, digest, documentId });
      return { kind: 'added', documentId, head: 'h0' };
    },
    runLook: async (documentIds) => {
      runs.push([...documentIds]);
      return 'started';
    },
    photoHead: (documentId) => projectDocs.get(documentId)?.head ?? null,
    exportPhoto: async (documentId) => new File([`kept-${documentId}`], 'result.png'),
    now: () => 10_000,
    schedule: (run) => {
      timers.push(run);
      return () => {
        const i = timers.indexOf(run);
        if (i >= 0) timers.splice(i, 1);
      };
    },
  };

  const hot = createHotFolder(CONFIG, deps);
  const tick = async () => {
    const due = timers.splice(0);
    for (const run of due) run();
    await hot.idle();
  };
  const markKept = (documentId: string, nextHead: string) => {
    const existing = projectDocs.get(documentId);
    if (existing) projectDocs.set(documentId, { ...existing, head: nextHead });
  };

  return { hot, files, reads, writes, added, runs, projectDocs, putFile, emit, tick, markKept };
}

describe('E13: re-shot file with the same name in Watch Folder', () => {
  it('adds a second project photo when a.jpg arrives again with different bytes and a later modified time', async () => {
    const shot1 = new Uint8Array(photo('plain'));
    const shot2 = new Uint8Array(photo('white'));
    expect(sha256(shot1)).not.toBe(sha256(shot2));

    const h = makeHarness();
    h.putFile('a.jpg', shot1, 1000);
    await h.hot.start();
    await h.tick();

    expect(h.reads).toEqual(['a.jpg']);
    expect(h.added).toHaveLength(1);
    expect(h.added[0]!.documentId).toBe('doc-1');
    expect(h.runs).toEqual([['doc-1']]);
    expect(h.projectDocs.size).toBe(1);

    // First shot is kept and written to the output subfolder.
    h.markKept('doc-1', 'h1-kept');
    await h.hot.collectKept();
    expect(h.writes.filter(w => w.path === `${OUT}/a.png`)).toEqual([{ path: `${OUT}/a.png`, replace: false }]);

    // Re-shoot: same filename a.jpg, different picture bytes, later modified timestamp.
    h.putFile('a.jpg', shot2, 5000);
    h.emit(['a.jpg']);
    await h.tick(); // first listing records pending { size, modified }
    await h.tick(); // second listing confirms stability and ingests

    // createHotFolder calls addPhoto a second time (no replace callback exists on HotFolderDeps),
    // resulting in a second project photo (doc-2) while doc-1 stays in the project.
    expect(h.reads).toEqual(['a.jpg', 'a.jpg']);
    expect(h.added).toHaveLength(2);
    expect(h.added.map(a => a.documentId)).toEqual(['doc-1', 'doc-2']);
    expect(h.added[0]!.digest).not.toBe(h.added[1]!.digest);
    expect(h.projectDocs.size).toBe(2);
    expect(h.projectDocs.has('doc-1')).toBe(true);
    expect(h.projectDocs.has('doc-2')).toBe(true);
    expect(h.runs).toEqual([['doc-1'], ['doc-2']]);

    // Ledger now points a.jpg at doc-2 while retaining the earlier output path to overwrite on Keep.
    const ledgerAfterReshoot = parseHotFolderLedger(h.files.get(LEDGER)!.bytes);
    expect(ledgerAfterReshoot.entries['a.jpg']).toMatchObject({
      size: shot2.byteLength,
      modified: 5000,
      state: 'queued',
      documentId: 'doc-2',
      submitted: true,
      output: `${OUT}/a.png`,
    });

    // When doc-2 is kept, it replaces the output file in GIMPshop output/, while doc-1 remains in the project.
    h.markKept('doc-2', 'h2-kept');
    await h.hot.collectKept();
    expect(h.writes.filter(w => w.path === `${OUT}/a.png`)).toEqual([
      { path: `${OUT}/a.png`, replace: false },
      { path: `${OUT}/a.png`, replace: true },
    ]);
    expect(h.projectDocs.size).toBe(2);
    console.log(
      `E13 result: adds-a-second-photo | reads=${h.reads.length} addPhoto=${h.added.length} `
      + `projectDocs=${h.projectDocs.size} runs=${JSON.stringify(h.runs)} `
      + `outputWrites=${h.writes.filter(w => w.path === `${OUT}/a.png`).length}`,
    );
  });

  it('also adds a second photo when re-shot bytes have the exact same byte length but a later modified time', async () => {
    const shot1 = new Uint8Array(photo('plain'));
    // Same byte length as shot1, one byte flipped in the payload so the hash differs.
    const shot2 = shot1.slice();
    shot2[shot2.length - 1] = shot2[shot2.length - 1]! ^ 0xff;
    expect(shot2.byteLength).toBe(shot1.byteLength);

    const h = makeHarness();
    h.putFile('a.jpg', shot1, 1000);
    await h.hot.start();
    await h.tick();
    expect(h.added.map(a => a.documentId)).toEqual(['doc-1']);

    h.putFile('a.jpg', shot2, 2000);
    h.emit(['a.jpg']);
    await h.tick();
    await h.tick();

    expect(h.added.map(a => a.documentId)).toEqual(['doc-1', 'doc-2']);
    expect(h.projectDocs.size).toBe(2);
    expect(h.runs).toEqual([['doc-1'], ['doc-2']]);
  });

  it('ignores a re-shot only when both byte size and modified time match the ledger entry', async () => {
    const shot1 = new Uint8Array(photo('plain'));
    const shot2 = shot1.slice();
    shot2[shot2.length - 1] = shot2[shot2.length - 1]! ^ 0xff;

    const h = makeHarness();
    h.putFile('a.jpg', shot1, 1000);
    await h.hot.start();
    await h.tick();

    h.putFile('a.jpg', shot2, 1000);
    h.emit(['a.jpg']);
    await h.tick();
    await h.tick();

    expect(h.added.map(a => a.documentId)).toEqual(['doc-1']);
    expect(h.projectDocs.size).toBe(1);
    expect(h.runs).toEqual([['doc-1']]);
  });
});
