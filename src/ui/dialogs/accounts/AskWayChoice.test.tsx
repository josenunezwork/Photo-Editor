// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopAskWayState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformAskWaySection } from '@/lib/platform/host/platformHost';
import type { SourceState } from './accountsCopy';
import { AskWayChoice } from './AskWayChoice';
import { ASK_WAY_CHOICE_COPY as COPY } from './askWayChoiceCopy';

/** A synthetic, never-real key. */
const FAKE_KEY = 'synthetic-never-real-claude-key-abcd';

function fakeShell(start: Partial<DesktopAskWayState> = {}) {
  let state: DesktopAskWayState = { chosen: null, hasKey: false, hint: null, ...start };
  const ok = () => ({ ok: true as const, value: state });
  const shell = {
    state: vi.fn(async () => ok()),
    choose: vi.fn(async ({ way }: { way: 'plan' | 'key' }) => { state = { ...state, chosen: way }; return ok(); }),
    saveKey: vi.fn(async ({ value }: { value: string }) => { state = { ...state, hasKey: true, hint: value.slice(-4) }; return ok(); }),
    forgetKey: vi.fn(async () => { state = { ...state, hasKey: false, hint: null }; return ok(); }),
    testKey: vi.fn(async () => ({ ok: true as const, value: { result: 'ok' as const } })),
  };
  return { ...shell, now: () => state, section: shell as unknown as PlatformAskWaySection };
}
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
const byPerson = () => true;
/** `isPerson` null: the section's own look at the event, which a test's click does not pass. */
const shown = (shell: ReturnType<typeof fakeShell>, plan: SourceState, isPerson: (() => boolean) | null = byPerson) =>
  <AskWayChoice askWay={shell.section} plan={plan} planStep={null} {...(isPerson === null ? {} : { isPerson })} />;
async function mount(shell: ReturnType<typeof fakeShell>, plan: SourceState, isPerson: (() => boolean) | null = byPerson) {
  const view = render(shown(shell, plan, isPerson));
  await flush();
  return view;
}
const field = () => screen.getByLabelText<HTMLInputElement>(COPY.keyField);
async function addKey() {
  fireEvent.change(field(), { target: { value: FAKE_KEY } });
  const input = field();
  fireEvent.submit(input.form!);
  const atOnce = input.value;
  await flush();
  return atOnce;
}
const radio = (way: 'plan' | 'key') => screen.getByRole('radio', { name: COPY.names[way] });

const openMenu = async () => { fireEvent.keyDown(screen.getByRole('button', { name: COPY.more }), { key: 'Enter' }); await flush(); };
const askToForget = async () => { await openMenu(); fireEvent.click(screen.getByRole('menuitem', { name: 'Forget' })); await flush(); };

afterEach(cleanup);

describe('how Ask runs', () => {
  it.each(['not-signed-in', 'not-installed', 'refused'] as const)('a key added with the plan %s and nothing chosen becomes the choice, and the page keeps nothing of it', async plan => {
    const shell = fakeShell();
    await mount(shell, plan);
    expect(await addKey()).toBe('');
    expect(shell.saveKey).toHaveBeenCalledExactlyOnceWith({ value: FAKE_KEY });
    expect(shell.choose.mock.calls).toEqual([[{ way: 'key' }]]);
    expect(document.body.innerHTML).not.toContain(FAKE_KEY);
  });

  it.each([['ready', null], ['unconfirmed', null], ['checking', null], ['not-signed-in', 'plan'], ['ready', 'plan']] as const)('a key added with the plan %s and %s chosen is only kept', async (plan, chosen) => {
    const shell = fakeShell({ chosen });
    await mount(shell, plan);
    await addKey();
    expect(shell.saveKey).toHaveBeenCalledOnce();
    expect(shell.choose).not.toHaveBeenCalled();
  });

  it('a key added while the plan came back, or was chosen elsewhere meanwhile, is only kept', async () => {
    const back = fakeShell(), view = await mount(back, 'not-signed-in');
    back.saveKey.mockImplementationOnce(async () => { view.rerender(shown(back, 'ready')); return { ok: true, value: { chosen: null, hasKey: true, hint: 'abcd' } }; });
    await addKey();
    expect(back.choose).not.toHaveBeenCalled();
    cleanup();
    const elsewhere = fakeShell();
    await mount(elsewhere, 'not-signed-in');
    elsewhere.saveKey.mockImplementationOnce(async () => ({ ok: true, value: { chosen: 'plan', hasKey: true, hint: 'abcd' } }));
    await addKey();
    expect(elsewhere.choose).not.toHaveBeenCalled();
  });

  it('the plan going away never picks the key; the person does, once, and not by the arrow keys', async () => {
    const shell = fakeShell({ chosen: 'plan', hasKey: true, hint: 'abcd' }), view = await mount(shell, 'ready');
    view.rerender(shown(shell, 'not-signed-in'));
    fireEvent.focus(window);
    await flush();
    fireEvent.keyDown(radio('plan'), { key: 'ArrowRight' });
    await flush();
    expect(document.activeElement).toBe(radio('key'));
    expect(shell.choose).not.toHaveBeenCalled();
    fireEvent.click(radio('key')); fireEvent.click(radio('key'));
    await flush();
    expect(shell.choose.mock.calls).toEqual([[{ way: 'key' }]]);
  });

  it('forgetting the key asks first and leaves the choice where it was', async () => {
    const shell = fakeShell({ chosen: 'key', hasKey: true, hint: 'abcd' });
    await mount(shell, 'ready');
    await askToForget();
    expect(shell.forgetKey).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
    await flush();
    expect(shell.forgetKey).toHaveBeenCalledOnce();
    expect(shell.choose).not.toHaveBeenCalled();
    expect(shell.now().chosen).toBe('key');
    fireEvent.click(radio('key'));
    await flush();
    expect(shell.choose).not.toHaveBeenCalled();
  });

  it('a click that a script made saves, picks and forgets nothing', async () => {
    const shell = fakeShell({ hasKey: true, hint: 'abcd' });
    await mount(shell, 'not-signed-in', null);
    fireEvent.click(radio('key'));
    await askToForget();
    fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
    await flush();
    cleanup();
    const empty = fakeShell();
    await mount(empty, 'not-signed-in', null);
    expect(await addKey()).toBe('');
    for (const call of [shell.choose, shell.forgetKey, empty.saveKey, empty.choose]) expect(call).not.toHaveBeenCalled();
  });

  it('tests the key from its menu, by a click and by the keyboard, once each', async () => {
    const shell = fakeShell({ chosen: 'key', hasKey: true, hint: 'abcd' });
    await mount(shell, 'ready');
    for (const press of [(item: HTMLElement) => fireEvent.click(item), (item: HTMLElement) => fireEvent.keyDown(item, { key: 'Enter' })]) {
      await openMenu();
      expect(within(screen.getByRole('menu')).getByText('Ends in abcd')).toBeTruthy();
      press(screen.getByRole('menuitem', { name: 'Test' }));
      await flush();
      // The menu gives the focus back in a timer of its own; opened before that, it closes again.
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    }
    expect(shell.testKey).toHaveBeenCalledTimes(2);
    expect(screen.getByText(COPY.tests.ok)).toBeTruthy();
  });
});
