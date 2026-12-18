import { describe, expect, it } from 'vitest';

import { runControlledProjectExport, type ProjectExportDeps } from '@/lib/library/batchExport';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import { exportAccount, type ExportAccount, type SettledExportResult } from './exportAccount';
import { teeProjectExport } from './exportTee';

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 10, height: 10, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}`, fidelity: 'editable' },
}));

function expectAddsUp(account: ExportAccount, projectIds: readonly string[], askedIds: readonly string[]): void {
  const { written, failed, notReached, leftOut } = account;
  const all = [...written, ...failed, ...notReached, ...leftOut];
  expect(new Set(all).size).toBe(all.length);
  expect(new Set([...written, ...failed, ...notReached])).toEqual(new Set(askedIds));
  expect(written.length + failed.length + notReached.length).toBe(account.asked);
  expect(account.asked + leftOut.length).toBe(account.inProject);
  expect(new Set(all)).toEqual(new Set([...projectIds, ...askedIds]));
}

async function exportThroughTee(project: readonly LibraryDocumentRef[], asked: readonly LibraryDocumentRef[], deps: ProjectExportDeps, stopAfter = Infinity) {
  const tee = teeProjectExport(deps);
  let checks = 0;
  const result = await runControlledProjectExport(asked, tee.deps, {
    current: () => checks++ < stopAfter, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: () => {},
  });
  const { files } = await tee.settle();
  const account = exportAccount(project.map(ref => ref.id), asked.map(ref => ref.id), new Set(files.map(file => file.photoId)), result);
  return { account, result };
}

const file = (ref: LibraryDocumentRef) => new File([ref.id], `${ref.id}.src`);

describe('exportAccount: the bar', () => {
  it('all written', async () => {
    const project = refs(6);
    const { account } = await exportThroughTee(project, project, { resolveFile: async ref => file(ref), download: () => {} });
    expectAddsUp(account, project.map(ref => ref.id), project.map(ref => ref.id));
    expect(account.written).toHaveLength(6);
  });

  it('stopped half-way to a folder, with two photos left out and one unreadable', async () => {
    const project = refs(10);
    const asked = project.slice(0, 8);
    let writes = 0;
    const { account, result } = await exportThroughTee(project, asked, {
      resolveFile: async ref => ref.id === 'photo-1' ? null : file(ref),
      delivery: { kind: 'folder', open: async () => ({ write: async () => (writes += 1) <= 3 }) },
    });
    expect(result.termination).toBe('stopped');
    expectAddsUp(account, project.map(ref => ref.id), asked.map(ref => ref.id));
    expect(account.written).toEqual(['photo-0', 'photo-2', 'photo-3']);
    expect(account.leftOut).toEqual(['photo-8', 'photo-9']);
    expect(account.notReached).toEqual(['photo-1', 'photo-4', 'photo-5', 'photo-6', 'photo-7']);
  });

  it('a ZIP that ran out of room wrote nothing', async () => {
    const project = refs(5);
    let writes = 0;
    const { account, result } = await exportThroughTee(project, project, {
      resolveFile: async ref => file(ref),
      delivery: { kind: 'zip', open: async () => ({
        write: async () => { if ((writes += 1) === 3) throw new StorageFullError('Not enough room.'); return true; },
        finish: async () => true,
      }) },
    });
    expect(result.delivery?.written).toEqual([]);
    expectAddsUp(account, project.map(ref => ref.id), project.map(ref => ref.id));
    expect(account.written).toEqual([]);
    expect(account.failed.length).toBeGreaterThan(0);
  });

  it('with no result, the hand-offs are what is written', () => {
    const account = exportAccount(['a', 'b', 'c'], ['a', 'b'], new Set(['a']), null);
    expect(account).toEqual({ inProject: 3, asked: 2, written: ['a'], failed: [], notReached: ['b'], leftOut: ['c'] });
  });

  it('holds over 300 seeded random results', () => {
    let seed = 0x2545f491;
    const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 0x1_0000_0000; };
    const pick = <T>(list: readonly T[], share: number) => list.filter(() => random() < share);
    for (let round = 0; round < 300; round += 1) {
      const project = Array.from({ length: Math.floor(random() * 30) }, (_, index) => `p${index}`);
      // Asked photos may repeat and may include one the project no longer lists.
      const asked = [...pick(project, 0.7), ...pick(project, 0.1), ...(random() < 0.2 ? ['gone'] : [])];
      const handedOff = new Set([...pick(asked, 0.6), ...(random() < 0.2 ? ['stranger'] : [])]);
      const failedIds = [...pick(asked, 0.2), ...(random() < 0.2 ? ['other'] : [])];
      const kind = random();
      const result: SettledExportResult | null = kind < 0.15 ? null : {
        termination: random() < 0.5 ? 'completed' : 'stopped', unrequested: 0,
        summary: { total: asked.length, succeeded: 0, failed: failedIds.map(id => ({ id, title: id, reason: 'r' })) },
        ...(kind < 0.6 ? { delivery: { kind: random() < 0.5 ? 'zip' as const : 'folder' as const, written: pick([...handedOff, 'x'], 0.7), skipped: [] } } : {}),
      };
      expectAddsUp(exportAccount(project, asked, handedOff, result), project, asked);
    }
  });

  it('places nothing from a result of the wrong shape and still adds up', () => {
    const broken = { termination: 'completed', unrequested: 0, summary: null, delivery: null } as unknown as SettledExportResult;
    const account = exportAccount(['a', 'b'], ['a', 'b'], new Set(['a']), broken);
    expectAddsUp(account, ['a', 'b'], ['a', 'b']);
    expect(account.written).toEqual(['a']);
  });
});
