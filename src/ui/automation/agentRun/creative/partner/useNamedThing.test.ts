// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useNamedThing } from './useNamedThing';

const { outlined } = vi.hoisted(() => ({ outlined: { share: 0 } }));
vi.mock('./namedThingOnPhoto', () => ({
  mayFindByName: () => true,
  markOfFound: () => Promise.resolve(null),
  findOnPhoto: async (_document: unknown, _name: string, _takesOut: boolean, _signal: AbortSignal, onFinding: () => void) => {
    onFinding();
    await new Promise(resolve => { setTimeout(resolve, 60); });
    const alpha = new Uint8Array(100).fill(255, 0, outlined.share);
    return { found: 'one', things: [{ id: 'a', name: 'found', x: 0.5, y: 0.5, alpha }], all: null, width: 10, height: 10 };
  },
}));

beforeEach(() => { useEditorStore.setState({ document: createDocument({ name: 'photo', width: 10, height: 10 }) }); });

it('never takes the whole thing for the sticker on it, and leaves that to the click and its question', async () => {
  outlined.share = 60;
  const large = renderHook(() => useNamedThing('sticker', true, true));
  await waitFor(() => { expect(large.result.current.stage).toBe('finding'); });
  await waitFor(() => { expect(large.result.current.stage).not.toBe('finding'); });
  expect(large.result.current.stage).toBe('off');
  expect(large.result.current.things).toEqual([]);
  const mug = renderHook(() => useNamedThing('mug', true, true));
  await waitFor(() => { expect(mug.result.current.stage).toBe('sure'); });
  outlined.share = 3;
  const small = renderHook(() => useNamedThing('sticker', true, true));
  await waitFor(() => { expect(small.result.current.stage).toBe('sure'); });
});
