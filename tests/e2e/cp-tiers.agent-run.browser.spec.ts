import { expect, test, type Page } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { attachCpEvidence, openPublicAsk } from './cp-acceptance-fixtures';
import { expectCcHitTarget } from './cc-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

/**
 * The mounted public journey for CP2 §10's S1 streamed source tier. Every other proof of this tier
 * drives the native adapter and the compiler directly; this one goes through the displayed Ask UI on
 * a source the tier had to be admitted for, so "12 MP works" means a person can actually do it.
 *
 * `readCcDocument` is deliberately not reused. It serialises every pixel of every layer across CDP,
 * which is 48 million numbers at 12 MP. The observations below split that in two: a cheap metadata
 * read that any poll may call, and one pixel-identity read taken only at the three moments identity
 * matters, hashing inside the page so only a digest crosses the boundary.
 */
const TIER = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1['whole-photo-seven-v1'].streamedTierQualification!;

async function readTierMeta(page: Page) {
  return await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState(), document = state.document;
    if (!document) return null;
    return { id: document.id, width: document.width, height: document.height,
      undo: state.history.undoStack.length, redo: state.history.redoStack.length,
      selection: document.selection !== null, layers: document.layers.length,
      effects: (document.layers[0]?.effects ?? []).map(effect => ({ id: effect.id, type: effect.type, params: { ...effect.params } })) };
  });
}

/** One full-resolution readback, hashed in the page; only the digest crosses CDP. */
async function readTierSourceIdentity(page: Page) {
  return await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState(), base = state.document?.layers[0];
    const pixels = base && base.type === 'raster' ? state.resourceBridge?.readLayerPixels?.(base) ?? null : null;
    if (!pixels) return null;
    let opaque = true;
    for (let index = 3; index < pixels.data.length; index += 4) if (pixels.data[index] !== 255) { opaque = false; break; }
    // `readLayerPixels` types its buffer as `ArrayBufferLike`; WebCrypto wants a plain `ArrayBuffer`
    // view, and a copy here is a per-observation cost of three, not a retained carrier.
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(pixels.data).buffer);
    return { width: pixels.width, height: pixels.height, opaque,
      digest: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') };
  });
}

async function importTierFixture(page: Page, name: string, width: number, height: number) {
  const transfer = await page.evaluateHandle(async ({ width, height, name }) => {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#2751b2'; context.fillRect(0, 0, width, height);
    context.fillStyle = '#c99a80'; context.beginPath();
    context.ellipse(width / 2, height / 2, width / 5, height / 3, 0, 0, Math.PI * 2); context.fill();
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), 'image/png'));
    const data = new DataTransfer(); data.items.add(new File([blob], `${name}.png`, { type: 'image/png' })); return data;
  }, { width, height, name });
  try {
    const workspace = page.locator('#canvas-workspace');
    await workspace.dispatchEvent('dragover', { dataTransfer: transfer });
    await workspace.dispatchEvent('drop', { dataTransfer: transfer });
  } finally { await transfer.dispose(); }
  await expect.poll(async () => {
    const meta = await readTierMeta(page);
    return meta ? { ...meta, id: undefined, effects: meta.effects.length } : null;
  }, { timeout: 180_000 }).toEqual({ id: undefined, width, height, layers: 1, undo: 0, redo: 0, selection: false, effects: 0 });
  // A progressive open publishes the document over a scaled preview texture and uploads the full
  // decode later (`useDocumentIO`, `@/lib/image/fullResolution`); the identity every later read is
  // compared with is the editable original, so it is taken only once that upgrade has settled.
  await expect.poll(() => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { fullResolutionBlockReason } = await import('/src/lib/image/fullResolution.ts');
    const id = useEditorStore.getState().document?.id;
    return id ? fullResolutionBlockReason(id) : 'no document';
  }), { timeout: 180_000 }).toBeNull();
  const identity = await readTierSourceIdentity(page);
  expect(identity).toMatchObject({ width, height, opaque: true });
  return { meta: (await readTierMeta(page))!, identity: identity! };
}

type AskSample = Readonly<{ draftPreview: boolean; keep: 'absent' | 'disabled' | 'enabled' }>;
interface SampleBridge { readonly cpRecordTierSample: (sample: AskSample) => void }

