import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { PRODUCT_DRAFT_COPY } from './creativePartnerSubjectBackgroundCopy';
import { passTime, skippableClock } from '@/test/skippableClock';
import { waitForStateUnderLoad as waitForState } from '@/test/waitForUnderLoad';
import { askConversationHarness, productDraftHarness } from './creativePartnerCanvasHostConversationTestHarness';
import { createRealSessionHarness, productPhoto, sessions } from './creativePartnerCanvasHostTestHarness';

const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: subjectCutout.compute }));

const maskDigest = vi.hoisted(() => ({ failing: false }));
vi.mock(import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan'), async original => {
  const real = await original();
  return { ...real, reviewedSelectionAlpha8DigestAsyncV1: async (...args) => maskDigest.failing ? null : real.reviewedSelectionAlpha8DigestAsyncV1(...args) };
});

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  resetAskAreaState();
  useEditorStore.getState().setDocument(null);
  vi.clearAllMocks();
});

describe('Ask crop, straighten and denoise end-to-end through the canvas host', () => {
  const { conversing } = askConversationHarness();
  const { findProduct, shopPhoto, largePixels, largeProduct, seeThrough, answered, keepDraft, flatten, farApart, shownDraft, cornerPixels } = productDraftHarness(subjectCutout);

  type Asked = Awaited<ReturnType<typeof shopPhoto>>;
  it.each([
    ['brighten it and sharpen it and add a soft floor shadow', ['exposure', 'shadows-highlights', 'sharpen']],
    ['crop to square and centre the product', ['crop']],
    ['rotate it 3 degrees and add a soft floor shadow', ['straighten']],
    ['reduce noise and centre the product and add a soft floor shadow', ['denoise']],
  ] as const)('drafts the rest of "%s", and keeps it in one step', async (text, kinds) => {
    const ask = await shopPhoto();
    const before = useEditorStore.getState().document!;
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    // The part left out leaves the request partly answered, which Ask shows as a choice beside the draft. The last look at a cut-out takes its time on a busy Mac.
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'awaiting-choice', refusal: null, publicationReview: expect.anything() }));
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(kinds);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
  });

  it.each(['make the background white and centre the product', 'centre the product and make the background white'])('drafts and keeps both parts of "%s"', async text => {
    const ask = await shopPhoto();
    await ask.say(text);
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['frame-subject', 'color-fill']);
    expect(ask.view().reply).not.toHaveProperty('skipped');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it.each([
    ['white background, square, 10 % margin', { isWhite: true }], ['160 x 160 on light gray', { isWhite: false }], ['remove the background, 160x160', { transparentPermille: 1000 }],
  ])('drafts one framed photo on the background named in "%s"', async (text, fill) => {
    const ask = await largeProduct();
    await ask.say(text);
    const { operations } = ask.view().currentDraft!.graph, last = operations.at(-1)!;
    expect(operations.map(operation => operation.kind)).toEqual(['frame-subject', 'color-fill']);
    const white = last.kind === 'color-fill' && last.redByte === 255 && last.greenByte === 255 && last.blueByte === 255;
    if ('isWhite' in fill) expect(white).toBe(fill.isWhite);
    else expect(last).toMatchObject(fill);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it.each([
    ['crop to square', 'centre the product', PRODUCT_DRAFT_COPY.besideDraft],
    ['reduce noise', 'centre the product', PRODUCT_DRAFT_COPY.besideNoise],
    ['add a soft floor shadow', 'brighten it', PRODUCT_DRAFT_COPY.besideProduct],
  ])('leaves the draft of "%s" open when "%s" cannot join it, and says what to do first', async (first, second, reason) => {
    const ask = await shopPhoto();
    await ask.say(first);
    const { operations } = ask.view().currentDraft!.graph;
    expect(ask.h.session.client.dispatch({ type: 'steer', text: second, context: ask.view().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: 'unsupported' }));
    expect(ask.h.session.subjectBackground!.getFailure!()).toBe(reason);
    expect(ask.view().currentDraft!.graph.operations).toEqual(operations);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it.each([
    ['remove the background and centre the product'], ['centre the product and remove the background'],
    ['remove the background', 'centre the product'], ['remove the background and centre the product and add a soft floor shadow'],
    ['make the background green', 'KEEP', 'remove the background and centre the product'],
    ['remove the background', 'KEEP', 'centre the product'], ['remove the background', 'KEEP', 'centre the product and add a soft floor shadow'],
  ])('keeps the removed background see-through for %j', async (...requests) => {
    const ask = await shopPhoto();
    const before = useEditorStore.getState().document!;
    for (const text of requests) {
      if (text === 'KEEP') expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      else await ask.say(text);
    }
    expect(ask.view().refusal).toBeNull();
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(expect.arrayContaining(['frame-subject', 'color-fill']));
    expect(ask.view().reply).not.toHaveProperty('skipped');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect(kept.layers).toHaveLength(1);
    const { corners, offCentre } = seeThrough(ask.h.layerStore.get(kept.layers[0]!.id)!);
    expect(corners).toEqual([0, 0, 0, 0]);
    expect(offCentre).toBeLessThanOrEqual(3);
    for (const text of ['KEEP', ...requests]) if (text === 'KEEP') useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
    expect(ask.h.layerStore.get(before.layers[0]!.id)!.data[3]).toBe(255);
  });

  it.each(['centre the product', 'centre the product and add a soft floor shadow', 'add a soft floor shadow'])('leaves a see-through photo see-through for "%s"', async text => {
    const { pixels } = productPhoto(400, 300);
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! > 128) pixels.set([255, 0, 0, 0], i);
    const ask = await conversing(pixels);
    await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect(kept.layers).toHaveLength(1);
    const photo = ask.h.layerStore.get(kept.layers[0]!.id)!;
    const { corners, offCentre } = seeThrough(photo);
    expect(corners).toEqual([0, 0, 0, 0]);
    if (text.startsWith('centre')) expect(offCentre).toBeLessThanOrEqual(3);
    const shaded = photo.data.some((value, i) => i % 4 === 3 && value > 0 && value < 200 && photo.data[i - 1]! < 40);
    expect(shaded).toBe(text.includes('shadow'));
  });

  it.each([
    ['remove the background', 'KEEP', 'center the product on pure white at 150 x 150 with 6% margin'],
    ['remove the background and center the product on pure white at 150 x 150 with 6% margin'],
    ['remove the background', 'center the product on pure white at 150 x 150 with 6% margin'],
  ])('puts the product on white when %j ends by asking for white', async (...requests) => {
    const ask = await largeProduct();
    for (const text of requests) {
      if (text === 'KEEP') { await keepDraft(ask); continue; }
      const answer = await answered(ask, text);
      if (answer !== 'drafted') { expect(answer).toBe(PRODUCT_DRAFT_COPY.layered); await flatten(ask); expect(await answered(ask, text)).toBe('drafted'); }
    }
    const draft = shownDraft(ask);
    await keepDraft(ask);
    const kept = ask.h.composite(useEditorStore.getState().document!);
    for (const picture of [draft, kept]) expect(cornerPixels(picture)).toEqual(Array(4).fill([255, 255, 255, 255]));
    expect(farApart(draft, kept)).toBeLessThan(0.002);
  });

  it.each([
    [['center the product on pure white at 150 x 150 with 6% margin', 'remove the background'], [0, 0, 0, 0]],
    [['center the product on pure white at 150 x 150 with 6% margin and remove the background'], [0, 0, 0, 0]],
    [['remove the background and frame as a 150 x 150 product photo with 6% margin'], [0, 0, 0, 0]],
    [['make the background green', 'frame as a 150 x 150 product photo with 6% margin'], [46, 158, 91, 255]],
    [['make the background green', 'center the product on white at 150 x 150 with 6% margin'], [255, 255, 255, 255]],
  ] as const)('gives %j the background asked for last, and says so', async (requests, corner) => {
    const ask = await largeProduct();
    for (const text of requests) expect(await answered(ask, text)).toBe('drafted');
    expect(/on white/u.test(ask.view().reply!.text)).toBe(corner.every(value => value === 255));
    const draft = shownDraft(ask);
    await keepDraft(ask);
    for (const picture of [draft, ask.h.composite(useEditorStore.getState().document!)]) {
      for (const [r, g, b, alpha] of cornerPixels(picture)) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual(corner);
    }
  });

  // Finding 1: white is painted only when the sized white frame is actually in the plan; leaving it out beside
  // crop, reduce noise, a look or straighten leaves a removed or coloured background untouched and names the drafted step.
  const WHITE_FRAME = 'center the product on pure white at 150 x 150 with 6% margin';
  // The background asked for last in a message wins, wherever its clause is stored, and the reply names it.
  const BACKDROPS = {
    'remove the background': [[0, 0, 0, 0], 'transparent'],
    'make the background green': [[46, 158, 91, 255], 'green'],
    'make the background blue': [[45, 114, 210, 255], 'blue'],
    [WHITE_FRAME]: [[255, 255, 255, 255], 'on white'],
  } as const;
  type Backdrop = keyof typeof BACKDROPS;
  const ORDERS = (Object.keys(BACKDROPS) as Backdrop[]).flatMap((a, _, all) => all.flatMap(b => all.flatMap(c => all.map(d => [a, b, c, d] as const)))).filter(order => new Set(order).size === 4);
  const endsOn = async (ask: Asked, text: string, last: Backdrop) => {
    const reply = ask.view().reply!.text, [corner, name] = BACKDROPS[last];
    const named = Object.values(BACKDROPS).map(([, word]) => word).filter(word => reply.toLowerCase().includes(word));
    expect(named, `"${text}" was answered "${reply}"`).toEqual([name]);
    const draft = shownDraft(ask);
    await keepDraft(ask);
    const kept = ask.h.composite(useEditorStore.getState().document!);
    for (const picture of [draft, kept]) for (const [r, g, b, a] of cornerPixels(picture)) expect(a === 0 ? [0, 0, 0, 0] : [r, g, b, a], text).toEqual(corner);
    expect(farApart(draft, kept), text).toBeLessThan(0.002);
  };
  it.each(ORDERS)('ends on the background asked for last: "%s", "%s", "%s", "%s"', async (...order) => {
    const whole = await largeProduct();
    expect(await answered(whole, order.join(', then '))).toBe('drafted');
    await endsOn(whole, order.join(', then '), order[3]!);
    for (const keepBetween of [false, true]) {
      const ask = await largeProduct();
      const [first, second] = [order.slice(0, 2).join(' and '), order.slice(2).join(' and ')];
      expect(await answered(ask, first)).toBe('drafted');
      if (keepBetween) {
        await endsOn(ask, first, order[1]!);
        // Centring needs one flat layer again; without this it is left out by name, which has its own tests.
        await flatten(ask);
      }
      expect(await answered(ask, second)).toBe('drafted');
      await endsOn(ask, `${first} / ${second}${keepBetween ? ' (kept between)' : ''}`, order[3]!);
    }
  });
  it.each([
    [`remove the background, ${WHITE_FRAME}, then remove the background`, 'remove the background'],
    [`frame as a 150 x 150 product photo with 6% margin, remove the background and ${WHITE_FRAME}`, WHITE_FRAME],
    [`remove the background, ${WHITE_FRAME}, then frame as a 150 x 150 product photo with 8% margin`, WHITE_FRAME],
    [`make the background white, remove the background and ${WHITE_FRAME}`, WHITE_FRAME],
    [`make the background white, ${WHITE_FRAME} and make the background green`, 'make the background green'],
  ] as const)('ends "%s" on the background asked for last', async (text, last) => {
    const ask = await largeProduct();
    expect(await answered(ask, text)).toBe('drafted');
    await endsOn(ask, text, last);
  });

  it.each([
    ['remove the background', true, 'crop to square', [0, 0, 0, 0], 'Cropped to 1:1'],
    ['remove the background', false, 'crop to square', [0, 0, 0, 0], 'Cropped to 1:1'],
    ['make the background green', true, 'crop to square', [46, 158, 91, 255], 'Cropped to 1:1'],
    ['make the background green', false, 'crop to square', [46, 158, 91, 255], 'Cropped to 1:1'],
    ['remove the background', true, 'reduce noise', [0, 0, 0, 0], 'Reduced noise'],
    ['make the background green', true, 'reduce noise', [46, 158, 91, 255], 'Reduced noise'],
    ['remove the background', true, 'make it warmer', [0, 0, 0, 0], 'Warmer'],
    ['make the background green', true, 'make it warmer', [52, 158, 85, 255], 'Warmer'],
    ['remove the background', false, 'rotate it 3 degrees', [0, 0, 0, 0], 'Straightened'],
    ['make the background green', false, 'rotate it 3 degrees', [46, 158, 91, 255], 'Straightened'],
  ] as const)('leaves a %s background (kept: %s) untouched when the sized white frame is left out beside "%s"', async (bg, kept, other, corner, changeText) => {
    const ask = await largeProduct();
    expect(await answered(ask, bg)).toBe('drafted');
    if (kept) await keepDraft(ask);
    expect(await answered(ask, `${other} and ${WHITE_FRAME}`)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain('Flatten Image');
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
    const draft = shownDraft(ask);
    await keepDraft(ask);
    const saved = ask.h.composite(useEditorStore.getState().document!);
    for (const picture of [draft, saved]) {
      for (const [r, g, b, alpha] of cornerPixels(picture)) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual(corner);
    }
    expect(farApart(draft, saved)).toBeLessThan(0.002);
  });

  it.each([
    ['remove the background', [0, 0, 0, 0]],
    ['make the background green', [46, 158, 91, 255]],
  ] as const)('leaves a kept %s background untouched when a turn beside the sized white frame is refused', async (bg, corner) => {
    const ask = await largeProduct();
    expect(await answered(ask, bg)).toBe('drafted');
    await keepDraft(ask);
    const document = useEditorStore.getState().document!;
    expect(await answered(ask, `rotate it 3 degrees and ${WHITE_FRAME}`)).not.toBe('drafted');
    expect(useEditorStore.getState().document).toBe(document);
    for (const [r, g, b, alpha] of cornerPixels(ask.h.composite(document))) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual(corner);
  });

  it('leaves a removed background untouched when a masked look in the draft blocks the sized white frame', async () => {
    const ask = await largeProduct();
    expect(await answered(ask, 'make it warmer')).toBe('drafted');
    expect(await answered(ask, 'remove the background')).toBe('drafted');
    expect(await answered(ask, WHITE_FRAME)).toBe(PRODUCT_DRAFT_COPY.besideDraft);
    for (const [r, g, b, alpha] of cornerPixels(shownDraft(ask))) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual([0, 0, 0, 0]);
  });

  // Finding 2 + crop beside a refused product step: layered refusals always name Flatten Image, and other
  // checkCreativePartnerProductDraftV1 refusals reach the reply instead of falling back to "One part wasn't applied here."
  it.each([
    ['remove the background', `make it warmer and ${WHITE_FRAME}`, 'Warmer'],
    ['remove the background', `${WHITE_FRAME} and make it warmer`, 'Warmer'],
    ['remove the background', 'make it warmer and add a contact shadow', 'Warmer'],
    ['make the background green', 'make it warmer and add a contact shadow', 'Warmer'],
    ['remove the background', `${WHITE_FRAME} and crop to square`, 'Cropped to 1:1'],
    ['remove the background', 'add a contact shadow and crop to square', 'Cropped to 1:1'],
  ] as const)('after keeping "%s", "%s" drafts the other part and names Flatten Image', async (kept, text, changeText) => {
    const ask = await largeProduct();
    expect(await answered(ask, kept)).toBe('drafted');
    await keepDraft(ask);
    expect(await answered(ask, text)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain('Flatten Image');
    expect(ask.view().photoNeedsFlattening).toBe(true);
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  it.each([
    ['make it warmer and center the product on pure white at 1000 x 1000 with 6% margin', 'Warmer', PRODUCT_DRAFT_COPY.enlargement],
    ['center the product on pure white at 1000 x 1000 with 6% margin and crop to square', 'Cropped to 1:1', PRODUCT_DRAFT_COPY.enlargement],
  ] as const)('names the product draft refusal in the reply for "%s"', async (text, changeText, reason) => {
    const ask = await largeProduct();
    expect(await answered(ask, text)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain(reason);
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  it.each([
    ['make it warmer and add a contact shadow', 'Warmer'],
    ['add a contact shadow and crop to square', 'Cropped to 1:1'],
  ] as const)('names the missing floor in the reply for "%s"', async (text, changeText) => {
    const pixels = largePixels();
    for (let y = 200; y < 300; y++) for (let x = 80; x < 200; x++) pixels.set([60, 65, 75, 255], (y * 400 + x) * 4);
    findProduct();
    const ask = await conversing(pixels);
    expect(await answered(ask, text)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain(PRODUCT_DRAFT_COPY.noFloor);
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  it.each(['add a contact shadow', 'reduce noise and make it warmer'])('after keeping "%s", which leaves a layer over the photo, centring says to flatten first', async kept => {
    const ask = await largeProduct();
    expect(await answered(ask, kept)).toBe('drafted');
    await keepDraft(ask);
    const { layers } = useEditorStore.getState().document!, answer = await answered(ask, 'centre the product');
    if (layers.length > 1) expect(answer).toBe(PRODUCT_DRAFT_COPY.layered);
    else expect(answer).toBe('drafted');
    if (answer !== 'drafted') { await flatten(ask); expect(await answered(ask, 'centre the product')).toBe('drafted'); }
  });

  it.each(['make it warmer and centre the product', 'centre the product and make it warmer', 'add a contact shadow and make it warmer'])('after a kept crop, the draft of "%s" is not reported as a failure', async text => {
    const ask = await largeProduct();
    await ask.say('crop to square');
    await keepDraft(ask);
    expect(await answered(ask, text)).toBe('drafted');
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toContain('temperature');
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  /** Every sentence of this kind of advice, and a request that is answered with it. */
  it.each([
    ...['centre the product', 'add a soft floor shadow'].flatMap(product => [
      ...['reduce noise', 'crop to square'].flatMap(other => [
        [[], `${other} and ${product}`, product], [['crop to square'], `${other} and ${product}`, product],
        [['make it warmer'], `${other} and ${product}`, product], [['remove the background'], `${other} and ${product}`, product],
      ] as const),
      [['crop to square'], product, product], [['make it warmer'], product, product],
    ] as const),
    [[], 'crop to square THEN centre the product', 'centre the product'], [[], 'reduce noise THEN centre the product', 'centre the product'],
    [['crop to square'], 'reduce noise THEN centre the product', 'centre the product'], [[], 'centre the product THEN crop to square', 'crop to square'],
    [[], 'add a soft floor shadow THEN reduce noise', 'reduce noise'],
  ] as const)('advice given after keeping %j for "%s" works when it is followed', async (kept, text, again) => {
    const ask = await largeProduct();
    for (const earlier of kept) { await ask.say(earlier); await keepDraft(ask); }
    let advice = '';
    for (const part of text.split(' THEN ')) {
      const answer = await answered(ask, part);
      advice = answer === 'drafted' ? ask.view().reply!.text : answer;
    }
    if (!/Keep (?:this|that)|Flatten/u.test(advice)) return;
    // The list of parts not done yet gives its advice from this.
    if (ask.view().refusal === null) expect(ask.view().photoNeedsFlattening).toBe((kept as readonly string[]).includes('crop to square'));
    if (ask.view().currentDraft && /Keep (?:this|that)/u.test(advice)) await keepDraft(ask);
    if (advice.includes('Flatten Image')) await flatten(ask);
    expect(await answered(ask, again), advice).toBe('drafted');
  });

  it.each(['crop to square', 'crop to square and add a soft floor shadow', 'crop to square and centre the product'])('after "%s", "brighten it" keeps to the product on a pale grey backdrop', async first => {
    subjectCutout.compute.mockImplementation(async (image: { width: number; height: number; rgba: Uint8Array }) => ({
      alpha: Uint8Array.from({ length: image.width * image.height }, (_, i) => image.rgba[i * 4]! < 128 ? 255 : 0), method: 'plain-background' }));
    const pixels = productPhoto(400, 300).pixels.map((value, i) => i % 4 !== 3 && value > 200 ? 236 : value) as Uint8Array;
    const ask = await conversing(pixels);
    expect(ask.h.session.client.dispatch({ type: 'submit', text: first, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(ask.view().publicationReview).toEqual(expect.anything()));
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['crop']);
    expect(ask.h.session.client.dispatch({ type: 'steer', text: 'brighten it', context: ask.view().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(ask.view().currentDraft!.graph.operations.length).toBeGreaterThan(1));
    expect(ask.view().currentDraft!.graph.operations.filter(operation => operation.kind !== 'crop').map(operation => operation.scope.kind)).not.toContain('whole-photo');
  });

  it.each(['add a soft floor shadow', 'centre the product with an even margin'])('refuses "%s" while the photo layer is larger than the canvas, as a kept crop leaves it', async text => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * 400 + x) * 4);
    }
    subjectCutout.compute.mockImplementation(async (image: { width: number; height: number; rgba: Uint8Array }) => ({
      alpha: Uint8Array.from({ length: image.width * image.height }, (_, i) => image.rgba[i * 4]! < 128 ? 255 : 0), method: 'plain-background' }));
    const ask = await conversing(pixels);
    await ask.say('crop to square');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const document = useEditorStore.getState().document!;
    expect(document).toMatchObject({ width: 300, height: 300, layers: [{ size: { w: 400, h: 300 } }] });
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: 'unsupported' }));
    expect([ask.h.shownPreview(), useEditorStore.getState().document]).toEqual([null, document]);
  });

  /** A second draft settles at the very moment another edit holds the photo. */
  const settlesWhileBusy = async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say('brighten it');
    let worked = false;
    const settled = new Promise<void>(resolve => {
      const off = ask.h.session.client.subscribe(() => {
        const { execution, currentDraft } = ask.view();
        if (execution !== 'idle') worked = true;
        else if (worked && currentDraft) { off(); ask.h.reading.readable = false; resolve(); }
      });
    });
    expect(ask.h.session.client.dispatch({ type: 'submit', text: 'warmer', context: ask.view().inputContext }).code).toBe('accepted');
    await settled;
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', publicationReview: null, actions: { keep: { enabled: false, reason: 'proof-unavailable' } } }));
    return ask;
  };

  it('checks the draft again by itself once the photo can be read', async () => {
    const ask = await settlesWhileBusy();
    ask.h.reading.readable = true;
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: true }));
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it('says the draft cannot be checked while the photo stays busy, and still offers Keep when it is free', async () => {
    skippableClock();
    const ask = await settlesWhileBusy();
    await passTime(1_600);
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: false, reason: 'busy' }));
    ask.h.reading.readable = true;
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: true }));
  });

  it.each(['stop', 'dismiss-preview'] as const)('stops checking after %s', async type => {
    skippableClock();
    const ask = await settlesWhileBusy();
    ask.h.session.client.dispatch({ type });
    // Stop leaves the settled draft on the photo, so the bar must not go on saying it is being checked.
    await waitForState(() => expect(ask.view()).toMatchObject(type === 'stop'
      ? { currentDraft: expect.anything(), actions: { keep: { enabled: false, reason: 'busy' } } }
      : { currentDraft: null }));
    const reads = ask.h.reading.environmentReads;
    await passTime(1_000);
    expect(ask.h.reading.environmentReads).toBe(reads);
    ask.h.reading.readable = true;
    await passTime(300);
    expect(ask.view().publicationReview).toBeNull();
  });

  it('leaves the old draft and checks the new one when something else is asked', async () => {
    const ask = await settlesWhileBusy(), old = ask.view().displayedFrame!.frameId;
    ask.h.reading.readable = true;
    ask.h.session.client.dispatch({ type: 'submit', text: 'reduce noise', context: ask.view().inputContext });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', actions: { keep: { enabled: true } } }));
    expect(ask.view().publicationReview!.finalFrameId).not.toBe(old);
  });

  it('offers Keep again when it was refused with the draft still on the photo', async () => {
    const { pixels } = productPhoto(400, 300);
    const ask = await conversing(pixels);
    await ask.say('brighten it');
    maskDigest.failing = true;
    try { expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'refused', reason: 'stale-region' }); }
    finally { maskDigest.failing = false; }
    expect(ask.h.shownPreview()).not.toBeNull();
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: true }));
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it.each(['add a soft floor shadow', 'centre the product with an even margin'])('keeps a whole-photo look with "%s"', async framing => {
    const pixels = new Uint8Array(100 * 100 * 4), alpha = new Uint8Array(100 * 100);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
      const inside = x >= 10 && x < 46 && y >= 15 && y < 75;
      pixels.set(inside ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * 100 + x) * 4);
      if (inside) alpha[y * 100 + x] = 255;
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const h = createRealSessionHarness({ width: 100, height: 100, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    const view = () => h.session.client.getView();
    for (const [type, text] of [['submit', 'cinematic'], ['steer', framing]] as const) {
      expect(h.session.client.dispatch({ type, text, context: view().inputContext! }).code).toBe('accepted');
      await waitForState(() => expect(view().publicationReview).not.toBeNull());
    }
    expect(view().refusal).toBeNull();
    const before = useEditorStore.getState().document!;
    expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document!.layers.flatMap(layer => layer.effects).length).toBeGreaterThan(0);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('refuses "extend to square" honestly on a busy non-plain background without fabricating edges', async () => {
    const width = 80, height = 100;
    const pixels = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        // High-variance busy border (alternating bright/dark stripes) + centred subject.
        pixels[i] = ((x + y) & 1) === 0 ? 20 : 230;
        pixels[i + 1] = ((x * 3 + y) & 1) === 0 ? 190 : 40;
        pixels[i + 2] = ((x + y * 5) & 1) === 0 ? 240 : 30;
        pixels[i + 3] = 255;
        if (x >= 20 && x < 60 && y >= 20 && y < 80) alpha[y * width + x] = 255;
      }
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    const h = createRealSessionHarness({ width, height, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });

    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'extend to square',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().execution).toBe('idle'));
    expect(h.session.client.getView().publicationReview).toBeNull();
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    expect(useEditorStore.getState().document!.width).toBe(80);
  });
});
