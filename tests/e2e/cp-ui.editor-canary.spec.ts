import { expect, test, type Locator, type Page } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

/**
 * CP1 §3 and §12: Ask has to stay operable across the shell's real breakpoints
 * without rebuilding itself, because a remount would take the unsent words with
 * it. 200% browser zoom is emulated the way the browser implements it — CSS
 * pixels double, so the layout viewport halves; 1440 × 1000 at 200% zoom is a
 * 720 × 500 layout viewport.
 */
const LAYOUTS = [
  { height: 1000, label: '1440 x 1000 suite desktop', width: 1440 },
  { height: 900, label: '1440 x 900 laptop', width: 1440 },
  { height: 900, label: '900 narrow breakpoint', width: 900 },
  { height: 500, label: '1440 at 200% browser zoom', width: 720 },
  { height: 812, label: '375 phone', width: 375 },
  { height: 720, label: '320 reflow floor', width: 320 },
] as const;

/** WCAG 2.5.8 / the project's own `min-h-11 min-w-11` control floor. */
const TARGET_FLOOR = 44;

type Reach = 'reachable' | 'below the viewport' | 'covered by other chrome';

/**
 * What a real press at the control's own centre would actually hit. A centre
 * outside the layout viewport has no hit target at all, so `elementFromPoint`
 * returning null is the WORST outcome here, not the best one.
 */
async function reachOf(locator: Locator): Promise<Reach> {
  return locator.evaluate(element => {
    const box = element.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return 'below the viewport' as const;
    const target = document.elementFromPoint(x, y);
    if (!target) return 'below the viewport' as const;
    return target === element || element.contains(target) ? 'reachable' as const : 'covered by other chrome' as const;
  });
}

/**
 * Today's measured truth, asserted exactly.
 *
 * Every Ask control is now reachable at every size. Two defects this canary
 * found are repaired here and each row above is the proof of one of them: the
 * app-wide fixed Jobs button used to cover the send control at both laptop
 * heights (it now yields the lower-right corner while the Ask column holds it),
 * and the composer row used to fall below the layout viewport once the shell
 * was short (the frame now pins the decision and the composer and lets only the
 * header give room back). `toEqual` is the point: a repair goes red here and
 * says so, and so does a new regression at any other size.
 *
 * `jobs` is the launcher itself, pinned so the escape above cannot be "solved"
 * by putting it somewhere a person cannot press. Inside the narrow sheet it is
 * legitimately covered: below the 899 px agent breakpoint Ask is an
 * `aria-modal` sheet and everything behind it is meant to be out of reach.
 */
const EXPECTED_REACH: Readonly<Record<string, Readonly<Record<string, Reach>>>> = {
  '1440 x 1000 suite desktop': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', send: 'reachable' },
  '1440 x 900 laptop': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', send: 'reachable' },
  '900 narrow breakpoint': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', send: 'reachable' },
  '1440 at 200% browser zoom': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', send: 'reachable' },
  '375 phone': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', send: 'reachable' },
  '320 reflow floor': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', send: 'reachable' },
};

/**
 * Where the app-wide Jobs launcher sits RELATIVE TO ASK, which is the rule the
 * launcher's escape actually states. Centre reachability alone cannot state it:
 * once the composer stopped overflowing the column, the send control's centre
 * moved clear of the launcher by a couple of pixels, and a two-pixel gap is not
 * a rule — the next line of composer copy closes it. Behind the narrow modal
 * sheet an overlap is correct: everything behind an `aria-modal` surface is
 * meant to be out of reach.
 */
type LauncherBand = 'clear of the Ask column' | 'behind the modal sheet' | 'over the Ask column';

async function launcherBandOf(page: Page, jobs: Locator, host: Locator): Promise<LauncherBand> {
  const launcher = await jobs.boundingBox();
  const column = await host.boundingBox();
  expect(launcher, 'the Jobs launcher should have a layout box').not.toBeNull();
  expect(column, 'the Ask host should have a layout box').not.toBeNull();
  const overlaps = launcher!.x < column!.x + column!.width && column!.x < launcher!.x + launcher!.width
    && launcher!.y < column!.y + column!.height && column!.y < launcher!.y + launcher!.height;
  if (!overlaps) return 'clear of the Ask column';
  return await page.locator('[data-agent-workspace-sheet="open"]').count() > 0
    ? 'behind the modal sheet'
    : 'over the Ask column';
}

