import { expect, it } from 'vitest';
import type { CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { MARK_REMOVAL_INITIAL_PERMILLE } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { renderMarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { FILL_HOLE } from '@/lib/fill/textureFill';
import { askAreaFillName, askAreaFillOffer } from '@/ui/automation/agentRun/creative/partner/AskAreaFillOffer';
import { noteAskAreaFill } from '@/ui/automation/agentRun/creative/partner/area/askAreaFill';
import type { SelectionFillWorkerRequest } from '@/ui/canvas/pixelOps/selectionFillWorkerProtocol';
import { fillMarkedAreaV1 } from './creativePartnerAreaFill';

const SIZE = 40, GROUND = 90, FILL = 200;

/** Fills the hole with one tone, and only the hole. */
const flatFill = () => {
  const worker = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage({ pixels, state }: SelectionFillWorkerRequest) {
      const out = new Uint8ClampedArray(pixels.slice(0));
      new Uint8Array(state).forEach((role, i) => { if (role === FILL_HOLE) out.fill(FILL, i * 4, i * 4 + 3); });
      queueMicrotask(() => worker.onmessage?.({ data: { kind: 'done', pixels: out.buffer } }));
    },
    terminate() { /* nothing runs */ },
  };
  return worker as unknown as Worker;
};

it('fills a marked area whose thing cannot be told from its ground, nothing beside it, and says so', async () => {
  const photo = { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4).map((_, i) => i % 4 === 3 ? 255 : GROUND) };
  const area = new Uint8Array(SIZE * SIZE);
  // An L: its box holds a corner that nobody marked.
  for (let y = 10; y < 20; y += 1) for (let x = 12; x < 22; x += 1) if (x < 16 || y >= 15) area[y * SIZE + x] = 255;

  const patch = await fillMarkedAreaV1(photo, area, new AbortController().signal, 'ask', flatFill);
  expect(patch).toMatchObject({ x: 12, y: 10, width: 10, height: 10 });
  const shown = renderMarkRemovalPatch(patch!, MARK_REMOVAL_INITIAL_PERMILLE);
  for (let y = 0; y < 10; y += 1) for (let x = 0; x < 10; x += 1) {
    const i = (y * 10 + x) * 4;
    if (area[(y + 10) * SIZE + x + 12]) expect([...shown.subarray(i, i + 4)]).toEqual([FILL, FILL, FILL, 255]);
    else expect(shown[i + 3]).toBe(0);
  }

  const draft = { assignmentId: 'fill', graph: { operations: [{ kind: 'mark-removal', retouchPermille: 800,
    scope: { kind: 'whole-photo' }, instanceId: 'owned-1-0' }] } } as unknown as CreativeAssignmentDraftV1;
  const offer = () => askAreaFillOffer({ draft, words: 'Remove this', engineLabel: 'Open in Image Engine', onOpenEngine: undefined });
  expect(offer()).toBeNull();
  noteAskAreaFill('fill', 'owned-1-0');
  expect(offer()!.withNote(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.markRemoved)).toBe('Filled the area from what’s around it.');
  // Once kept it is still a filled area: no line may call the person who walked there a mark.
  expect(askAreaFillName(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.markRemoved, draft)).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.markRemoved);

  // Even on a calm sky with a fading stain rim, fillMarkedAreaV1 keeps its exact-area contract.
  const sw = 320, sh = 320, cx = 160, cy = 160, stainR = 70, fade = 22, selR = 58;
  const sky = new Uint8Array(sw * sh * 4);
  const skyArea = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
    const d = Math.hypot(x - cx, y - cy);
    const a = d >= stainR ? 0 : d <= stainR - fade ? 1 : (stainR - d) / fade;
    sky.set([Math.round(150 * (1 - a) + 142 * a), Math.round(182 * (1 - a) + 144 * a), Math.round(218 * (1 - a) + 146 * a), 255], (y * sw + x) * 4);
    if (d <= selR) skyArea[y * sw + x] = 255;
  }
  const skyPatch = await fillMarkedAreaV1({ width: sw, height: sh, data: sky }, skyArea, new AbortController().signal, 'ask', flatFill);
  expect(skyPatch).toMatchObject({ x: cx - selR, y: cy - selR, width: selR * 2 + 1, height: selR * 2 + 1 });
});
