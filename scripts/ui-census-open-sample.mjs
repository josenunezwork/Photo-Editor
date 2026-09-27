/** The document can report seven layers before its tab transaction leaves the Hub. */
export async function openSampleAndWaitForEditor(page, settle) {
  await page.waitForFunction(() => Boolean(window.gimpshopAutomation));
  const started = Date.now();
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await page.waitForFunction(() => {
    try {
      return window.gimpshopAutomation.getStatus().structure.layerCount === 7;
    } catch {
      return false;
    }
  });
  await page.locator('#project-hub').waitFor({ state: 'detached', timeout: 30_000 });
  await page.locator('#editor-tool-rail').waitFor({ state: 'visible', timeout: 30_000 });
  if (page.viewportSize()?.width >= 1024) {
    await page.locator('#editor-panel-dock [role="tablist"] [role="tab"]').first()
      .waitFor({ state: 'visible', timeout: 30_000 });
    await page.getByRole('button', { name: 'Edit', exact: true }).first()
      .waitFor({ state: 'visible', timeout: 30_000 });
  } else {
    await page.locator('[data-narrow-panel-sheet-trigger="true"]').first()
      .waitFor({ state: 'visible', timeout: 30_000 });
  }
  await settle(page);
  return Date.now() - started;
}
