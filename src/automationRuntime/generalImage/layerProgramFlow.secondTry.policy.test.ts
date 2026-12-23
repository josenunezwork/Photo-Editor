import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { attemptsOf, CHARGE, inRect, maskPixels, nearMissAttempts, REGIONAL, replay, STICKER_PROMPT, syntheticScene } from '@/test/secondTryReplay';
import type { LayerProgramFlowOutcome } from './layerProgramFlow';

afterEach(() => { vi.restoreAllMocks(); });

/**
 * The second draft (a refused or losing first patch, asked again on a wider zone) on the turn's one extra slot, through the
 * same real ledger. Before this the slot shown to the person was the near-miss call's alone, so an ordinary removal showed
 * "up to 2 tries" and could never make the second.
 */
describe('a removal whose first paid patch fails uses the second try the person was shown', () => {
  const reserved = (requests: readonly GeneralImageServiceRequest[]) => requests.reduce((sum, request) => sum + request.maxCostMicros, 0);
  it.each(['lost', 'refused'] as const)('first patch %s: one second try on a wider zone, inside what was shown', async first => {
    const scene = syntheticScene();
    const { outcome, requests, heldAtSend, spend, shownHold } = await replay(scene, { first });
    const attempts = attemptsOf(outcome);
    expect(requests, attempts).toHaveLength(2);
    // Each try reserved its own hold before it left, and together they reserve no more than the line the person saw.
    expect(heldAtSend).toEqual([REGIONAL, REGIONAL]);
    expect(reserved(requests)).toBeLessThanOrEqual(shownHold);
    expect(spend.state.turnPaidImageCalls).toBe(2);
    expect(spend.state.turnNearMissHold).toBeNull();
    const [one, two] = requests.map(request => new Set(maskPixels(request)));
    expect(two!.size).toBeGreaterThan(one!.size);
    // Nothing new leaves the device: the same kind of crop-only removal call on the same photo.
    // (the prompt states the crop's size, which is the one thing in it that may differ).
    const words = (request: GeneralImageServiceRequest) => request.prompt.replace(/\d+/gu, '#');
    expect(requests[1]).toMatchObject({ cropOnly: true, patchKind: 'remove' });
    expect(words(requests[1]!)).toBe(words(requests[0]!));
    expect(Object.keys(requests[1]!).sort()).toEqual(Object.keys(requests[0]!).sort());
    expect(requests[1]!.source).toEqual(requests[0]!.source);
    expect('verdict' in outcome && outcome.verdict?.state, attempts).toBe('clean');
  }, 120_000);

  it.each(['lost', 'refused'] as const)('first patch %s and the second loses: never a third call', async first => {
    const { outcome, requests } = await replay(syntheticScene(), { first, secondLoses: true });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
  }, 120_000);

  it('a second draft that wins with a small leftover gets no near-miss call: the turn had one extra try', async () => {
    const { outcome, requests } = await replay(syntheticScene(), { first: 'lost', second: 'same' });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
    expect(nearMissAttempts(outcome)).toEqual([]);
  }, 120_000);

  it('a second try the engine refuses as a repeat costs nothing and leaves the first outcome', async () => {
    const one = await replay(syntheticScene(), { first: 'lost', oneCall: true });
    const { outcome, requests, imageEdit, spend, view } = await replay(syntheticScene(), { first: 'lost', engineRefusesRepeat: true });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
    // Only the second try asks the engine to refuse a repeat; both belong to the same run.
    expect(imageEdit.mock.calls.map(call => (call as unknown[])[4])).toEqual([{ run: '0-1' }, { refuseRepeat: true, run: '0-1' }]);
    expect(view()).toMatchObject({ imageCostMicros: CHARGE, imageHeldMicros: 0 });
    expect(view().imageReceipts).toHaveLength(1);
    expect(view().notice).toBeNull();
    expect(spend.state).toMatchObject({ imageServiceBlocked: null, assignmentSettled: CHARGE, taskImageCalls: 1 });
    const delivered = (result: LayerProgramFlowOutcome) => ({ status: result.status, picture: 'execution' in result ? result.execution?.outputDigest : undefined });
    expect(delivered(outcome).picture).toBeDefined();
    expect(delivered(outcome)).toEqual(delivered(one.outcome));
  }, 120_000);

  it.each(['blocked', 'unknown'] as const)('first call %s, so no picture came back: nothing more is spent, even with a free ordinary slot', async first => {
    for (const graphic of [false, true]) {
      const { outcome, requests } = await replay(syntheticScene(), { first, graphic });
      expect(requests, attemptsOf(outcome)).toHaveLength(1);
    }
  }, 120_000);

  it('a turn shown as one call, or an allowance that covers one, sends one', async () => {
    for (const options of [{ oneCall: true }, { allowance: REGIONAL + 50_000 }]) for (const first of ['lost', 'refused'] as const) {
      const { outcome, requests } = await replay(syntheticScene(), { first, ...options });
      expect(requests, `${JSON.stringify(options)} ${attemptsOf(outcome)}`).toHaveLength(1);
    }
  }, 120_000);

  it('a refused first picture billed above its hold stops the service: no second try', async () => {
    const { outcome, requests, spend } = await replay(syntheticScene(), { first: 'refused', charge: 390_000 });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
    expect(spend.state.imageServiceBlocked).toBe('billing');
  }, 120_000);

  it('a removal whose own first call was never sent gets no second try, even when another layer took the first call', async () => {
    const { outcome, requests } = await replay(syntheticScene(), { sticker: true });
    expect(requests.map(request => request.prompt), attemptsOf(outcome)).toEqual([STICKER_PROMPT]);
  }, 120_000);

  it.each(['lost', 'refused'] as const)('first patch %s, and the marked area leaves no room for a wider zone: the same request is not paid for twice', async first => {
    const scene = syntheticScene();
    const { outcome, requests } = await replay(scene, { first, permission: scene.part });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
  }, 120_000);

  // Between one and two halos of room, the wider zone adds crop but no mask: the engine frames the same request again.
  it.each([[17, 1], [20, 1], [24, 1], [40, 2]])('marked area %s px wider than the mark: %s request(s)', async (room, sent) => {
    const scene = syntheticScene();
    const area = { x: 64 - room, y: 100 - room, width: 128 + 2 * room, height: 40 + 2 * room };
    const permission = Uint8Array.from(scene.part, (_, i) => inRect(area, i % scene.size.width, Math.floor(i / scene.size.width)) ? 255 : 0);
    const { outcome, requests } = await replay(scene, { first: 'lost', permission });
    expect(requests, attemptsOf(outcome)).toHaveLength(sent);
  }, 120_000);

  it.each(['target', 'words'] as const)('a service told the %s, which a wider zone does not change, is not asked twice', async style => {
    const { outcome, requests } = await replay(syntheticScene(), { first: 'lost', style });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
  }, 120_000);

  it('a service told the target gets the wider zone itself where the person marked the area', async () => {
    const scene = syntheticScene();
    const { outcome, requests } = await replay(scene, { first: 'lost', style: 'target', permission: new Uint8Array(scene.part.length).fill(255) });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
  }, 120_000);

  it('the wider second try stays inside the area the person marked', async () => {
    const scene = syntheticScene();
    // The marked area ends 4 px above the cable, so both halos would cross it.
    const permission = new Uint8Array(scene.part.length).fill(255).map((value, i) => Math.floor(i / scene.size.width) < 96 ? 0 : value);
    const { outcome, requests } = await replay(scene, { first: 'lost', permission });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
    for (const request of requests) expect(maskPixels(request).filter(i => !permission[i])).toEqual([]);
  }, 120_000);
});
