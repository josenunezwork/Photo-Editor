import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_AWAY_TITLE_PREFIX } from '@/lib/shell/awayTitlePrefix';
import {
  createRunFinishNotifier, RUN_DONE_TITLE_PREFIX, RUN_FINISH_NOTICE_COPY as COPY, runDoneTitle, runFinishNoticeContent,
  type RunFinishNoticeHandle, type RunNoticePermission,
} from './runFinishNotice';

describe('runFinishNoticeContent', () => {
  it('reads a finished run as its counts', () => {
    expect(runFinishNoticeContent('job-1', { kind: 'finished', ready: 263, needsCheck: 37 }))
      .toEqual({ title: COPY.finishedTitle, body: '263 ready, 37 need a check.', tag: 'gimpshop-run-job-1' });
    expect(runFinishNoticeContent('job-1', { kind: 'finished', ready: 0, needsCheck: 1 }).body).toBe('1 needs a check.');
    expect(runFinishNoticeContent('job-1', { kind: 'finished', ready: 0, needsCheck: 0 }).body).toBe(COPY.noCounts);
  });

  it('says a stopped run stopped, with what it got done', () => {
    expect(runFinishNoticeContent('job-2', { kind: 'stopped', ready: 12, needsCheck: 0 }))
      .toEqual({ title: COPY.stoppedTitle, body: `12 ready. ${COPY.stoppedBody}`, tag: 'gimpshop-run-job-2' });
  });

  it('says why a paused run needs the person', () => {
    expect(runFinishNoticeContent('job-3', { kind: 'paused', reason: 'storage-full', ready: 4, needsCheck: 1 }))
      .toEqual({ title: COPY.pausedStorageTitle, body: COPY.pausedStorageBody, tag: 'gimpshop-run-job-3' });
    expect(runFinishNoticeContent('job-3', { kind: 'paused', reason: 'needs-you', ready: 4, needsCheck: 1 }))
      .toEqual({ title: COPY.pausedTitle, body: COPY.pausedBody, tag: 'gimpshop-run-job-3' });
  });
});

describe('runDoneTitle', () => {
  it('wraps like the progress prefix: Ask ready marker first, only the marker changes', () => {
    expect(runDoneTitle('Photos', true)).toBe(`${RUN_DONE_TITLE_PREFIX}Photos`);
    expect(runDoneTitle(`${RUN_DONE_TITLE_PREFIX}Photos`, true)).toBe(`${RUN_DONE_TITLE_PREFIX}Photos`);
    expect(runDoneTitle(`${GENERAL_IMAGE_AWAY_TITLE_PREFIX}Photos`, true)).toBe(`${GENERAL_IMAGE_AWAY_TITLE_PREFIX}${RUN_DONE_TITLE_PREFIX}Photos`);
    expect(runDoneTitle(`${GENERAL_IMAGE_AWAY_TITLE_PREFIX}${RUN_DONE_TITLE_PREFIX}Edited`, false)).toBe(`${GENERAL_IMAGE_AWAY_TITLE_PREFIX}Edited`);
  });

  it('removes the marker from behind a run progress prefix, keeping the prefix', () => {
    expect(runDoneTitle(`0% · ${RUN_DONE_TITLE_PREFIX}Photos`, false)).toBe('0% · Photos');
    expect(runDoneTitle(`${GENERAL_IMAGE_AWAY_TITLE_PREFIX}42% · ${RUN_DONE_TITLE_PREFIX}Photos`, false))
      .toBe(`${GENERAL_IMAGE_AWAY_TITLE_PREFIX}42% · Photos`);
  });
});

