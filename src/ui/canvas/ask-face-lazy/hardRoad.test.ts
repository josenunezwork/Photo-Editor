import { afterEach, expect, it, vi } from 'vitest';

import { takeDesk } from '@/lib/automation/askDesk/takeDesk';
import type { ProgramTask } from '@/lib/automation/program/programTask';

import { takeHardRoad } from './hardRoad';

vi.mock('@/lib/automation/askDesk/takeDesk', async (original) => ({ ...await original<object>(), takeDesk: vi.fn(() => Promise.resolve({})) }));
afterEach(() => { vi.clearAllMocks(); });

const asked = async (leftUsd?: number): Promise<object> => {
  const about: ProgramTask = { words: 'Take the cable away', about: 'photo.jpg: a photo of 600 × 400', pictures: 1 };
  await takeHardRoad({ about, ask: vi.fn(), canPaint: false, page: '', ...(leftUsd === undefined ? {} : { leftUsd }) } as unknown as Parameters<typeof takeHardRoad>[0]);
  return vi.mocked(takeDesk).mock.calls[0]![0];
};

it('lets the strongest model go on with the plan once the desk is stuck, from the page of what stands, and never sooner or as an adviser', async () => {
  const task = await asked();
  expect(task).toMatchObject({ model: 'large', stronger: 'lead', isBriefed: true });
  expect(Object.keys(task).filter((key) => ['isEarly', 'advisor'].includes(key))).toEqual([]);
});

it('asks nobody stronger with a key of the person’s own, and pays no more than is left', async () => {
  const task = await asked(0.12);
  expect(task).toMatchObject({ model: 'large', limits: { usd: 0.12 } });
  expect(Object.keys(task).filter((key) => ['stronger', 'isBriefed', 'isEarly', 'advisor'].includes(key))).toEqual([]);
});
