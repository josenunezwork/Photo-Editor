// @vitest-environment jsdom
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { AskStraightenNudgeControl } from './AskCropDraftOverlay';

const W = 240, H = 320;
afterEach(() => useEditorStore.setState({ document: null, resourceBridge: null }));

/** A brown thing on beige ground, straightened by `degrees` in the editor: whether Ask says that the turn cuts it. */
async function saysCut([left, top, right, bottom]: readonly [number, number, number, number], degrees: number) {
  const data = new Uint8Array(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    data.set(x >= left && x < right && y >= top && y < bottom ? [96, 48, 26] : [128, 118, 92], (y * W + x) * 4);
  }
  const read = vi.fn(() => Promise.resolve({ width: W, height: H, data }));
  useEditorStore.setState({ document: createBlankDocument(3000, 4000, 'Mug'), resourceBridge: { captureCompositeSampleAsync: read } as unknown as LayerResourceBridge });
  const control = (disabled: boolean) => <AskStraightenNudgeControl angleMillidegrees={degrees * 1000} disabled={disabled} onNudge={() => undefined} />;
  const view = render(control(true));
  // A read while the draft is being checked would withdraw it.
  await act(async () => {});
  expect(read).not.toHaveBeenCalled();
  view.rerender(control(false));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await act(async () => {});
  const said = view.container.querySelector('[data-ask-turn-cuts]') !== null;
  view.unmount();
  return said;
}

it('says that straightening one photo cuts a thing the photo showed whole, and only then', async () => {
  // Its foot stands near the lower edge, which a turn of 8 degrees trims.
  expect(await saysCut([80, 60, 170, 306], 8)).toBe(true);
  expect(await saysCut([80, 90, 160, 230], 8)).toBe(false);
  // It ran out of the photo before the turn, as a beach does with the dog on it.
  expect(await saysCut([90, 130, W, 190], 6)).toBe(false);
});
