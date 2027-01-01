// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { isSetDoneHere, usableSetRequest } from '@/ui/automation/agentRun/creative/partner/host/askSetWordRouting';

import { SET_RUN_COPY as COPY } from './setRunCopy';

const app = vi.hoisted(() => ({ can: false, opened: [] as string[], hear: null as null | ((status: { state: string }) => void), state: 'stopped' }));
vi.mock('@/lib/platform/host/platformHost', async original => ({
  ...await original<object>(),
  getPlatformHost: () => ({ engine: { status: () => Promise.resolve({ ok: true, value: { state: app.state } }), onChanged: (hear: typeof app.hear) => { app.hear = hear; return () => { app.hear = null; }; } } }),
}));
vi.mock('./setRunAskParts', async () => { const { hardKind } = await import('@/lib/automation/askDesk/whoGoes'); return { takeAskParts: () => Promise.resolve(), askParts: () => ({ hardKind }) }; });
vi.mock('./setRunDesk', async () => {
  const { create } = await import('zustand'), useSetRunDesk = create(() => ({ job: null, canAsk: false, isComing: false }));
  return { useSetRunDesk, closeSetRun: () => undefined, lookWhatIsHere: () => { if (useSetRunDesk.getState().canAsk !== app.can) useSetRunDesk.setState({ canAsk: app.can }); return Promise.resolve(); },
    openSetRun: (_project: string, refs: readonly object[], words: string) => { app.opened.push(words); return { photos: refs }; } };
});
vi.mock('./SetRunCard', () => ({ SetRunCard: () => null }));
vi.mock('@/ui/canvas/ask-face-lazy/NewAskCard', () => ({ NewAskCard: () => null }));

const { hearsSetRun, useSetRunDesk, watchWhatIsHere } = await import('./setRunHears');
const photos = [{ id: 'a' }, { id: 'b' }], shop = { photos, project: { id: 'p', name: 'Shop', documents: photos as never } }, wish = 'Give all products the same white background and the same shadow';
let end = (): void => undefined, said: string[] = [];
const say = (words = wish, here = () => true) => hearsSetRun(words, shop, false, () => (line) => { said.push(line); }, here);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(app, { can: false, opened: [], state: 'stopped' });
  said = [];
  useSetRunDesk.setState({ job: null, canAsk: false, isComing: false });
  end = watchWhatIsHere({} as never);
  await pass(10);
});
afterEach(() => { end(); vi.useRealTimers(); });

it('lets a set wish wait for the engine that is starting, says so, and opens the same set as ever', async () => {
  app.hear!({ state: 'starting' });
  await pass(200);
  expect(say()).toBe(true);
  expect(said).toEqual([COPY.engineComes]);
  app.hear!({ state: 'running' });
  await pass(600);
  expect(app.opened).toEqual([]);
  app.can = true;
  await pass(600);
  expect(app.opened).toEqual([wish]);
  expect(said.at(-1)).toBe(COPY.title(2, 'Shop'));
});

it('leaves the wish to the set on this Mac where no engine comes, and other sentences always', async () => {
  expect(say()).toBe(false);
  app.hear!({ state: 'starting' });
  expect(say('Make them brighter')).toBe(false);
});

it('leaves to the set on this Mac what that does whole, also where Claude is there to be asked', async () => {
  app.can = true;
  app.hear!({ state: 'running' });
  await pass(600);
  const own = (words: string) => isSetDoneHere(usableSetRequest(readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 2 }), words)), hears = (words: string) => hearsSetRun(words, shop, false, () => () => undefined, () => true, own(words));
  // Both ask for one look; only of the first nothing is left over on this Mac.
  expect([hears('White background for every photo, same size'), app.opened]).toEqual([false, []]);
  expect([hears(wish), app.opened]).toEqual([true, [wish]]);
});

it('says it when the engine does not get ready, when it stops, and when the person is on another page by then', async () => {
  app.hear!({ state: 'starting' });
  say();
  await pass(40_000);
  expect(said.at(-1)).toBe(COPY.engineLate);
  app.hear!({ state: 'starting' });
  say();
  app.hear!({ state: 'stopped' });
  await pass(600);
  expect(said.at(-1)).toBe(COPY.engineLate);
  app.hear!({ state: 'running' });
  say(wish, () => false);
  app.can = true;
  await pass(600);
  expect(said.at(-1)).toBe(COPY.otherPage);
  expect(app.opened).toEqual([]);
});

it('opens the last wish alone', async () => {
  app.hear!({ state: 'starting' });
  say();
  say(`${wish}, on gray`);
  expect(said).toEqual([COPY.engineComes, COPY.newer, COPY.engineComes]);
  app.can = true;
  await pass(600);
  expect(app.opened).toEqual([`${wish}, on gray`]);
});