/** Observe both Ask surfaces because the draft bar is portaled into the canvas. */
async function recordAskSamples(page: Page): Promise<AskSample[]> {
  const samples: AskSample[] = [];
  await page.exposeFunction('cpRecordTierSample', (sample: AskSample) => { samples.push(sample); });
  await page.evaluate(keepName => {
    const host = document.querySelector('[data-creative-partner-host="true"]');
    const canvas = document.getElementById('canvas-workspace');
    if (!host || !canvas) throw new Error('cp-tiers: the Ask surfaces are not mounted');
    const record = () => {
      const keeps = [...host.querySelectorAll('button'), ...canvas.querySelectorAll<HTMLButtonElement>('[data-ask-keep]')]
        .filter(button => button.textContent?.trim() === keepName);
      (window as unknown as SampleBridge).cpRecordTierSample({
        draftPreview: document.querySelector('[data-ask-draft-bar="true"] [data-ask-draft-status="checking"]') !== null,
        keep: keeps.length === 0 ? 'absent' : keeps.some(button => !button.disabled) ? 'enabled' : 'disabled',
      });
    };
    record();
    const observer = new MutationObserver(record);
    const options = { attributes: true, characterData: true, childList: true, subtree: true };
    observer.observe(host, options);
    observer.observe(canvas, options);
  }, ASK_COPY.keep);
  return samples;
}

/**
 * Both measured extents of the tier. 12 MP is the journey this lane had to enable; 6000x4000 is the
 * declared ceiling and its widest measured edge, run here as the same public journey rather than as
 * a separate observation, because the import stayed well inside the test budget.
 */
for (const [width, height] of [[4000, 3000], [6000, 4000]] as const) {
test(`CP06 public Ask on a ${width}x${height} streamed-tier photo: a viewport draft and one reversible full-size Keep`, async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  // The tier this journey needs must actually be advertised, or everything below would be a 3 MP
  // journey wearing a 12 MP name.
  expect(TIER.hostAdmitted).toBe(true);
  expect(TIER.operations).toContain('exposure');
  expect(Math.max(width, height)).toBeLessThanOrEqual(TIER.maximumDimension);
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const original = await importTierFixture(page, `CP06 streamed tier ${width}x${height}`, width, height);
  expect(original.meta.width * original.meta.height).toBeGreaterThan(CREATIVE_MAX_SOURCE_PIXELS_V1);
  expect(original.meta.width * original.meta.height).toBeLessThanOrEqual(TIER.qualifiedPixels);

  const host = await openPublicAsk(page);
  const samples = await recordAskSamples(page);
  await host.locator('[data-ask-composer="true"]').fill('Make it brighter');
  const submit = host.locator('form button[type="submit"]');
  await expectCcHitTarget(submit);
  await submit.click();

  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled({ timeout: 180_000 });
  // Nothing about showing a draft touches the photo.
  const beforeKeep = (await readTierMeta(page))!;
  expect({ undo: beforeKeep.undo, redo: beforeKeep.redo, effects: beforeKeep.effects.length }).toEqual({ undo: 0, redo: 0, effects: 0 });
  expect(await readTierSourceIdentity(page)).toEqual(original.identity);

  const displayed = samples.filter(sample => sample.draftPreview);
  await attachCpEvidence(testInfo, `cp-tiers-${width}x${height}-samples.json`,
    JSON.stringify({ displayedFrames: displayed.length, samples }), 'application/json');
  // Native operation admission is sufficient to offer Keep after the draft is displayed.
  expect(samples.some(sample => sample.keep === 'enabled')).toBe(true);
  await expect(page.locator('[data-ask-draft-bar="true"] [data-ask-draft-status="checking"]')).toHaveCount(0);
  await expect(host.locator('[data-ask-reply="true"]')).toBeVisible();

  await expectCcHitTarget(keep);
  await keep.click();
  await expect.poll(async () => (await readTierMeta(page))?.undo, { timeout: 180_000 }).toBe(1);
  const kept = (await readTierMeta(page))!;
  expect(kept.effects.map(effect => effect.type)).toEqual(['exposure']);
  expect(kept.effects[0]!.params.exposure).toBeGreaterThan(0);
  // One Keep is one editable change over the unchanged source, never a new raster.
  expect(await readTierSourceIdentity(page)).toEqual(original.identity);
  await expect(host.locator('[data-ask-decision="kept"]')).toHaveCount(1);
  await expect(host.getByText(ASK_COPY.keptReceipt, { exact: true })).toBeVisible();

  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readTierMeta(page))?.undo, { timeout: 180_000 }).toBe(0);
  const undone = (await readTierMeta(page))!;
  expect({ effects: undone.effects.length, width: undone.width, height: undone.height, layers: undone.layers })
    .toEqual({ effects: 0, width: original.meta.width, height: original.meta.height, layers: 1 });
  expect(await readTierSourceIdentity(page)).toEqual(original.identity);

  await attachCpEvidence(testInfo, `cp-tiers-${width}x${height}-receipt.json`,
    JSON.stringify({ original, kept, undone, tier: { qualifiedPixels: TIER.qualifiedPixels, maximumDimension: TIER.maximumDimension } }), 'application/json');
  errors.assertClean();
});
}

