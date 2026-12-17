// @vitest-environment jsdom
// rec-bgrecord: the recording host reads each step's role atlas with the detector Try on and the run use
// (`recordedRoleAtlasV1`), so Select Background on a light-grey backdrop records "the background", and an atlas that
// resolves after the recording moved on is dropped. Synthetic pixels only (a generated shape, no photos).
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedRoleSampleV1 } from '@/lib/automation/recorded/recordedRoleAtlas';

const hooks = vi.hoisted(() => ({
  atlas: null as null | ((sample: RecordedRoleSampleV1) => Promise<PartAtlas>),
  plainCalls: 0,
}));

vi.mock('@/lib/automation/recorded/recordedBackdrop', async (original) => {
  const real = await original<typeof import('@/lib/automation/recorded/recordedBackdrop')>();
  return {
    ...real,
    recordedRoleAtlasV1: (sample: RecordedRoleSampleV1) => {
      hooks.plainCalls += 1;
      return hooks.atlas ? hooks.atlas(sample) : real.recordedRoleAtlasV1(sample);
    },
  };
});

vi.mock('./recordedContextCapture', async (original) => {
  const real = await original<typeof import('./recordedContextCapture')>();
  return { ...real, setRecordedStepAtlasV1: vi.fn(real.setRecordedStepAtlasV1) };
});

const ACTIONS = vi.hoisted(() => ({ captureHistoryThumbnail: async () => ({ dataUrl: 'data:image/png;base64,AA==' }) }));
vi.mock('@/ui/canvas/CanvasActionsContext', async (original) => ({
  ...(await original<object>()),
  useCanvasActions: () => ACTIONS,
}));

import { generalizeSelectionV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { useEditorStore } from '@/state/editorStore';

import RecordedAutomationHost from './RecordedAutomationHost';
import { setRecordedStepAtlasV1 } from './recordedContextCapture';
import { startRecordedSessionV1 } from './recordedSheetModel';

type Px = readonly [number, number, number];
const NAVY: Px = [28, 38, 88];
const LIGHT_GREY: Px = [196, 196, 198];
const W = 320, H = 240;

/** A navy product (ellipse) on a flat light-grey studio backdrop. */
function scene(): Uint8ClampedArray {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x / W - 0.5) / 0.2, dy = (y / H - 0.52) / 0.3;
    data.set([...(dx * dx + dy * dy <= 1 ? NAVY : LIGHT_GREY), 255], (y * W + x) * 4);
  }
  return data;
}

const DOC = { width: W, height: H, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: W, height: H } }] };

/** "Select Background" as the editor publishes it: everything but the product, 0..1 per pixel. */
function backgroundSelection(data: Uint8ClampedArray) {
  const out = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) out[i] = data[i * 4] === NAVY[0] && data[i * 4 + 2] === NAVY[2] ? 0 : 1;
  return { width: W, height: H, data: out };
}

const pixels = scene();
const setAtlas = vi.mocked(setRecordedStepAtlasV1);

beforeEach(() => {
  hooks.atlas = null;
  hooks.plainCalls = 0;
  setAtlas.mockClear();
  // The thumbnail decodes to the synthetic scene: jsdom has no image decoder or 2D canvas.
  vi.stubGlobal('Image', class {
    src = '';
    naturalWidth = W;
    naturalHeight = H;
    decode() { return Promise.resolve(); }
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage: () => undefined,
    getImageData: () => ({ data: pixels }),
  })) as never);
  useEditorStore.setState({
    document: { id: 'd1', revision: 7, width: W, height: H, layers: [] } as never,
    history: { ...useEditorStore.getState().history, undoStack: [] },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('Select Background on a light-grey backdrop records "the background" from the atlas the host reads', async () => {
  render(<RecordedAutomationHost onEnd={() => undefined} session={startRecordedSessionV1('d1', [])} />);
  await waitFor(() => expect(setAtlas).toHaveBeenCalledTimes(1));
  const [, documentId, revision, atlas] = setAtlas.mock.calls[0]!;
  expect([documentId, revision]).toEqual(['d1', 7]);
  expect(atlas.listParts()).toEqual(expect.arrayContaining(['whole-photo', 'subject', 'backdrop']));
  expect(hooks.plainCalls).toBe(1);
  const context = buildRecordedStepContextV1(DOC, backgroundSelection(pixels), atlas);
  const result = generalizeSelectionV1(context.selection, context);
  expect(result.status).toBe('decided');
  expect(result.binding).toEqual({ kind: 'role', where: { role: 'backdrop' } });
  // Neither "the same spot" spanning the whole canvas nor the whole photo is offered for the background.
  const wholeFrame = result.candidates.filter((binding) => (binding.kind === 'relative-box' && binding.of === 'canvas'
    && binding.x0 <= 0.002 && binding.y0 <= 0.002 && binding.x1 >= 0.998 && binding.y1 >= 0.998)
    || (binding.kind === 'role' && JSON.stringify(binding.where) === JSON.stringify({ role: 'full-frame' })));
  expect(wholeFrame).toEqual([]);
});

it('an atlas that resolves after the recording moved on is dropped, not stored', async () => {
  let resolve = (_atlas: PartAtlas) => undefined as void;
  const { recordedWholePhotoAtlasV1 } = await import('@/lib/automation/recorded/recordedRoleAtlas');
  hooks.atlas = () => new Promise<PartAtlas>((done) => { resolve = done; });
  const view = render(<RecordedAutomationHost onEnd={() => undefined} session={startRecordedSessionV1('d1', [])} />);
  await waitFor(() => expect(hooks.plainCalls).toBe(1));
  view.unmount();
  resolve(recordedWholePhotoAtlasV1(W, H));
  await new Promise((done) => setTimeout(done, 20));
  expect(setAtlas).not.toHaveBeenCalled();
});
