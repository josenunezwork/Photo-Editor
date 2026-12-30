// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { ChainPorts, ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { HandOffPlace, EngineHandOff } from '@/ui/automation/agentRun/creative/partner/host/engineHandOff';

import { ChainCard } from './ChainCard';
import { createChainJob, type ChainJob, type ChainTools } from './chainJob';
import { findJob, type ChainRecord } from './chainMemory';
import { useAskChain } from './useAskChain';

const { loaded, preview } = vi.hoisted(() => ({ loaded: [] as string[], preview: vi.fn((_: { kind: string }) => ({ code: 'shown', leaseToken: 'one' })) }));
vi.mock('./chainDesk', (original) => { loaded.push('desk'); return original(); });
vi.mock('./chainAppPorts', () => { loaded.push('ports'); return { chainAble: () => Promise.resolve({ ask: true, paint: false, say: '' }) }; });
vi.mock('@/ui/canvas/CanvasActionsContext', () => { const actions = { previewTransientDocument: preview }; return { useCanvasActions: () => actions }; });

const W = 160, H = 120, WORDS = 'Take the spoon away';
const inThing = (p: number): boolean => p % W >= 60 && p % W < 90 && p >= 40 * W && p < 70 * W;
const photo = (): Pixels => { const out = blank(W, H); for (let p = 0; p < W * H; p += 1) out.data.set(inThing(p) ? [30, 30, 40, 255] : [190 + Math.floor(p % W / 8), 180, 150, 255], p * 4); return out; };
const CUT = { from: 's0', doneWhen: [{ kind: 'gone', words: 'The spoon is gone' }, { kind: 'unchanged', words: 'The rest is as before' }], do: 'cutout', of: 'photo', box: [40, 20, 110, 90], thing: 'the spoon', as: 'spoon' };
const FILL = { do: 'fill', of: 'photo', masks: ['spoon'], as: 'without' }, FINISH = { do: 'finish', picture: 'without', say: 'The spoon is gone.' };
const LOOKS = { changes: { places: [{ see: 'gone', wanted: true }] }, mask: { whole: true, only: true, solid: true, shadow: 'none', see: '' }, result: { lines: [{ is: 'yes', see: '' }, { is: 'yes', see: '' }], other: '' }, hunt: { pairs: ['wood'], faults: [] } };

const before = useEditorStore.getState();
let opened: Document, asked: ModelAsk[], reads: number;
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  localStorage.clear();
  asked = []; reads = 0; loaded.length = 0; preview.mockClear();
  const layer = createRasterLayer({ name: 'table', width: W, height: H, sourceSize: { w: W, h: H }, offset: { x: 0, y: 0 } });
  opened = { ...createDocument({ name: 'table.jpg', width: W, height: H }), layers: [layer], activeLayerId: layer.id };
  const resourceBridge = { installLayerPixelsChecked: () => true, installLayerPixelsCheckedAsync: () => Promise.resolve(true), disposeLayer: () => undefined } as unknown as LayerResourceBridge;
  useEditorStore.setState({ document: opened, resourceBridge });
});
afterEach(() => { cleanup(); useEditorStore.setState(before, true); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The app's part, made up. A model that has no more to say never answers, like one that is still thinking. */
function lent(steers: readonly unknown[], { ports = {}, result = LOOKS.result }: { readonly ports?: Partial<ChainPorts>; readonly result?: unknown } = {}): () => Promise<ChainTools> {
  const left = [...steers], made: ChainPorts = {
    ask: (one, signal) => {
      asked.push(one);
      const said = one.for === 'steer' ? left.shift() : one.for === 'result' ? result : LOOKS[one.for];
      return said ? Promise.resolve({ text: JSON.stringify(said), usd: 0.01, ms: 1 }) : new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(signal.reason as Error); }); });
    },
    cutout: ({ data }) => Promise.resolve(Uint8Array.from({ length: data.length / 4 }, (_, p) => (data[p * 4]! < 100 ? 255 : 0))),
    fill: (whole, hole) => { const data = whole.data.slice(); hole.forEach((is, p) => { if (is) data.set([200, 180, 150, 255], p * 4); }); return Promise.resolve({ ...whole, data }); },
    ...ports,
  };
  return () => Promise.resolve({ readOpenPhoto: () => { reads += 1; return Promise.resolve({ document: opened, pixels: photo() }); }, readDocument: () => Promise.resolve(null), appPorts: () => made });
}
function show(tools: () => Promise<ChainTools>, stored?: ChainRecord): { readonly job: ChainJob; readonly gone: ReturnType<typeof vi.fn> } {
  const gone = vi.fn(), job = createChainJob({ document: opened, words: WORDS, canPaint: false, stored }, tools, gone);
  render(<ChainCard job={job} />);
  return { job, gone };
}
const press = (name: string): void => { fireEvent.click(screen.getByRole('button', { name })); };
const state = (job: ChainJob) => job.useView.getState();

