// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { create } from 'zustand';

const host = vi.hoisted(() => ({ paidBy: undefined as 'plan' | 'billed' | undefined, isKey: false }));
vi.mock('@/lib/platform/host/platformHost', async original => {
  const own = await original<{ getPlatformHost: () => object }>(), ok = (value: unknown) => Promise.resolve({ ok: true, value });
  return { ...own, getPlatformHost: () => ({
    ...own.getPlatformHost(), askWay: { state: () => ok({ chosen: host.isKey ? 'key' : 'plan', hasKey: host.isKey, hint: null }) },
    accounts: { list: () => ok({ clis: [{ id: 'claude', installed: true, signedIn: 'yes', ...(host.paidBy ? { paidBy: host.paidBy } : {}) }] }) },
  }) };
});
vi.mock('./setRunAskParts', () => ({ askParts: () => ({ looks: { primary: '', control: '', quiet: '' } }) }));
vi.mock('@/ui/canvas/ask-face-lazy/cutterHere', async original => ({ ...await original<object>(), isEngineOff: () => Promise.resolve(false), lacksModel: () => Promise.resolve({ model: false }) }));

import { moneyText } from '@/lib/automation/askFace/moneyText';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';

import { SetRunCard } from './SetRunCard';
import { mostCentsFor } from './setRunCopy';
import type { SetRunJob } from './setRunJob';
import { paysNow, useSetRunDesk } from './setRunDesk';

afterEach(cleanup);

/** The line with the price, as a person reads it. */
async function priceOn(work: SetRunJob['work'], isUnderWay = false): Promise<string> {
  const useView = create(() => ({ show: 'card', isUnderWay, replaces: null, step: '', done: 0, made: new Set(), usd: 0, trouble: null, isAtLimit: false, end: null }));
  const job = { work, projectId: 'p', words: 'One look', leftOut: 0, photos: Array.from({ length: 20 }, (_, n) => ({ name: `${n.toString()}.jpg` })), useView } as unknown as SetRunJob;
  useSetRunDesk.setState({ pays: await paysNow() });
  const { container, unmount } = render(<SetRunCard job={job} />);
  await act(() => Promise.resolve());
  const said = container.querySelector('[data-set-run-price]')!.textContent;
  unmount();
  return said;
}

it('calls it a plan only where the command says so; any other sign-in costs, or may cost, money, also for a set that goes on', async () => {
  for (const work of ['look', 'once'] as const) {
    Object.assign(host, { isKey: false, paidBy: 'plan' });
    expect(await priceOn(work)).toMatch(/^About .* of your Claude plan, never more than .*may cost money past your plan’s limit/u);
    expect(await priceOn(work, true)).toMatch(/may cost money past your plan’s limit/u);
    for (const [paidBy, told] of [['billed', /billed by use, not with a Claude plan\. So this costs money.*These photos take about/u], [undefined, /cannot tell whether.*this costs money.*These photos take about/u]] as const) for (const isUnderWay of [false, true]) {
      Object.assign(host, { paidBy });
      const said = await priceOn(work, isUnderWay);
      expect(said).toMatch(told);
      expect(said).not.toMatch(/of your Claude plan|never more than/u);
    }
    Object.assign(host, { isKey: true });
    expect(await priceOn(work)).toMatch(/on your API key, never more than/u);
  }
});

it('says that enlarged parts go along, what going on can still cost by key, and gives the words to the earlier Ask without losing what was made', async () => {
  Object.assign(host, { isKey: true, paidBy: undefined });
  const shown = async (work: SetRunJob['work'], show: 'card' | 'stopped' | 'ended') => {
    const useView = create(() => ({ show, isUnderWay: false, replaces: null, step: '', done: 0, made: new Set(), usd: 0.1, trouble: null, isAtLimit: false, end: null })), drop = vi.fn();
    const job = { work, projectId: 'p', words: 'One look for all', leftOut: 0, photos: Array.from({ length: 20 }, (_, n) => ({ name: `${n.toString()}.jpg` })), useView, drop } as unknown as SetRunJob;
    useSetRunDesk.setState({ job, pays: await paysNow() });
    useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
    useProgramBoxWindow.setState({ wantsEarlier: false });
    const { container, unmount } = render(<SetRunCard job={job} />);
    await act(() => Promise.resolve());
    const text = container.textContent, left = container.querySelector('[data-set-run-left]')?.textContent;
    act(() => { container.querySelector<HTMLButtonElement>('[data-set-run-earlier]')!.click(); });
    unmount();
    return { text, left, isDropped: drop.mock.calls.length > 0, words: useAskWorkspaceDraftStore.getState().pending?.text, wantsEarlier: useProgramBoxWindow.getState().wantsEarlier };
  };
  for (const work of ['look', 'once'] as const) {
    const most = mostCentsFor(20, work), given = { words: 'One look for all', wantsEarlier: true };
    expect(await shown(work, 'card')).toMatchObject({ ...given, text: expect.stringContaining('enlarged parts of them') as string, isDropped: true });
    expect(await shown(work, 'stopped')).toMatchObject({ ...given, left: `API key · up to ${moneyText((Math.floor(most + 1e-6) - 10) / 100)} more for this wish`, isDropped: false });
    expect(await shown(work, 'ended')).toMatchObject({ ...given, isDropped: false });
  }
});