for (const [label, prompt, expected] of [
  // On-device Noir measures the photo and adds a shadow-protecting curve ahead of its contrast.
  ['mood', 'noir with vignette', ['curves', 'brightness-contrast', 'vibrance', 'vignette']],
  ['finishing', 'add grain', ['film-grain']],
  ['colour range', 'make the sky bluer', ['hue-saturation']],
  ['background', 'darken the background', []],
] as const) {
  test(`12 MP on-device ${label} draft keeps full-size native operations and exact Undo`, async ({ page }) => {
    test.setTimeout(180_000);
    await openFreshEditor(page);
    const original = await importTierFixture(page, `large ${label}`, 4032, 3024);
    const host = await openPublicAsk(page);
    await host.locator('[data-ask-composer="true"]').fill(prompt);
    await host.locator('form button[type="submit"]').click();
    const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
    await expect(keep).toBeEnabled({ timeout: 90_000 });
    expect((await readTierMeta(page))?.undo).toBe(0);
    await keep.click();
    await expect.poll(async () => (await readTierMeta(page))?.undo, { timeout: 90_000 }).toBe(1);
    const kept = (await readTierMeta(page))!;
    if (expected.length) expect(kept.effects.map(effect => effect.type)).toEqual(expected);
    else expect(kept.layers).toBe(2);
    expect(await readTierSourceIdentity(page)).toEqual(original.identity);
    await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readTierMeta(page))?.undo).toBe(0);
    expect((await readTierMeta(page))?.layers).toBe(1);
    expect((await readTierMeta(page))?.effects).toEqual([]);
    expect(await readTierSourceIdentity(page)).toEqual(original.identity);
  });
}

test('12 MP already-edited source drafts and keeps over its existing native effect', async ({ page }) => {
  test.setTimeout(180_000);
  await openFreshEditor(page);
  const original = await importTierFixture(page, 'large edited source', 4032, 3024);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().addEffectToActiveLayer('exposure');
  });
  await expect.poll(async () => (await readTierMeta(page))?.undo).toBe(1);
  const baseline = (await readTierMeta(page))!;
  const host = await openPublicAsk(page);
  await host.locator('[data-ask-composer="true"]').fill('warmer');
  await host.locator('form button[type="submit"]').click();
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled({ timeout: 90_000 });
  expect((await readTierMeta(page))?.undo).toBe(1);
  await keep.click();
  await expect(host.locator('[data-ask-decision="kept"]')).toBeVisible({ timeout: 90_000 });
  const kept = (await readTierMeta(page))!;
  expect(kept.undo).toBe(2);
  expect(kept.effects.map(effect => effect.type)).toEqual(['exposure', 'color-temperature']);
  expect(kept.effects[0]).toEqual(baseline.effects[0]);
  expect(await readTierSourceIdentity(page)).toEqual(original.identity);
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readTierMeta(page))?.undo).toBe(1);
  expect((await readTierMeta(page))?.effects).toEqual(baseline.effects);
  expect(await readTierSourceIdentity(page)).toEqual(original.identity);
});

test('24 MP selected-area Keep reaches the kept receipt and preserves selection through Undo', async ({ page }) => {
  test.setTimeout(180_000);
  await openFreshEditor(page);
  const original = await importTierFixture(page, 'large selected photo', 6000, 4000);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { rasterizeRectangle } = await import('/src/model/Selection.ts');
    const selection = rasterizeRectangle({ x: 0, y: 0, w: 3000, h: 4000 }, { width: 6000, height: 4000, antialias: true });
    useEditorStore.getState().setSelectionDirect(selection);
    (window as unknown as { bigPhotoSelection: unknown }).bigPhotoSelection = selection;
  });
  await expect.poll(async () => (await readTierMeta(page))?.selection).toBe(true);
  const undoBefore = (await readTierMeta(page))!.undo;
  const host = await openPublicAsk(page);
  await host.locator('[data-ask-composer="true"]').fill('warmer');
  await host.locator('form button[type="submit"]').click();
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled({ timeout: 90_000 });
  await keep.click();
  await expect(host.locator('[data-ask-decision="kept"]')).toBeVisible({ timeout: 90_000 });
  expect((await readTierMeta(page))?.undo).toBe(undoBefore + 1);
  expect((await readTierMeta(page))?.effects.map(effect => effect.type)).toEqual(['color-temperature']);
  expect(await readTierSourceIdentity(page)).toEqual(original.identity);
  const sameSelection = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.selection === (window as unknown as { bigPhotoSelection: unknown }).bigPhotoSelection;
  });
  expect(await sameSelection()).toBe(true);
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readTierMeta(page))?.undo).toBe(undoBefore);
  expect((await readTierMeta(page))?.effects).toEqual([]);
  expect(await sameSelection()).toBe(true);
  expect(await readTierSourceIdentity(page)).toEqual(original.identity);
});