function fakeEnvironment(options: { hidden: boolean; permission: RunNoticePermission }) {
  const listeners = new Set<() => void>();
  const sent: Array<{ title: string; body: string; tag: string; handle: RunFinishNoticeHandle & { close: ReturnType<typeof vi.fn> } }> = [];
  const environment = {
    document: {
      hidden: options.hidden,
      title: 'Photos',
      addEventListener: (_type: 'visibilitychange', listener: () => void) => { listeners.add(listener); },
      removeEventListener: (_type: 'visibilitychange', listener: () => void) => { listeners.delete(listener); },
    },
    permission: vi.fn(() => options.permission),
    createNotice: vi.fn((title: string, init: { body: string; tag: string }) => {
      const handle = { onclick: null as RunFinishNoticeHandle['onclick'], close: vi.fn() };
      sent.push({ title, ...init, handle });
      return handle;
    }),
    focusWindow: vi.fn(),
  };
  const setHidden = (hidden: boolean) => {
    environment.document.hidden = hidden;
    for (const listener of [...listeners]) listener();
  };
  return { environment, sent, setHidden, listenerCount: () => listeners.size };
}

const FINISHED = { kind: 'finished', ready: 263, needsCheck: 37 } as const;

describe('createRunFinishNotifier', () => {
  it('sends no notice and leaves the title alone while the tab is visible', () => {
    const fake = fakeEnvironment({ hidden: false, permission: 'granted' });
    expect(createRunFinishNotifier(fake.environment).notify('job-1', FINISHED)).toBe(false);
    expect(fake.sent).toHaveLength(0);
    expect(fake.environment.document.title).toBe('Photos');
  });

  it('sends no notice without permission, but still marks the hidden title', () => {
    for (const permission of ['default', 'denied', 'unsupported'] as const) {
      const fake = fakeEnvironment({ hidden: true, permission });
      createRunFinishNotifier(fake.environment).notify('job-1', FINISHED);
      expect(fake.sent).toHaveLength(0);
      expect(fake.environment.document.title).toBe(`${RUN_DONE_TITLE_PREFIX}Photos`);
    }
  });

  it('sends one tagged notice while hidden; returning closes it and clears the title', () => {
    const fake = fakeEnvironment({ hidden: true, permission: 'granted' });
    createRunFinishNotifier(fake.environment).notify('job-1', FINISHED);
    expect(fake.sent).toEqual([expect.objectContaining({ title: COPY.finishedTitle, body: '263 ready, 37 need a check.', tag: 'gimpshop-run-job-1' })]);
    expect(fake.environment.document.title).toBe(`${RUN_DONE_TITLE_PREFIX}Photos`);
    fake.environment.document.title = `${RUN_DONE_TITLE_PREFIX}Edited`;
    fake.setHidden(false);
    expect(fake.sent[0]!.handle.close).toHaveBeenCalledTimes(1);
    expect(fake.environment.document.title).toBe('Edited');
    expect(fake.listenerCount()).toBe(0);
  });

  it('focuses the window when the notice is clicked', () => {
    const fake = fakeEnvironment({ hidden: true, permission: 'granted' });
    createRunFinishNotifier(fake.environment).notify('job-1', FINISHED);
    fake.sent[0]!.handle.onclick?.(new Event('click'));
    expect(fake.environment.focusWindow).toHaveBeenCalledTimes(1);
    expect(fake.sent[0]!.handle.close).toHaveBeenCalled();
    expect(fake.environment.document.title).toBe('Photos');
  });

  it('a second ending of the same run replaces the first notice under the same tag', () => {
    const fake = fakeEnvironment({ hidden: true, permission: 'granted' });
    const notifier = createRunFinishNotifier(fake.environment);
    notifier.notify('job-1', { kind: 'paused', reason: 'storage-full', ready: 1, needsCheck: 0 });
    notifier.notify('job-1', FINISHED);
    expect(fake.sent.map(notice => notice.tag)).toEqual(['gimpshop-run-job-1', 'gimpshop-run-job-1']);
    expect(fake.sent[0]!.handle.close).toHaveBeenCalled();
    expect(fake.environment.document.title).toBe(`${RUN_DONE_TITLE_PREFIX}Photos`);
    expect(fake.listenerCount()).toBe(1);
  });

  it('dispose sends nothing and restores the title', () => {
    const fake = fakeEnvironment({ hidden: true, permission: 'granted' });
    const notifier = createRunFinishNotifier(fake.environment);
    notifier.notify('job-1', FINISHED);
    notifier.dispose();
    expect(fake.sent).toHaveLength(1);
    expect(fake.environment.document.title).toBe('Photos');
    expect(fake.listenerCount()).toBe(0);
  });
});
