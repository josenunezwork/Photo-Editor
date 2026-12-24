import { describe, expect, it, vi } from 'vitest';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { lookResultId } from '@/lib/automation/project/record/lookEvidenceAdapter';
import type { NewRecordEvent } from '@/lib/automation/project/record/recordEvents';
import { putResultBack, setAsideIds, setResultAside, subscribeSetAsideRecorded, type SetAsidePorts } from './setAside';

const project = { id: 'project', createdAt: 7 };
const digest = 'a'.repeat(64) as Sha256Hex;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function ports(hold: boolean, record: SetAsidePorts['record'] = async () => true) {
  const calls: string[] = [];
  const setHold = vi.fn((..._args: Parameters<SetAsidePorts['setHold']>) => { calls.push('hold'); return hold; });
  const recordSpy = vi.fn((event: NewRecordEvent) => { calls.push('record'); return record(event); });
  return { calls, setHold, record: recordSpy, ports: { setHold, record: recordSpy } as SetAsidePorts };
}

describe('setResultAside', () => {
  it('saves the hold first, then records one set-aside row for the result', async () => {
    const fake = ports(true);
    expect(setResultAside(fake.ports, { project, jobId: 'run', ordinal: 3, documentRefId: 'photo-3', outputDigest: digest })).toBe(true);
    await flush();
    expect(fake.setHold).toHaveBeenCalledWith(project, 'run', 3, 'photo-3', true);
    expect(fake.calls).toEqual(['hold', 'record']);
    expect(fake.record).toHaveBeenCalledTimes(1);
    expect(fake.record.mock.calls[0]![0]).toEqual({
      type: 'result-set-aside', projectId: 'project', projectCreatedAt: 7, actor: 'person', refId: 'photo-3', jobId: 'run',
      resultId: lookResultId('run', 3), outputDigest: digest,
    });
  });

  it('records nothing when the hold could not be saved', async () => {
    const fake = ports(false);
    expect(setResultAside(fake.ports, { project, jobId: 'run', ordinal: 3, documentRefId: 'photo-3', outputDigest: digest })).toBe(false);
    await flush();
    expect(fake.record).not.toHaveBeenCalled();
  });

  const failing: readonly (readonly [string, SetAsidePorts['record']])[] = [
    ['resolves false', async () => false],
    ['rejects', async () => { throw new Error('record closed'); }],
  ];
  it.each(failing)('keeps the result aside when the record write %s', async (_name, record) => {
    const fake = ports(true, record);
    expect(setResultAside(fake.ports, { project, jobId: 'run', ordinal: 1, documentRefId: 'photo-1', outputDigest: null })).toBe(true);
    await flush();
    expect(fake.record).toHaveBeenCalledTimes(1);
    // Nothing clears the hold after a failed write.
    expect(fake.setHold).toHaveBeenCalledTimes(1);
  });
});

it('tells a reader once when one press sets many aside', async () => {
  const read = vi.fn();
  const stop = subscribeSetAsideRecorded(read);
  const fake = ports(true);
  for (const ordinal of [0, 1, 2]) setResultAside(fake.ports, { project, jobId: 'run', ordinal, documentRefId: `photo-${ordinal.toString()}`, outputDigest: null });
  await flush();
  expect(fake.record).toHaveBeenCalledTimes(3);
  expect(read).toHaveBeenCalledTimes(1);
  stop();
});

describe('putResultBack', () => {
  it('clears the hold and records one put-back row', async () => {
    const fake = ports(true);
    expect(putResultBack(fake.ports, { project, jobId: 'run', ordinal: 2, documentRefId: 'photo-2' })).toBe(true);
    await flush();
    expect(fake.setHold).toHaveBeenCalledWith(project, 'run', 2, 'photo-2', false);
    expect(fake.record.mock.calls[0]![0]).toEqual({
      type: 'result-put-back', projectId: 'project', projectCreatedAt: 7, actor: 'person', refId: 'photo-2', jobId: 'run',
      resultId: lookResultId('run', 2),
    });
  });
});

describe('setAsideIds', () => {
  const targetIds = ['photo-0', 'photo-1', 'photo-2', 'photo-3'];

  it('counts a hold on a ready result, in run order', () => {
    expect(setAsideIds({ holds: new Map([[3, 'photo-3'], [1, 'photo-1']]), targetIds, hasOpenCheck: () => false })).toEqual(['photo-1', 'photo-3']);
  });

  it('leaves out a hold on a photo with an open check', () => {
    expect(setAsideIds({ holds: new Map([[1, 'photo-1'], [2, 'photo-2']]), targetIds, hasOpenCheck: id => id === 'photo-2' })).toEqual(['photo-1']);
  });

  it('ignores a hold saved for a photo no longer at that ordinal', () => {
    expect(setAsideIds({ holds: new Map([[0, 'photo-9'], [4, 'photo-4']]), targetIds, hasOpenCheck: () => false })).toEqual([]);
  });
});