async function expectTargetFloor(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  expect(box, `${label} should have a layout box`).not.toBeNull();
  expect(Math.round(box!.width), `${label} width`).toBeGreaterThanOrEqual(TARGET_FLOOR);
  expect(Math.round(box!.height), `${label} height`).toBeGreaterThanOrEqual(TARGET_FLOOR);
}

/** Pinned exactly, for the same reason the reach table is. */
const EXPECTED_LAUNCHER_BAND: Readonly<Record<string, LauncherBand>> = {
  '1440 x 1000 suite desktop': 'clear of the Ask column',
  '1440 x 900 laptop': 'clear of the Ask column',
  '900 narrow breakpoint': 'clear of the Ask column',
  '1440 at 200% browser zoom': 'behind the modal sheet',
  '375 phone': 'behind the modal sheet',
  '320 reflow floor': 'behind the modal sheet',
};

async function expectWithinViewportWidth(page: Page, locator: Locator, label: string) {
  const viewport = page.viewportSize();
  const box = await locator.boundingBox();
  expect(box, `${label} should have a layout box`).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.x, `${label} should not start left of the viewport`).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, `${label} should not run past the viewport`).toBeLessThanOrEqual(viewport!.width + 1);
}

test('CP18 public Ask stays operable and mounted across breakpoints and 200% zoom', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 responsive Ask');
  const host = await openPublicAsk(page);
  const composer = host.locator('[data-ask-composer="true"]');
  // App-wide, outside the Ask host on purpose: it is the chrome that used to
  // land on Ask's submit, so it is measured beside the controls it can cover.
  const jobs = page.locator('[data-automation-jobs-launcher="true"]');
  const node = await composer.elementHandle();

  // A checked draft puts the one review seat on screen, so every layout below is
  // measured with the composer AND that seat competing for space.
  await submitPublicAsk(page, 'Make it warmer');
  expect(await readCcDocument(page)).toEqual(original);
  await composer.fill('Keep these words across every width');

  const geometry: Record<string, unknown>[] = [];
  const reach: Record<string, Record<string, Reach>> = {};
  const launcherBand: Record<string, LauncherBand> = {};
  for (const layout of LAYOUTS) {
    await page.setViewportSize({ height: layout.height, width: layout.width });
    // The composer is the same DOM node at every width: a remount here would
    // silently discard the unsent words with it.
    await expect(composer).toBeVisible();
    expect(await composer.evaluate((element, prior) => element === prior, node), `${layout.label} composer identity`).toBe(true);
    await expect(composer).toHaveValue('Keep these words across every width');

    const send = host.locator('form button[type="submit"]');
    const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
    // Exactly one review seat — never a second copy competing with the first.
    await expect(host.locator('[data-ask-decision]')).toHaveCount(1);
    await expect(keep).toHaveCount(1);

    reach[layout.label] = {
      composer: await reachOf(composer), jobs: await reachOf(jobs), keep: await reachOf(keep), send: await reachOf(send),
    };
    await expectTargetFloor(send, `${layout.label} send`);
    await expectTargetFloor(keep, `${layout.label} keep`);
    await expectTargetFloor(jobs, `${layout.label} jobs launcher`);
    launcherBand[layout.label] = await launcherBandOf(page, jobs, host);
    await expectWithinViewportWidth(page, composer, `${layout.label} composer`);
    await expectWithinViewportWidth(page, keep, `${layout.label} keep`);

    geometry.push({
      composer: await composer.boundingBox(), jobs: await jobs.boundingBox(), keep: await keep.boundingBox(),
      label: layout.label, send: await send.boundingBox(), viewport: page.viewportSize(),
    });
    await attachCpEvidence(testInfo, `cp-ui-${layout.label.replace(/[^a-z0-9]+/gi, '-')}.png`, await page.screenshot(), 'image/png');
  }
  expect(reach).toEqual(EXPECTED_REACH);
  expect(launcherBand).toEqual(EXPECTED_LAUNCHER_BAND);

  // Nothing about resizing the window may publish, and the words survive the
  // whole sweep back at the starting width.
  await page.setViewportSize({ height: 1000, width: 1440 });
  expect(await readCcDocument(page)).toEqual(original);
  await expect(composer).toHaveValue('Keep these words across every width');
  expect(await composer.evaluate((element, prior) => element === prior, node)).toBe(true);
  await attachCpEvidence(testInfo, 'cp-ui-breakpoint-geometry.json', JSON.stringify({ geometry, launcherBand, reach }), 'application/json');
  await node?.dispose();
  errors.assertClean();
});
