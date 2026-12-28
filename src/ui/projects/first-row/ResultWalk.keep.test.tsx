// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { WalkStop } from './walkOrder';

vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodInspectorViewport', () => ({
  ProjectMethodInspectorViewport: ({ candidate }: { candidate: { ordinal: number } }) => <div data-testid="viewport">{candidate.ordinal}</div>,
  ProjectMethodInspectorViewControls: () => null,
  ProjectMethodInspectorReferencePair: () => null,
}));
/** Photos whose picture has not come: pressing faster than it loads. */
const late = new Set<number>();
vi.mock('./walkRasters', () => ({
  loadWalkViews: async () => ({
    subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, release: () => undefined, dispose: () => undefined, want: () => undefined,
    now: () => ({}), glance: async () => null,
    inspect: (ordinal: number) => late.has(ordinal) ? new Promise(() => undefined)
      : Promise.resolve({ jobId: 'job-1', ordinal, result: { kind: 'full', record: { candidate: { ordinal, width: 4, height: 4 } } } }),
  }),
}));
vi.mock('./lookRecorder', async importOriginal => ({
  ...await importOriginal<typeof import('./lookRecorder')>(),
  projectLookRecorderPorts: () => ({ append: async () => true, counterOf: async () => null, outputDigestOf: () => null }),
}));
const keep = vi.fn<(ordinals: readonly number[]) => Promise<readonly number[]>>(), undo = vi.fn(async () => true);
vi.mock('./walkKeepPorts', () => ({
  createWalkKeepPorts: ({ onNotKept, onStillKept }: { onNotKept: (ordinal: number, reason: string) => void; onStillKept: (ordinal: number) => void }) =>
    ({ keep, undo, onNotKept: (ordinals: readonly number[]) => { for (const ordinal of ordinals) onNotKept(ordinal, 'Try again.'); }, onStillKept }),
}));

const { ResultWalk } = await import('./ResultWalk');

const COUNT = 30;
const stops: WalkStop[] = Array.from({ length: COUNT }, (_, at) => ({ ordinal: at, documentRefId: `ref-${at}`, position: `${at + 1} of ${COUNT}`, sampled: true, shownReasons: [] }));

let now = 0;
function open() {
  const onNotThisOne = vi.fn((_id: string) => true), onPutBack = vi.fn();
  render(<ResultWalk project={{ id: 'project-1', createdAt: 7 } as LibraryProject} job={{ id: 'job-1', plan: {} } as AutomationJobRecord}
    actions={{ showToast: vi.fn() } as unknown as CanvasActions} stops={stops} startAt="ref-0" policyDigest={null} evidence={[]} titleOf={id => id}
    onNotThisOne={onNotThisOne} onPutBack={onPutBack} onLooked={() => undefined} onClose={() => undefined} returnFocus={null} />);
  return { onNotThisOne, onPutBack };
}
const position = () => document.querySelector('[data-inspector-position]')?.textContent;
const press = (key: string, more = {}) => { fireEvent.keyDown(screen.getByRole('dialog'), { key, ...more }); };
const flush = () => act(async () => { await new Promise(resolve => { setTimeout(resolve, 0); }); });
const seenFor = async (ms: number) => { await flush(); now += ms; };
const kept = () => keep.mock.calls.flatMap(([ordinals]) => ordinals);

beforeEach(() => { now = 1000; late.clear(); keep.mockReset().mockResolvedValue([]); undo.mockClear(); vi.spyOn(document, 'hasFocus').mockReturnValue(true); vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ResultWalk decisions', () => {
  it('moves on at once and keeps in the background', async () => {
    keep.mockReturnValue(new Promise(() => undefined));
    open();
    await screen.findByTestId('viewport');
    await seenFor(500);
    press('Enter');
    expect(position()).toBe('2 of 30');
    await waitFor(() => { expect(kept()).toEqual([0]); });
    press('ArrowRight');
    expect(position()).toBe('3 of 30');
  });

  it('twenty presses in five seconds decide only photos that stood on the screen', async () => {
    for (const ordinal of [3, 4, 8]) late.add(ordinal);
    const { onNotThisOne } = open();
    await screen.findByTestId('viewport');
    const onScreen = new Map<string, number>(), decided: string[] = [];
    for (let at = 0; at < 20; at++) {
      await flush();
      const shown = screen.queryByTestId('viewport')?.textContent ?? null, before = position();
      if (shown !== null && !onScreen.has(shown)) onScreen.set(shown, now);
      now += 250;
      const pages = at % 4 === 2;
      press(pages ? 'ArrowRight' : at % 5 === 3 ? 'h' : 'Enter');
      if (!pages && position() !== before) decided.push(`${shown}:${now - onScreen.get(shown!)!}`);
    }
    await flush();
    const aside = onNotThisOne.mock.calls.map(([id]) => Number(id.slice(4)));
    expect(decided.length).toBeGreaterThan(3);
    expect([...kept(), ...aside].sort((a, b) => a - b)).toEqual(decided.map(item => Number(item.split(':')[0])));
    for (const item of decided) expect(Number(item.split(':')[1])).toBeGreaterThanOrEqual(400);
    for (const ordinal of late) expect([...kept(), ...aside]).not.toContain(ordinal);
  });

  it('Undo takes back the last decision and shows that photo again', async () => {
    const { onPutBack } = open();
    await screen.findByTestId('viewport');
    await seenFor(500);
    press('Enter');
    await seenFor(500);
    press('h');
    expect(position()).toBe('3 of 30');
    press('z', { metaKey: true });
    expect(onPutBack).toHaveBeenCalledWith('ref-1');
    expect(position()).toBe('2 of 30');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(position()).toBe('1 of 30');
    await waitFor(() => { expect(undo).toHaveBeenCalledWith(0); });
  });

  it('a photo that was not kept comes back with its reason', async () => {
    keep.mockResolvedValue([0]);
    open();
    await screen.findByTestId('viewport');
    await seenFor(500);
    press('Enter');
    expect(await screen.findByText('ref-0 was not kept, and is back here. Try again.')).toBeTruthy();
    press('ArrowLeft');
    expect(position()).toBe('1 of 30');
  });
});
