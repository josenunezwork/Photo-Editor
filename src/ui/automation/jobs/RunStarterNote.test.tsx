// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { RunStarterNote } from './RunStarterNote';

const readRunBinding = vi.hoisted(() => vi.fn());
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => ({ readRunBinding }) }));

const look = (status = 'succeeded') => ({ id: 'job-1', status, plan: { kind: 'project-method-v1' } }) as unknown as AutomationJobRecord;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
afterEach(() => { cleanup(); readRunBinding.mockReset(); });

it('reads nothing for work that is not a look', async () => {
  render(<RunStarterNote job={{ ...look(), plan: { kind: 'project-batch-v1' } } as unknown as AutomationJobRecord} />);
  await settle();
  expect(readRunBinding).not.toHaveBeenCalled();
});
