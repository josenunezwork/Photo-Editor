// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { findThingsAside } from '@/lib/automation/askDesk/foundAside';
import { createBlankDocument, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { beginAhead, forgetAhead, photoAhead, thingsIn } from './foundAhead';

vi.mock('@/lib/automation/askDesk/foundAside', () => ({ findThingsAside: vi.fn() }));
const mac = vi.hoisted(() => ({ finder: 'strong' as 'none' | 'spare' | 'strong' }));
vi.mock('./cutterHere', () => ({ lacksModel: () => Promise.resolve({ model: mac.finder === 'none' }) }));
vi.mock('@/ui/canvas/segmentation-lazy/strongCutterClient', () => ({ hasRoomAhead: () => Promise.resolve(true), isStrongHere: () => Promise.resolve(mac.finder === 'strong') }));
vi.mock('./photoPorts', () => ({ photoPorts: () => Promise.resolve({ cutout: undefined }), readOpenPhoto: ({ height, width }: Document) => Promise.resolve({ width, height, data: new Uint8ClampedArray(width * height * 4) }) }));

const search = vi.mocked(findThingsAside), room = (): Promise<boolean> => Promise.resolve(true), stop = new AbortController().signal;
let ends: (() => void)[] = [], signals: AbortSignal[] = [];
const things = [{ cover: new Uint8Array(4), box: { left: 0, top: 0, right: 2, bottom: 2 }, partOf: null, isThin: false, color: '#ffffff' }];
const settled = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });
function open(): Document { useEditorStore.getState().setDocument(createBlankDocument(8, 6)); return useEditorStore.getState().document!; }
const said = (type: string, isAsk: boolean): void => { document.querySelector(isAsk ? 'input' : 'button')!.dispatchEvent(new Event(type, { bubbles: true })); };

beforeEach(() => {
  ends = []; signals = []; mac.finder = 'strong'; search.mockReset();
  search.mockImplementation((_photo, _find, signal) => new Promise((resolve, reject) => { signals.push(signal); ends.push(() => { resolve(things); }); signal.addEventListener('abort', () => { reject(signal.reason as Error); }, { once: true }); }));
  document.body.innerHTML = '<div data-ask-composer><input></div><button></button>';
});
afterEach(() => { forgetAhead(); });

describe('what is looked for while the person still types', () => {
  it('is there when the wish is sent, and is not looked for twice', async () => {
    const doc = open(); void beginAhead(doc, room); await settled(); ends[0]!();
    const photo = await photoAhead(doc);
    expect(await thingsIn(photo!, stop)).toBe(things);
    await beginAhead(doc, room);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it.each(['none', 'spare'] as const)('is looked for anew, once, when a better finder came with the wish: before it there was %s', async (before) => {
    mac.finder = before;
    const doc = open(); void beginAhead(doc, room); await settled(); ends[0]!();
    const photo = await photoAhead(doc);
    mac.finder = 'strong';
    const whole = [{ ...things[0]!, color: '#cc7755' }]; search.mockResolvedValueOnce(whole);
    expect(await thingsIn(photo!, stop)).toBe(whole);
    expect(await thingsIn(photo!, stop)).toBe(whole);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('gives way at once to work elsewhere, not to a letter in Ask, and begins again with the next one', async () => {
    const doc = open(); void beginAhead(doc, room); await settled();
    said('keydown', true); expect(signals[0]!.aborted).toBe(false);
    said('pointerdown', false); expect(signals[0]!.aborted).toBe(true);
    expect(await photoAhead(doc)).toBeNull();
    said('input', true); await vi.waitFor(() => { expect(search).toHaveBeenCalledTimes(2); });
    expect(signals[1]!.aborted).toBe(false);
  });

  it('is forgotten when the photo is another one, but goes on for a wish that was sent', async () => {
    const doc = open(); void beginAhead(doc, room); await settled();
    open(); expect(signals[0]!.aborted).toBe(true);
    const next = useEditorStore.getState().document!; void beginAhead(next, room); await settled();
    const photo = (await photoAhead(next)) as Pixels, found = thingsIn(photo, stop); await settled();
    said('pointerdown', false); open();
    expect(signals[1]!.aborted).toBe(false);
    ends[1]!(); expect(await found).toBe(things);
  });

  it('does not begin where the Mac has no room for it', async () => {
    const doc = open(); await beginAhead(doc, () => Promise.resolve(false));
    expect(search).not.toHaveBeenCalled();
    expect(await photoAhead(doc)).toBeNull();
  });
});
