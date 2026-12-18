// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AUTO_RESUME_CONTINUED_MESSAGE, autoResumeRefusalFromMessage, autoResumeRefusalMessage } from '@/lib/automation/project/jobs/coordinator';
import type { AutomationJobEventRecord } from '@/lib/automation/project/jobs/types';
import { latestAutoResumeRefusal, PROJECT_METHOD_AUTO_RESUME_REFUSAL_COPY as COPY, useProjectMethodAutoResumeNote } from './projectMethodAutoResumeNote';

afterEach(cleanup);

const reader = { continuedMessage: AUTO_RESUME_CONTINUED_MESSAGE, refusalFromMessage: autoResumeRefusalFromMessage };
const readNotes = async () => reader;
const info = (sequence: number, message: string): AutomationJobEventRecord =>
  ({ jobId: 'job', sequence, createdAt: sequence, payload: { type: 'info', message } });

it('reads the newest refusal, and nothing once a later note says the run continued', () => {
  expect(latestAutoResumeRefusal([], reader)).toBeNull();
  expect(latestAutoResumeRefusal([info(1, autoResumeRefusalMessage('sources-need-access'))], reader)).toBe('sources-need-access');
  expect(latestAutoResumeRefusal([
    info(1, autoResumeRefusalMessage('no-progress')), info(2, 'Something else'),
    { jobId: 'job', sequence: 3, createdAt: 3, payload: { type: 'warning', message: autoResumeRefusalMessage('attempt-limit') } },
  ], reader)).toBe('no-progress');
  expect(latestAutoResumeRefusal([info(1, autoResumeRefusalMessage('no-progress')), info(2, AUTO_RESUME_CONTINUED_MESSAGE)], reader)).toBeNull();
});

const REFUSALS = ['uncertain-ledger', 'attempt-limit', 'no-progress', 'sources-need-access', 'control-pending', 'stopped-by-quit'] as const;
// Words the person never reads on these screens; "check" only inside "Spot check".
const NEVER_ON_SCREEN = /\b(kind|rule|taught|learned|proof|proven|held|brief|delivery|step|tool|computed|generated|free|confidence|shelf|stale|per ?cent)\b|%|(?<!Spot )\bcheck\b/i;

it('words every refusal the coordinator can record', () => {
  for (const refusal of REFUSALS) {
    expect(autoResumeRefusalFromMessage(autoResumeRefusalMessage(refusal))).toBe(refusal);
    expect(COPY[refusal]).toMatch(/^It didn’t continue on its own because /);
    expect(COPY[refusal]).not.toMatch(NEVER_ON_SCREEN);
  }
  expect(Object.keys(COPY).sort()).toEqual([...REFUSALS].sort());
});

it('says a run cut by Quit waits because the app was quit', () => {
  expect(COPY['stopped-by-quit']).toBe('It didn’t continue on its own because the app was quit while it was working.');
});

it('reads events only while the run shows as Stopped', async () => {
  const listEvents = vi.fn(async () => ({ events: [info(1, autoResumeRefusalMessage('sources-need-access'))] }));
  const { result, rerender } = renderHook(({ stopped }) => useProjectMethodAutoResumeNote({ listEvents }, 'job', stopped, 1, readNotes),
    { initialProps: { stopped: false } });
  expect(result.current).toBeNull();
  expect(listEvents).not.toHaveBeenCalled();
  rerender({ stopped: true });
  await waitFor(() => expect(result.current).toBe(COPY['sources-need-access']));
  expect(listEvents).toHaveBeenCalledWith('job');
  rerender({ stopped: false });
  await waitFor(() => expect(result.current).toBeNull());
});
