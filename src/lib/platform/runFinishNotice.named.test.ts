import { describe, expect, it } from 'vitest';

import { RUN_FINISH_NOTICE_COPY as COPY, RUN_FINISH_NOTICE_NAME_LIMIT, runFinishNoticeContent, runFinishNoticeName, type RunFinishEnding } from './runFinishNotice';

const counts = { ready: 3, needsCheck: 1 };
const endings: readonly [RunFinishEnding, string, string][] = [
  [{ kind: 'finished', ...counts }, 'Your run finished', '“Spring catalogue” finished'],
  [{ kind: 'stopped', ...counts }, 'Your run stopped', '“Spring catalogue” stopped'],
  [{ kind: 'paused', reason: 'storage-full', ...counts }, 'Your run paused: storage is full', '“Spring catalogue” paused: storage is full'],
  [{ kind: 'paused', reason: 'needs-you', ...counts }, 'Your run paused', '“Spring catalogue” paused'],
  [{ kind: 'export', outcome: 'completed', exported: 298, toCheck: 2 }, 'Export finished', '“Spring catalogue” export finished'],
  [{ kind: 'export', outcome: 'stopped', exported: 40, toCheck: 0 }, 'Export stopped', '“Spring catalogue” export stopped'],
  [{ kind: 'export', outcome: 'unconfirmed', exported: 0, toCheck: 0 }, 'Export needs a look', '“Spring catalogue” export needs a look'],
];

describe('runFinishNoticeContent with a project name', () => {
  it.each(endings)('titles %j plainly without a name and with the name when given', (ending, plain, named) => {
    const unnamed = runFinishNoticeContent('r1', ending);
    expect(unnamed.title).toBe(plain);
    expect(runFinishNoticeContent('r1', ending, null).title).toBe(plain);
    expect(runFinishNoticeContent('r1', ending, '   ').title).toBe(plain);
    const withName = runFinishNoticeContent('r1', ending, 'Spring catalogue');
    expect(withName.title).toBe(named);
    // The name changes the title only.
    expect(withName.body).toBe(unnamed.body);
    expect(withName.tag).toBe(unnamed.tag);
  });

  it('keeps today\'s run titles exactly', () => {
    expect(runFinishNoticeContent('r', { kind: 'finished', ...counts }).title).toBe(COPY.finishedTitle);
    expect(runFinishNoticeContent('r', { kind: 'stopped', ...counts }).title).toBe(COPY.stoppedTitle);
  });

  it('shortens a long name with an ellipsis', () => {
    const long = 'Autumn and winter catalogue for every shop folder we keep';
    const shown = runFinishNoticeName(long)!;
    expect(Array.from(shown)).toHaveLength(RUN_FINISH_NOTICE_NAME_LIMIT);
    expect(shown.endsWith('…')).toBe(true);
    expect(runFinishNoticeContent('r', { kind: 'finished', ...counts }, long).title).toBe(`“${shown}” finished`);
    expect(runFinishNoticeName('Spring  \n catalogue ')).toBe('Spring catalogue');
    expect(runFinishNoticeName('x'.repeat(RUN_FINISH_NOTICE_NAME_LIMIT))).toBe('x'.repeat(RUN_FINISH_NOTICE_NAME_LIMIT));
  });
});

describe('export ending copy', () => {
  it('counts photos exported and not exported', () => {
    expect(runFinishNoticeContent('e', { kind: 'export', outcome: 'completed', exported: 298, toCheck: 2 }).body).toBe('298 photos exported · 2 not exported');
    expect(runFinishNoticeContent('e', { kind: 'export', outcome: 'completed', exported: 1, toCheck: 0 }).body).toBe('1 photo exported');
    expect(runFinishNoticeContent('e', { kind: 'export', outcome: 'completed', exported: 0, toCheck: 0 }).body).toBe(COPY.exportNoCounts);
    expect(runFinishNoticeContent('e', { kind: 'export', outcome: 'stopped', exported: 40, toCheck: 0 }).body).toBe(`40 photos exported. ${COPY.exportStoppedBody}`);
    expect(runFinishNoticeContent('e', { kind: 'export', outcome: 'stopped', exported: 0, toCheck: 0 }).body).toBe(COPY.exportStoppedBody);
    expect(runFinishNoticeContent('e', { kind: 'export', outcome: 'unconfirmed', exported: 3, toCheck: 1 }).body).toBe(COPY.exportUnconfirmedBody);
  });
});
