// @vitest-environment jsdom
/** The doors under front 4, each with a stand-in for whoever is behind it: one word turns page, tools, talk, unit and programs together. */
import { afterEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ front: 4 as 3 | 4 }));
vi.mock('@/lib/automation/program/askFront', () => ({ get ASK_FRONT() { return app.front; } }));
vi.mock('@/lib/automation/askDesk/takeDesk', async (original) => ({ ...await original<object>(), takeDesk: vi.fn(() => Promise.resolve({})) }));
vi.mock('./photoPorts', () => ({ photoPorts: () => Promise.resolve({}) }));

import { deskTools, takeDesk } from '@/lib/automation/askDesk/takeDesk';
import type { ProgramTask } from '@/lib/automation/program/programTask';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import { onceHands } from '@/ui/automation/agentRun/setRun/onceHands';

import { hardText, takeHardRoad } from './hardRoad';

const box = vi.hoisted(() => ({ jobs: [] as unknown[] }));
vi.mock('@/lib/automation/programBox/programBoxRun', async (original) => ({ ...await original<object>(), runProgramInBox: (_port: unknown, job: unknown) => { box.jobs.push(job); return Promise.resolve({ results: [], answer: null, printed: '' }); } }));
afterEach(() => { vi.clearAllMocks(); app.front = 4; box.jobs.length = 0; });

/** Says of a page which front it is written for. */
const frontOf = (page: string): readonly boolean[] => [page.includes('**One unit.**'), page.includes('`savePicture'), /\bseen\(/u.test(page), page.includes('.recolor(')];
const FOUR = [true, false, false, true];

it('leads the desk by the page, the tools and the talk of one front, and shows that same page before it is sent', async () => {
  const asked: { page?: string }[] = [], ask = vi.fn((one: { page?: string }) => { asked.push(one); return Promise.resolve({ text: '', usd: 0, ms: 1 }); });
  for (const front of [3, 4] as const) {
    const about: ProgramTask = { words: 'Take the cable away', about: 'photo.jpg: a photo of 600 × 400', pictures: 1, front };
    await takeHardRoad({ about, ask, canPaint: false, page: '# The page', front } as unknown as Parameters<typeof takeHardRoad>[0]);
    const task = vi.mocked(takeDesk).mock.calls.at(-1)![0];
    expect(task.front).toBe(front);
    await task.talk({ model: 'large', page: task.page, tools: deskTools(task.front), turns: [{ by: 'desk', said: [], replies: [] }] } as never, new AbortController().signal);
    const shown = hardText('# The page', false, about), sent = asked.at(-1)!.page!;
    if (front === 4) for (const text of [task.page, shown, sent]) expect(frontOf(text)).toEqual(FOUR); else expect(frontOf(sent)[0]).toBe(false);
    expect(shown.startsWith(task.page.trim())).toBe(true);
  }
});

it('works out a set in one front: its lines, its desk, its unit and what its programs are run as', async () => {
  const hands = (): ReturnType<typeof onceHands> => onceHands({ words: 'All on white', page: '# The page', asks: 1, boxes: [{} as never], store: {} as never, ask: vi.fn(), ports: {} as never, files: {} as never, signal: new AbortController().signal });
  const four = await hands();
  expect([four.front, (four.work as { front?: number }).front, four.work.ports.counted]).toEqual([4, 4, 4]);
  for (const text of [four.lines!, four.work.page]) expect(frontOf(text)).toEqual(FOUR);
  await four.run('photo.light(0.2)', ['a.jpg'], {} as never, null, four.front);
  expect((box.jobs[0] as ProgramBoxJob).front).toBe(4);
  app.front = 3;
  const three = await hands();
  expect([three.front, 'front' in three.work, three.work.ports.counted, frontOf(three.lines!)[0], frontOf(three.work.page)[0]]).toEqual([undefined, false, undefined, false, false]);
});

it('hands a set the table of its photos in front 4 alone', async () => {
  const hands = (): ReturnType<typeof onceHands> => onceHands({ words: 'All on white', page: '# The page', asks: 1, boxes: [{} as never], store: {} as never, ask: vi.fn(), ports: {} as never, files: { print: () => Promise.reject(new Error('gone')), load: vi.fn() } as never, signal: new AbortController().signal });
  expect(await (await hands()).table!.whole('a.jpg')).toBeNull();
  app.front = 3;
  expect('table' in await hands()).toBe(false);
});