it('is off by default, and then takes no wish and loads nothing', async () => {
  const wish = { goal: WORDS } as EngineHandOff, place = { documentId: opened.id, areaMarked: false, boxWords: '' } as unknown as HandOffPlace, given = { documentId: opened.id, messages: [], photoUrl: null, record: vi.fn() };
  const off = renderHook(() => useAskChain(given));
  await act(() => Promise.resolve());
  expect([off.result.current.takes(wish, place), off.result.current.turn, loaded]).toEqual([false, null, []]);
  off.unmount();
  localStorage.setItem('gimpshop:ask-in-steps', 'on');
  const on = renderHook(() => useAskChain(given));
  await waitFor(() => { expect(on.result.current.takes(wish, place)).toBe(true); });
  expect(on.result.current.takes(wish, { ...place, areaMarked: true })).toBe(false);
});

it('reads and sends nothing before Send, and says the price and who gets the photo', async () => {
  const { gone, job } = show(lent([CUT, FILL, FINISH]));
  await act(() => findJob({ name: opened.name, width: W, height: H }));
  expect([asked.length, reads, state(job).show]).toEqual([0, 0, 'card']);
  expect(document.querySelector('[data-ask-chain-price]')!.textContent).toMatch(/20 cents.*50.*Anthropic/u);
  press('Don’t send');
  expect([gone.mock.calls.length, asked.length, await findJob({ name: opened.name, width: W, height: H })]).toEqual([1, 0, null]);
});

it('shows the result over the photo, keeps it as named layers in one step, and Undo takes it back', async () => {
  const { job } = show(lent([CUT, FILL, FINISH])), steps = useEditorStore.getState().history.undoStack.length;
  press('Send');
  await screen.findByRole('button', { name: 'Keep' });
  expect([state(job).end!.did, useEditorStore.getState().document === opened, preview.mock.calls.at(-1)![0].kind]).toEqual(['done', true, 'show']);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  press('Keep');
  const { document: now, history } = useEditorStore.getState();
  expect([now!.layers.map(({ name }) => name), history.undoStack.length - steps]).toEqual([['table', 'Without the spoon'], 1]);
  press('Undo');
  expect(useEditorStore.getState().document!.layers).toHaveLength(1);
  expect(await findJob({ name: opened.name, width: W, height: H })).toBeNull();
});

it('says what is still wrong when it did not come out right, and offers it all the same', async () => {
  show(lent([CUT, FILL, FINISH, { do: 'stop', say: 'I cannot do it better.' }], { result: { lines: [{ is: 'no', see: 'a dark rest', on: 2, box: [60, 45, 70, 55] }, { is: 'yes', see: '' }], other: '' } }));
  press('Send');
  await screen.findByRole('button', { name: 'Keep' });
  expect(document.querySelector('[data-ask-chain-wrong]')!.textContent).toBe('A dark rest');
  expect(screen.queryByText('The spoon is gone.')).toBeNull();
});

