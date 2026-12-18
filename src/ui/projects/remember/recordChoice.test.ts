import { describe, expect, it, vi } from 'vitest';
import { recordPersonChoices, type PersonChoiceRow } from './recordChoice';

const project = { id: 'proj', createdAt: 7 };
const rows: PersonChoiceRow[] = [
  { ordinal: 2, refId: 'ref-2', reason: 'source-enlargement-required', outcome: 'keep-size' },
  { ordinal: 5, refId: 'ref-5', reason: 'source-enlargement-required', outcome: 'keep-size' },
];
const loadWith = (appendEvent: (event: unknown) => Promise<unknown>) =>
  async () => ({ projectRecord: () => ({ appendEvent }) }) as never;

describe('recordPersonChoices', () => {
  it('writes one choice-made event per row, as the person\'s', async () => {
    const appendEvent = vi.fn(async (event: unknown) => ({ ok: true, value: event }));
    expect(await recordPersonChoices(project, 'job-1', rows, loadWith(appendEvent))).toBe(2);
    expect(appendEvent.mock.calls.map(([event]) => event)).toEqual(rows.map(row => ({
      projectId: 'proj', projectCreatedAt: 7, actor: 'person', refId: row.refId, jobId: 'job-1',
      type: 'choice-made', ordinal: row.ordinal, reason: row.reason, outcome: row.outcome,
    })));
  });

  it('counts out a refused or failing write without throwing', async () => {
    const refusing = vi.fn(async () => ({ ok: false, refusal: 'record-full' }));
    expect(await recordPersonChoices(project, 'job-1', rows, loadWith(refusing))).toBe(0);
    const throwing = vi.fn(async () => { throw new Error('closed'); });
    expect(await recordPersonChoices(project, 'job-1', rows, loadWith(throwing))).toBe(0);
  });

  it('returns 0 when the record cannot be loaded', async () => {
    expect(await recordPersonChoices(project, 'job-1', rows, () => Promise.reject(new Error('chunk failed')))).toBe(0);
  });
});
