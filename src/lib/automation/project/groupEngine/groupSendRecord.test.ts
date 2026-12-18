import { describe, expect, it } from 'vitest';

import { groupEngineSendSink, lastGroupSend, type GroupSendRecordPort, type NewSentEvent, type NewSpentEvent } from './groupSendRecord';

const H = (c: string) => c.repeat(64);
const PROJECT = { projectId: 'project-1', projectCreatedAt: 1_700_000_000_000 } as const;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const sentInput = (over: Partial<Parameters<ReturnType<typeof groupEngineSendSink>['sent']>[0]> = {}) => ({
  projectId: 'project-1', refId: 'ref-1', jobId: 'job-1', approvalDigest: H('a'), sentTo: 'Image engine', whole: false, first: true, ...over,
});
const spentInput = (over: Partial<Parameters<ReturnType<typeof groupEngineSendSink>['spent']>[0]> = {}) => ({
  projectId: 'project-1', jobId: 'job-1', approvalDigest: H('a'), settledMicros: 840_000, limitMicros: 2_000_000, photos: 2, ended: 'done' as const, ...over,
});

function recordingPort(behave: (n: number) => 'ok' | 'refuse' | 'reject' | 'throw' = () => 'ok') {
  const written: (NewSentEvent | NewSpentEvent)[] = [];
  let calls = 0;
  const port: GroupSendRecordPort = {
    appendEvent(event) {
      const how = behave(calls++);
      if (how === 'throw') throw new Error('store closed');
      if (how === 'reject') return Promise.reject(new Error('quota'));
      if (how === 'ok') written.push(event);
      return Promise.resolve({ ok: how === 'ok' });
    },
  };
  return { port, written, calls: () => calls };
}

// Rows as the record returns them: the writer's fields plus `v`, `seq`, `at` and `installId`.
let seq = 0;
const stored = <E extends NewSentEvent | NewSpentEvent>(event: E, at = 100) => ({ v: 1, ...event, seq: ++seq, at, installId: 'c'.repeat(32) });
const sentRow = (over: Partial<NewSentEvent> = {}, at?: number) => stored<NewSentEvent>({
  ...PROJECT, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'sent', approvalDigest: H('a'), sentTo: 'Image engine', whole: false, first: false, ...over,
}, at);
const spentRow = (over: Partial<NewSpentEvent> = {}) => stored<NewSpentEvent>({
  ...PROJECT, actor: 'person', refId: null, jobId: 'job-1', type: 'spent', approvalDigest: H('a'), settledMicros: 840_000, limitMicros: 2_000_000, photos: 2, ended: 'done', ...over,
});

describe('groupEngineSendSink', () => {
  it('writes one person row per call, with the project key', async () => {
    const { port, written } = recordingPort();
    const sink = groupEngineSendSink(async () => port, PROJECT);
    sink.sent(sentInput());
    sink.sent(sentInput({ refId: 'ref-2', first: false, whole: true }));
    sink.spent(spentInput());
    await flush();
    expect(written).toEqual([
      { ...PROJECT, actor: 'person', refId: 'ref-1', jobId: 'job-1', type: 'sent', approvalDigest: H('a'), sentTo: 'Image engine', whole: false, first: true },
      { ...PROJECT, actor: 'person', refId: 'ref-2', jobId: 'job-1', type: 'sent', approvalDigest: H('a'), sentTo: 'Image engine', whole: true, first: false },
      { ...PROJECT, actor: 'person', refId: null, jobId: 'job-1', type: 'spent', approvalDigest: H('a'), settledMicros: 840_000, limitMicros: 2_000_000, photos: 2, ended: 'done' },
    ]);
  });

  it('never throws into the caller and keeps writing after a refused, rejected or thrown write', async () => {
    const order = ['refuse', 'reject', 'throw', 'ok'] as const;
    const { port, written, calls } = recordingPort(n => order[n] ?? 'ok');
    const sink = groupEngineSendSink(async () => port, PROJECT);
    for (const refId of ['ref-1', 'ref-2', 'ref-3', 'ref-4']) expect(() => sink.sent(sentInput({ refId }))).not.toThrow();
    await flush();
    expect(calls()).toBe(4);
    expect(written.map(e => e.refId)).toEqual(['ref-4']);
  });

  it('swallows a port that cannot be made', async () => {
    const sink = groupEngineSendSink(() => Promise.reject(new Error('chunk failed')), PROJECT);
    expect(() => { sink.sent(sentInput()); sink.spent(spentInput()); }).not.toThrow();
    await flush();
  });

  it('writes nothing for another project', async () => {
    const { port, calls } = recordingPort();
    const sink = groupEngineSendSink(async () => port, PROJECT);
    sink.sent(sentInput({ projectId: 'project-2' }));
    sink.spent(spentInput({ projectId: 'project-2' }));
    await flush();
    expect(calls()).toBe(0);
  });
});

describe('lastGroupSend', () => {
  it('is null with no sent row for the run', () => {
    expect(lastGroupSend([], [], 'job-1')).toBeNull();
    expect(lastGroupSend([sentRow({ jobId: 'job-2' })], [], 'job-1')).toBeNull();
  });

  it('takes the newest approval of the run, counts its photos and reads its spent row', () => {
    const sent = [
      sentRow({ approvalDigest: H('a'), refId: 'ref-1' }, 100),
      sentRow({ approvalDigest: H('b'), refId: 'ref-1' }, 200),
      sentRow({ approvalDigest: H('b'), refId: 'ref-2' }, 300),
      sentRow({ approvalDigest: H('b'), refId: 'ref-3' }, 250),
      sentRow({ approvalDigest: H('c'), refId: 'ref-9', jobId: 'job-2' }, 900),
    ];
    const spent = [spentRow({ approvalDigest: H('a'), settledMicros: 1 }), spentRow({ approvalDigest: H('b'), settledMicros: 420_000 })];
    expect(lastGroupSend(sent, spent, 'job-1')).toEqual({ count: 3, at: 300, spentMicros: 420_000 });
  });

  it('gives a null spend when the newest approval has no spent row, and 0 when a stopped run spent nothing', () => {
    const sent = [sentRow({ approvalDigest: H('a') }), sentRow({ approvalDigest: H('b'), refId: 'ref-2' }, 500)];
    expect(lastGroupSend(sent, [spentRow({ approvalDigest: H('a') })], 'job-1')).toEqual({ count: 1, at: 500, spentMicros: null });
    expect(lastGroupSend(sent, [spentRow({ approvalDigest: H('b'), settledMicros: 0, ended: 'stopped' })], 'job-1'))
      .toEqual({ count: 1, at: 500, spentMicros: 0 });
  });

  it('ignores rows that are not well formed and spent rows of another run', () => {
    const good = sentRow({ refId: 'ref-1' }, 100);
    const sent = [
      good, null, 'row', { ...sentRow({ refId: 'ref-2' }), actor: 'run' }, { ...sentRow({ refId: 'ref-3' }), approvalDigest: 'x' },
      { ...sentRow({ refId: 'ref-4' }), sentTo: '' }, (({ first: _f, ...rest }) => rest)(sentRow({ refId: 'ref-5' })),
      { ...sentRow({ refId: 'ref-6' }), type: 'spent' },
    ];
    const spent = [spentRow({ jobId: 'job-2' }), { ...spentRow(), photos: 0 }, { ...spentRow(), actor: 'run' }];
    expect(lastGroupSend(sent, spent, 'job-1')).toEqual({ count: 1, at: 100, spentMicros: null });
  });
});
