import { expect, test, type Locator, type Page } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { PROTECTED_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/regions/protectionCopy';
import { REGION_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/regions/regionCopy';
import { creativePartnerProtectionAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionProtection';
import { drawCcRegion, expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpCanvasArtifact, cpDocumentContent, keepPublicAsk, openPublicAsk, startMarkAreaFromOptions, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, getStatus, mainCanvas, openFreshEditor } from './helpers';

/**
 * Whether this build may hold a frozen protected appearance is a property of the
 * capability-release registry, not of the test. Both stories below are real public
 * journeys; exactly one of them is the truth for the build under test, so the suite
 * collects the one that is, instead of skipping a case or asserting a claim the
 * shipped registry does not support.
 */
const ADMITTED = creativePartnerProtectionAdmittedV1();

const protectedArea = (host: Locator) => host.locator('[data-ask-protected-area="true"]');
/** The block's own live region. R96: a protection that ends has to say that it ended. */
const protectionAnnouncement = (host: Locator) => protectedArea(host).locator('[data-ask-protection-announcement="true"]');

/**
 * Two disjoint rings drawn with real pointer input, inside the canvas band the
 * mounted Ask workspace leaves uncovered. Every point is checked against the canvas
 * first, so a ring hidden behind a panel fails as a covered input rather than as an
 * unexplained empty boundary.
 */
const FACE_RING = { cx: 0.30, cy: 0.30, rx: 0.08, ry: 0.10 };
const SECOND_RING = { cx: 0.48, cy: 0.50, rx: 0.08, ry: 0.08 };

function ringDrawer(ring: Readonly<{ cx: number; cy: number; rx: number; ry: number }>) {
  return async (page: Page) => {
    const canvas = mainCanvas(page);
    await canvas.hover();
    const box = await page.locator('#canvas-workspace').boundingBox();
    const status = await getStatus(page);
    if (!box || !status.document) throw new Error('Drawing an area requires the mounted document canvas.');
    const { width, height } = status.document;
    const points = Array.from({ length: 17 }, (_, index) => {
      const angle = index / 16 * Math.PI * 2;
      const x = width * (ring.cx + ring.rx * Math.cos(angle));
      const y = height * (ring.cy + ring.ry * Math.sin(angle));
      return { x: box.x + status.viewport.panX + x * status.viewport.zoom, y: box.y + status.viewport.panY + y * status.viewport.zoom };
    });
    for (const point of points) {
      expect(await canvas.evaluate((element, value) => document.elementFromPoint(value.x, value.y) === element, point),
        'a reviewed-area input point is covered by another surface').toBe(true);
    }
    await page.mouse.move(points[0]!.x, points[0]!.y);
    await page.mouse.down();
    for (const point of points.slice(1)) await page.mouse.move(point.x, point.y);
    await page.mouse.up();
  };
}

async function useArea(page: Page, host: Locator, draw: (page: Page) => Promise<void>) {
  const before = await readCcDocument(page);
  // Every call follows a checked draft, where Mark Area is an option inside More Options (UX10 A2).
  await startMarkAreaFromOptions(host);
  await draw(page);
  const accept = host.getByRole('button', { name: REGION_REVIEW_COPY.useArea, exact: true });
  await expect(accept).toBeVisible();
  await expectCcHitTarget(accept);
  await accept.click();
  // Reviewing an area publishes nothing: the editable photo is untouched.
  expect(await readCcDocument(page)).toEqual(before);
}

/**
 * Compares two displayed reference appearances at the pixel level, inside the area
 * the protection names and inside an area it does not. Both images are the product's
 * own reference thumbnails, decoded in the page from the exact `src` the person sees.
 */
async function compareAppearances(page: Page, held: string, proposed: string) {
  return page.evaluate(async ({ a, b, face, second }) => {
    const decode = async (url: string) => {
      const bitmap = await createImageBitmap(await (await fetch(url)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('A 2D context is required to read the reference appearance.');
      context.drawImage(bitmap, 0, 0);
      return { width: bitmap.width, height: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
    };
    const left = await decode(a), right = await decode(b);
    if (left.width !== right.width || left.height !== right.height) throw new Error('The two appearances have different sizes.');
    const count = (x0: number, y0: number, x1: number, y1: number) => {
      let differing = 0, total = 0;
      for (let y = Math.floor(y0 * left.height); y < Math.floor(y1 * left.height); y += 1) {
        for (let x = Math.floor(x0 * left.width); x < Math.floor(x1 * left.width); x += 1) {
          total += 1;
          const index = (y * left.width + x) * 4;
          for (let channel = 0; channel < 4; channel += 1) {
            if (left.data[index + channel] !== right.data[index + channel]) { differing += 1; break; }
          }
        }
      }
      return { differing, total };
    };
    return { width: left.width, height: left.height,
      // Deep inside each ring, clear of the feathered boundary.
      protectedArea: count(face.x0, face.y0, face.x1, face.y1),
      editedArea: count(second.x0, second.y0, second.x1, second.y1) };
  }, { a: held, b: proposed,
    face: { x0: FACE_RING.cx - FACE_RING.rx / 2, y0: FACE_RING.cy - FACE_RING.ry / 2,
      x1: FACE_RING.cx + FACE_RING.rx / 2, y1: FACE_RING.cy + FACE_RING.ry / 2 },
    second: { x0: SECOND_RING.cx - SECOND_RING.rx / 2, y0: SECOND_RING.cy - SECOND_RING.ry / 2,
      x1: SECOND_RING.cx + SECOND_RING.rx / 2, y1: SECOND_RING.cy + SECOND_RING.ry / 2 } });
}

test('CP05 public protection: Protect This Area is offered beside the area it names and removes nothing', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP05 protection offer');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it brighter');
  // No area yet: the protected-area surface stays silent rather than offering
  // a constraint there is nothing to bind.
  await expect(protectedArea(host)).toHaveCount(0);
  await useArea(page, host, drawCcRegion);
  await expect(protectedArea(host)).toBeVisible();
  await expect(protectedArea(host).getByRole('button', { name: PROTECTED_AREA_COPY.protect, exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(source);
  await submitPublicAsk(page, 'Make this area cooler');
  const local = await keepPublicAsk(page, 1);
  expect(local.layers.some(layer => layer.hasMask)).toBe(true);
  expect(local.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  // The kept treatment and the reviewed area both survive the offer being present.
  await expect(protectedArea(host)).toBeVisible();
  await attachCpEvidence(testInfo, 'protection-offer.json', JSON.stringify({ admitted: ADMITTED, source, local }), 'application/json');
  errors.assertClean();
});

if (!ADMITTED) {
  test('CP05 public protection: an unqualified build says why and offers the options, deleting nothing', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const source = await importCcFixture(page, 'CP05 protection refusal');
    const host = await openPublicAsk(page);
    await submitPublicAsk(page, 'Make it brighter');
    await useArea(page, host, drawCcRegion);
    await submitPublicAsk(page, 'Make this area cooler');
    const local = await keepPublicAsk(page, 1);
    const section = protectedArea(host);
    await expect(section.getByText(PROTECTED_AREA_COPY.unavailableTitle, { exact: true })).toBeVisible();
    await expect(section.getByText(PROTECTED_AREA_COPY.reasonNotAdmitted, { exact: true })).toBeVisible();
    await expect(section.getByText(PROTECTED_AREA_COPY.nothingDeleted, { exact: true })).toBeVisible();
    for (const option of [PROTECTED_AREA_COPY.optionRevise, PROTECTED_AREA_COPY.optionRemove, PROTECTED_AREA_COPY.optionFinish]) {
      await expect(section.getByText(option, { exact: true })).toBeVisible();
    }
    await expect(section.getByRole('button', { name: PROTECTED_AREA_COPY.protect, exact: true })).toBeDisabled();
    // Nothing was removed by the refusal: the kept local treatment and its mask stand,
    // and native Undo still reaches exactly the photo that was there before.
    expect(await readCcDocument(page)).toEqual(local);
    await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(source));
    await attachCpEvidence(testInfo, 'protection-refusal.json', JSON.stringify({ admitted: ADMITTED, source, local }), 'application/json');
    errors.assertClean();
  });
}

if (ADMITTED) {
  test('CP05 public protection: a protected area survives a later local edit byte for byte', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const source = await importCcFixture(page, 'CP05 protection journey');
    const host = await openPublicAsk(page);
    await submitPublicAsk(page, 'Make it brighter');
    await useArea(page, host, ringDrawer(FACE_RING));
    await submitPublicAsk(page, 'Make this area cooler');
    const local = await keepPublicAsk(page, 1);
    const localCanvas = await cpCanvasArtifact(page, testInfo, 'cp-protection-local-kept');

    const section = protectedArea(host);
    const protect = section.getByRole('button', { name: PROTECTED_AREA_COPY.protect, exact: true });
    await expectCcHitTarget(protect);
    await protect.click();
    // CP1 §9: the caption names the appearance the protection preserves.
    await expect(section.getByText(PROTECTED_AREA_COPY.caption, { exact: true })).toBeVisible();
    const reference = section.getByAltText(PROTECTED_AREA_COPY.referenceAlt);
    await expect(reference).toBeVisible();
    const held = await reference.getAttribute('src');
    expect(held).toMatch(/^data:image\/png;base64,/);
    // Freezing publishes nothing of its own.
    expect(await readCcDocument(page)).toEqual(local);

    // A whole-photo correction made while the protection is in force. Marking an
    // area needs a checked draft, so this global request is both the constraint's
    // first real test and the draft the second area is reviewed against.
    await host.getByRole('button', { name: ASK_COPY.useWholePhoto, exact: true }).click();
    await submitPublicAsk(page, 'Make it warmer');
    expect(await readCcDocument(page)).toEqual(local);
    // A second reviewed area, then its own correction and Keep, with the first
    // area's treatment and the protection both still in force.
    await useArea(page, host, ringDrawer(SECOND_RING));
    await submitPublicAsk(page, 'Make this area cooler');
    const second = await keepPublicAsk(page, 2);
    const secondCanvas = await cpCanvasArtifact(page, testInfo, 'cp-protection-second-kept');
    expect(secondCanvas.hash).not.toBe(localCanvas.hash);
    expect(second.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);

    // The reference still names the appearance it was frozen against.
    await expect(reference).toHaveAttribute('src', held!);
    const update = section.getByRole('button', { name: PROTECTED_AREA_COPY.update, exact: true });
    await expectCcHitTarget(update);
    await update.click();
    const proposedImage = section.getByAltText(PROTECTED_AREA_COPY.updateAlt);
    await expect(proposedImage).toBeVisible();
    const proposed = await proposedImage.getAttribute('src');
    expect(proposed).toMatch(/^data:image\/png;base64,/);
    // Showing a newer appearance does not adopt it.
    await expect(reference).toHaveAttribute('src', held!);

    const pixels = await compareAppearances(page, held!, proposed!);
    // The protected area is byte-identical between the frozen reference and the
    // photo that was kept after it; the second area is not.
    expect(pixels.protectedArea.total).toBeGreaterThan(0);
    expect(pixels.protectedArea.differing).toBe(0);
    expect(pixels.editedArea.total).toBeGreaterThan(0);
    expect(pixels.editedArea.differing).toBeGreaterThan(0);
    await attachCpEvidence(testInfo, 'protection-pixels.json', JSON.stringify(pixels), 'application/json');

    await section.getByRole('button', { name: PROTECTED_AREA_COPY.updateCancel, exact: true }).click();
    await expect(section.getByAltText(PROTECTED_AREA_COPY.updateAlt)).toHaveCount(0);
    await expect(reference).toHaveAttribute('src', held!);

    // Nothing has ended yet, so the block's live region is saying nothing.
    await expect(protectionAnnouncement(host)).toHaveText('');

    // Releasing the constraint is explicit, withdraws the reference, and publishes nothing.
    await section.getByRole('button', { name: PROTECTED_AREA_COPY.chipRemove, exact: true }).click();
    await expect(section.getByAltText(PROTECTED_AREA_COPY.referenceAlt)).toHaveCount(0);
    // R96 and ledger decision 4: the release is announced, in the block's own status
    // region, rather than the block silently reverting to its offer.
    await expect(protectionAnnouncement(host)).toHaveAttribute('role', 'status');
    await expect(protectionAnnouncement(host)).toHaveText(PROTECTED_AREA_COPY.released);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(second));

    // R84 — the other way a protection ends. A protection frozen against the photo that
    // is current now, and then a native Undo that removes exactly that appearance: the
    // host releases the protection, and the person is told so by the same region.
    await expect(protect).toBeEnabled();
    await protect.click();
    await expect(section.getByAltText(PROTECTED_AREA_COPY.referenceAlt)).toHaveCount(1);
    // Holding a protection again clears the previous transition rather than leaving a
    // stale "released" beside a live constraint.
    await expect(protectionAnnouncement(host)).toHaveText('');
    await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
    await expect(protectionAnnouncement(host)).toHaveText(PROTECTED_AREA_COPY.released);
    await expect(section.getByAltText(PROTECTED_AREA_COPY.referenceAlt)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(2);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(second));

    // Two Keeps, two reversible native commands, exact frames in both directions.
    await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(local));
    expect((await cpCanvasArtifact(page, testInfo, 'cp-protection-undo-local')).hash).toBe(localCanvas.hash);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(source));
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(2);
    expect((await cpCanvasArtifact(page, testInfo, 'cp-protection-redo-second')).hash).toBe(secondCanvas.hash);

    await attachCpEvidence(testInfo, 'protection-journey.json',
      JSON.stringify({ source, local, second, pixels, localHash: localCanvas.hash, secondHash: secondCanvas.hash }), 'application/json');
    errors.assertClean();
  });
}