it('stops in the middle at once: the photo is untouched, and the last picture is an offer', async () => {
  const { job } = show(lent([CUT, FILL]));
  press('Send');
  await waitFor(() => { expect(state(job).steps).toHaveLength(2); });
  press('Stop');
  await screen.findByRole('button', { name: 'Keep' });
  expect([state(job).end!.did, useEditorStore.getState().document === opened]).toEqual(['stopped', true]);
  press('Drop');
  expect(useEditorStore.getState().document).toBe(opened);
});

it('offers no Keep once the photo was changed meanwhile, and says so', async () => {
  show(lent([CUT, FILL, FINISH]));
  press('Send');
  await screen.findByRole('button', { name: 'Keep' });
  act(() => { useEditorStore.setState({ document: { ...opened, layers: [{ ...opened.layers[0]!, opacity: 0.5 }], revision: opened.revision + 1 } }); });
  expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
  expect(screen.getByRole('alert').textContent).toMatch(/changed meanwhile/u);
});

it('offers to go on after a reload, and asks nothing again that was answered', async () => {
  const first = show(lent([CUT, FILL]));
  press('Send');
  await waitFor(() => { expect(asked.filter((one) => one.for === 'steer')).toHaveLength(3); });
  first.job.leave();
  cleanup();
  const stored = await findJob({ name: opened.name, width: W, height: H }), answered = asked.length - 1;
  expect(stored).toMatchObject({ words: WORDS, isSent: true });
  asked = [];
  const { job } = show(lent([FINISH]), stored!);
  expect(asked).toHaveLength(0);
  press('Go On');
  await screen.findByRole('button', { name: 'Keep' });
  expect([state(job).end!.did, answered, asked.filter((one) => one.for === 'steer').length, asked.some((one) => one.for === 'mask')]).toEqual(['done', 3, 1, false]);
});

it('puts the answer to a question into the sentence and goes on', async () => {
  show(lent([{ doneWhen: CUT.doneWhen, do: 'ask', say: 'Which spoon?' }, CUT, FILL, FINISH]));
  press('Send');
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'the left one' } });
  press('Go On');
  await screen.findByRole('button', { name: 'Keep' });
  expect(asked.filter((one) => one.for === 'steer').at(-1)!.words).toContain('the left one');
});

it('says what happens in the words and events every work of Ask is shown by', async () => {
  const { liveEnd, liveOf } = await import('./chainLive'), { readAskLive } = await import('@/lib/automation/askLive/askLiveEvents');
  const step = { do: 'cutout', of: 'photo', box: { left: 10, top: 20, right: 40, bottom: 60 }, thing: 'the jar', as: 'jar' } as const, size = { width: 100, height: 80 };
  expect(liveOf({ kind: 'step', step, at: step.box, frame: size }, size)).toEqual([{ kind: 'saying', words: 'Cutting out the jar' }, { kind: 'touching', places: [{ box: { left: 10, top: 20, width: 30, height: 40 }, name: 'the jar' }] }]);
  // A place in a picture of another size is none on the photo.
  expect(liveOf({ kind: 'step', step, at: step.box, frame: { width: 200, height: 80 } }, size)).toHaveLength(1);
  const now = readAskLive([{ kind: 'started', who: 'Claude' }, ...liveOf({ kind: 'thinks' }, size), ...liveOf({ kind: 'looks', for: 'hunt' }, size), ...liveOf({ kind: 'not right', wrong: ['Line 1 is not true yet: a rest of the hand, at [1, 2, 3, 4]'] }, size)]);
  expect([now.line, now.steps.map(({ words }) => words)]).toEqual(['Not right yet: A rest of the hand', ['Claude reads your wish', 'Thinking about the next step', 'Hunting for faults in the close-ups']]);
  const end = { did: 'limit', say: '', picture: null, wrong: [], states: [], usd: 0, refusals: {} } as const;
  expect([liveEnd({ ...end, did: 'ask', say: 'Which one?' }), liveEnd(end).kind, liveEnd({ ...end, did: 'stopped' })]).toEqual([{ kind: 'asks', question: 'Which one?' }, 'done', { kind: 'done', how: 'stopped', words: 'Stopped.' }]);
});
