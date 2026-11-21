import { expect, test, type Locator, type Page } from '@playwright/test';
import { ASK_COPY, ASK_STARTERS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { askCanvasStatus, attachCpEvidence, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, expectHitTarget, getStatus, openFreshEditor } from './helpers';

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
  // The column side of CP1 §3's height rule, and the guard on its upper edge: a desktop
  // 60 px above the 640 px short-viewport threshold still stages the canvas beside the
  // column. Raising that threshold would take these rows' canvas away and say so here.
  // R94 — these two are the mid-band: above the sheet threshold, at or below the
  // compaction one, so the workspace keeps its column AND compacts its chrome. 660 is
  // where Show Editor Panels was `covered by other chrome` before R94.
  { height: 660, label: '1440 x 660 mid-band', width: 1440 },
  { height: 700, label: '1440 x 700 mid-band', width: 1440 },
  { height: 640, label: '1440 x 640 exact sheet edge', width: 1440 },
  { height: 641, label: '1440 x 641 exact column edge', width: 1440 },
  { height: 800, label: '1440 x 800 compact regression', width: 1440 },
  { height: 820, label: '1440 x 820 exact compact edge', width: 1440 },
  { height: 821, label: '1440 x 821 exact full-chrome edge', width: 1440 },
  { height: 801, label: '1440 x 801 Ask header regression', width: 1440 },
  // The upper edge of the mid-band: 20 px above `ASK_SHORT_CHROME_MAX_HEIGHT`, where
  // nothing compacts and the full 248 px header has to fit on its own. Moving that
  // threshold has to come here and say what it did.
  { height: 840, label: '1440 x 840 above the compaction threshold', width: 1440 },
  // The sheet side. Full desktop width on a shell only 500 px tall: wide enough for the
  // column and too short to hold it, which is where the header used to hide the
  // involvement selector, the view switcher and Show Editor Panels behind its own scroll.
  { height: 500, label: '1440 x 500 short desktop', width: 1440 },
  { height: 812, label: '375 phone', width: 375 },
  { height: 720, label: '320 reflow floor', width: 320 },
] as const;

/** WCAG 2.5.8 / the project's own `min-h-11 min-w-11` control floor. */
const TARGET_FLOOR = 44;

type Reach = 'reachable' | 'below the viewport' | 'covered by other chrome';

/**
 * Whether the header band shows its own controls or hides them behind its own
 * scrollbar. `shrink` on that band is what keeps the composer on screen, so a
 * scrolling header is not a crash — it is the header quietly withdrawing the
 * involvement selector, the Context/Activity switcher and Show Editor Panels.
 */
type HeaderBand = 'fits' | 'scrolls';

async function headerBandOf(host: Locator): Promise<HeaderBand> {
  return host.locator('[data-ask-header-band="true"]').evaluate(element =>
    element.scrollHeight <= element.clientHeight + 1 ? 'fits' as const : 'scrolls' as const);
}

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
 * `options` is Ask's More Options summary. Since UX10 A1 the Context/Activity
 * switcher lives inside that one disclosure before and after a request, so the
 * summary is the step a person takes to reach it; the switcher itself is
 * measured with the disclosure open in `EXPECTED_OPTIONS_REACH` below.
 *
 * `jobs` is the launcher itself, pinned so the escape above cannot be "solved"
 * by putting it somewhere a person cannot press. Inside the sheet it is
 * legitimately covered: a viewport that fails either axis of
 * `agentWorkspaceUsesSheet` — below the 899 px agent breakpoint, or at or below
 * the 640 px short-viewport height — makes Ask an `aria-modal` sheet, and
 * everything behind it is meant to be out of reach. That is why 1440 × 500's
 * `jobs` moved from `reachable` to `covered by other chrome` with R72: the
 * launcher did not move, the surface in front of it did.
 */
const EXPECTED_REACH: Readonly<Record<string, Readonly<Record<string, Reach>>>> = {
  '1440 x 1000 suite desktop': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 900 laptop': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '900 narrow breakpoint': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 at 200% browser zoom': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 660 mid-band': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 700 mid-band': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 640 exact sheet edge': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 641 exact column edge': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 800 compact regression': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 820 exact compact edge': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 821 exact full-chrome edge': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 801 Ask header regression': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 840 above the compaction threshold': { composer: 'reachable', jobs: 'reachable', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '1440 x 500 short desktop': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '375 phone': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
  '320 reflow floor': { composer: 'reachable', jobs: 'covered by other chrome', keep: 'reachable', panels: 'reachable', options: 'reachable', send: 'reachable' },
};

/**
 * UX10 A1: the shared Context/Activity switcher is one step away, inside More
 * Options. Measured with that disclosure open at every layout, so the one step
 * provably lands on a pressable switcher rather than on a band that scrolls it
 * out of reach. Pinned exactly for the same reason the reach table is.
 */
const EXPECTED_OPTIONS_REACH: Readonly<Record<string, Reach>> = Object.fromEntries(
  LAYOUTS.map(layout => [layout.label, 'reachable' as const]),
);

/**
 * R40 and R72, pinned exactly for the same reason the reach table is, and pinned
 * honestly.
 *
 * Before the compacted chrome, BOTH 500 px-tall layouts scrolled their headers, and at
 * 1440 × 500 the shared switcher and Show Editor Panels were `covered by other chrome`
 * — measured 2026-09-07, header 178/212 at 720 × 500 and 70/212 at 1440 × 500. The
 * compaction repaired the 200% zoom row outright (160/160, down from 212 intrinsic,
 * after identity, scope and the photo name became one block) and left 1440 × 500 at
 * 132 px of band against a 167 px header: the involvement selector, deliberately last
 * in the header, was what the band gave back.
 *
 * R72 closes that 35 px the way CP1 §3 §Desktop names — "first reduce the panel toward
 * its minimum, then use sheet presentation when layout cannot satisfy that constraint"
 * — by asking the question about height too. Measured in the column at 1440 px wide on
 * 2026-09-07: 640 px of viewport height holds the header with 105 px of body slack,
 * 540 px holds it with 5 px, 520 px is 15 px short (152/167) and 500 px is 35 px short
 * (132/167). The threshold is the 640 px the chrome already compacts at rather than
 * that 535 px cliff, because the cliff is the cliff for a 101 px Keep card and the
 * compacted decision band is capped at 40% of the surface. At or below it the shell
 * presents the sheet, whose full layout height fits the same header at 160/160.
 *
 * R94 closes the band above that threshold, which no row had ever covered. Swept in the
 * column at 1440 px wide on 2026-09-07 with one Keep card on screen, before the fix
 * (client/scroll of the header band): 660 → 133/248, 700 → 173/248, 720 → 193/248,
 * 740 → 213/248, 760 → 233/248, 780 → 248/248. The band grows 1:1 with the viewport, so
 * the UNCOMPACTED header first fits at 775 — and 641 to 774 is a column the chrome was
 * never compacted for, because all three compaction rules were keyed to the 640 px sheet
 * threshold. At 660 that was not merely a scrolling band: **Show Editor Panels**, the
 * only escape back to the manual dock without ending the assignment, measured
 * `covered by other chrome`.
 *
 * The rules now key to `ASK_SHORT_CHROME_MAX_HEIGHT` (820 after Ask) instead, a threshold separate
 * from the sheet's 640, which does not move — a 1440 × 700 laptop becoming a modal sheet
 * is a much larger product change than this defect asks for. So 660 and 700 are columns
 * with compacted chrome and a header that `fits`, and 840 is the row above the new
 * threshold that proves the uncompacted header still fits on its own. A change to either
 * threshold has to come here and say what it did. The new Ask shell row
 * left only 229/248 px at 801; the 820/821 edge rows now guard its extended
 * compaction, and 801 remains an explicit no-scroll regression case.
 */
const EXPECTED_HEADER: Readonly<Record<string, HeaderBand>> = {
  '1440 x 1000 suite desktop': 'fits',
  '1440 x 900 laptop': 'fits',
  '900 narrow breakpoint': 'fits',
  '1440 at 200% browser zoom': 'fits',
  '1440 x 660 mid-band': 'fits',
  '1440 x 700 mid-band': 'fits',
  '1440 x 640 exact sheet edge': 'fits',
  '1440 x 641 exact column edge': 'fits',
  '1440 x 800 compact regression': 'fits',
  '1440 x 820 exact compact edge': 'fits',
  '1440 x 821 exact full-chrome edge': 'fits',
  '1440 x 801 Ask header regression': 'fits',
  '1440 x 840 above the compaction threshold': 'fits',
  '1440 x 500 short desktop': 'fits',
  '375 phone': 'fits',
  '320 reflow floor': 'fits',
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
  '1440 x 660 mid-band': 'clear of the Ask column',
  '1440 x 700 mid-band': 'clear of the Ask column',
  '1440 x 640 exact sheet edge': 'behind the modal sheet',
  '1440 x 641 exact column edge': 'clear of the Ask column',
  '1440 x 800 compact regression': 'clear of the Ask column',
  '1440 x 820 exact compact edge': 'clear of the Ask column',
  '1440 x 821 exact full-chrome edge': 'clear of the Ask column',
  '1440 x 801 Ask header regression': 'clear of the Ask column',
  '1440 x 840 above the compaction threshold': 'clear of the Ask column',
  // R72 — the launcher did not move here; Ask did. A short desktop is a sheet now, and
  // the launcher is behind it exactly as it is at every other sheet size.
  '1440 x 500 short desktop': 'behind the modal sheet',
  '375 phone': 'behind the modal sheet',
  '320 reflow floor': 'behind the modal sheet',
};

/**
 * R97 — **View Photo** asks whatever is in front of the canvas to step back, and the
 * shell computes that peek for its sheet and manual presentations only. Beside the
 * column the photo is already staged next to Ask, the request reaches nothing, and a
 * focusable control that does nothing is worse than no control: so the escape is
 * offered exactly on the rows that are a sheet, which are the same rows whose Jobs
 * launcher sits `behind the modal sheet` above. Pinned per row for the same reason
 * the reach table is — a change to either threshold has to come here and say what it
 * did to this control.
 */
type ViewPhoto = 'offered' | 'not offered';

const EXPECTED_VIEW_PHOTO: Readonly<Record<string, ViewPhoto>> = {
  '1440 x 1000 suite desktop': 'not offered',
  '1440 x 900 laptop': 'not offered',
  '900 narrow breakpoint': 'not offered',
  '1440 at 200% browser zoom': 'offered',
  '1440 x 660 mid-band': 'not offered',
  '1440 x 700 mid-band': 'not offered',
  '1440 x 640 exact sheet edge': 'offered',
  '1440 x 641 exact column edge': 'not offered',
  '1440 x 800 compact regression': 'not offered',
  '1440 x 820 exact compact edge': 'not offered',
  '1440 x 821 exact full-chrome edge': 'not offered',
  '1440 x 801 Ask header regression': 'not offered',
  '1440 x 840 above the compaction threshold': 'not offered',
  '1440 x 500 short desktop': 'offered',
  '375 phone': 'offered',
  '320 reflow floor': 'offered',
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
  const headerBand: Record<string, HeaderBand> = {};
  const viewPhoto: Record<string, ViewPhoto> = {};
  const optionsReach: Record<string, Reach> = {};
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

    // R40's own controls: the manual-panels escape and the step to the shared
    // Context/Activity switcher (More Options, UX10 A1) are measured beside Keep and
    // send, because the compacted chrome is only an improvement if they stay pressable.
    const options = host.locator('details[data-ask-header-options="true"] > summary');
    const switcher = host.getByRole('button', { name: ASK_COPY.context, exact: true });
    const panels = host.locator('[data-ask-editor-panels="true"]');
    const close = host.getByRole('button', { name: ASK_COPY.close, exact: true });
    expect(await reachOf(close), `${layout.label} close Ask`).toBe('reachable');
    await expectTargetFloor(close, `${layout.label} close Ask`);
    // After a request the switcher is not on the first screen; the closed disclosure holds it.
    await expect(switcher, `${layout.label} switcher waits inside More Options`).toHaveCount(0);
    reach[layout.label] = {
      composer: await reachOf(composer), jobs: await reachOf(jobs), keep: await reachOf(keep),
      options: await reachOf(options), panels: await reachOf(panels), send: await reachOf(send),
    };
    await expectTargetFloor(send, `${layout.label} send`);
    await expectTargetFloor(keep, `${layout.label} keep`);
    await expectTargetFloor(jobs, `${layout.label} jobs launcher`);
    await expectTargetFloor(panels, `${layout.label} show editor panels`);
    await expectTargetFloor(options, `${layout.label} more options`);
    launcherBand[layout.label] = await launcherBandOf(page, jobs, host);
    headerBand[layout.label] = await headerBandOf(host);
    // Counted, not reached: the question here is whether the escape is offered at all.
    // Where it is, it is measured against the same target floor as the escape beside it.
    const viewPhotoControl = host.getByRole('button', { exact: true, name: ASK_COPY.viewPhoto });
    const viewPhotoCount = await viewPhotoControl.count();
    viewPhoto[layout.label] = viewPhotoCount > 0 ? 'offered' : 'not offered';
    if (viewPhotoCount > 0) await expectTargetFloor(viewPhotoControl, `${layout.label} view photo`);
    await expectWithinViewportWidth(page, composer, `${layout.label} composer`);
    await expectWithinViewportWidth(page, keep, `${layout.label} keep`);

    // One step: open More Options, measure the switcher where it now lives, close it again
    // so the next layout starts from the same first screen. Opening it remounts nothing.
    await options.click();
    await expect(switcher).toBeVisible();
    optionsReach[layout.label] = await reachOf(switcher);
    await expectTargetFloor(switcher, `${layout.label} view switcher`);
    await options.click();
    await expect(switcher).toHaveCount(0);

    geometry.push({
      composer: await composer.boundingBox(), jobs: await jobs.boundingBox(), keep: await keep.boundingBox(),
      label: layout.label, send: await send.boundingBox(), viewport: page.viewportSize(),
      header: await host.locator('[data-ask-header-band="true"]').evaluate(element =>
        ({ clientHeight: element.clientHeight, scrollHeight: element.scrollHeight })),
    });
    await attachCpEvidence(testInfo, `cp-ui-${layout.label.replace(/[^a-z0-9]+/gi, '-')}.png`, await page.screenshot(), 'image/png');
  }
  // Attached before the pinned comparisons so a red table still ships its measurements.
  await attachCpEvidence(testInfo, 'cp-ui-breakpoint-geometry.json',
    JSON.stringify({ geometry, headerBand, launcherBand, optionsReach, reach, viewPhoto }), 'application/json');
  expect(reach).toEqual(EXPECTED_REACH);
  expect(optionsReach).toEqual(EXPECTED_OPTIONS_REACH);
  expect(headerBand).toEqual(EXPECTED_HEADER);
  expect(launcherBand).toEqual(EXPECTED_LAUNCHER_BAND);
  expect(viewPhoto).toEqual(EXPECTED_VIEW_PHOTO);

  // Nothing about resizing the window may publish, and the words survive the
  // whole sweep back at the starting width.
  await page.setViewportSize({ height: 1000, width: 1440 });
  expect(await readCcDocument(page)).toEqual(original);
  await expect(composer).toHaveValue('Keep these words across every width');
  expect(await composer.evaluate((element, prior) => element === prior, node)).toBe(true);
  await node?.dispose();
  errors.assertClean();
});


/** The canvas's own bottom chrome, whose lift is the avoidance inset's only visible effect. */
async function canvasBottomLift(page: Page): Promise<number | null> {
  const box = await page.locator('[data-canvas-bottom-controls="true"]').boundingBox();
  const viewport = page.viewportSize();
  // Null rather than a throw: `expect.poll` retries a mismatched value and
  // gives up instantly on a thrown one, and a viewport change is exactly when
  // the box is briefly unavailable.
  return box && viewport ? Math.round(viewport.height - (box.y + box.height)) : null;
}

/** The contextual Next strip the editor shows over the canvas. */
function nextStrip(page: Page): Locator {
  return page.locator('[data-contextual-action-bar="true"]');
}

/**
 * D3-1, D9-1, D3-3 and D3-2 meet on one surface: the card Ask portals over the
 * canvas once the editor panels are shown, and the corner it shares with the
 * zoom bar, the notification bell and the Jobs launcher.
 *
 * Reached by **Show Editor Panels**, the header's one escape. It leaves the
 * assignment live and shows the editor panels; it never calls `closeWorkspace`.
 *
 * UX10 F1: the card stands on the canvas only while Ask needs the person (a
 * refusal or decision, running or paused work, a save in progress, a changed
 * photo, a draft on screen), and while it does it takes the contextual Next
 * strip's place. Idle, there is no card and no bordered box: the Next strip keeps
 * its seat and the top-bar Ask entry is the way back. Both halves are pinned.
 */
test('the Ask canvas card shows only when Ask needs the person, states the truth and yields the canvas corner', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await page.setViewportSize({ height: 720, width: 1279 });
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'UX3 canvas strip truthfulness');

  // D3-2, on quiet ground before Ask exists: the launcher sits INSIDE the
  // editor stage, so it can reach neither the panel dock nor the status bar.
  // `#canvas-workspace` is the stage's own box, which is the boundary the
  // published gutters subtract — measured against it rather than against any
  // dock's markup, which other lanes own.
  const jobs = page.locator('[data-automation-jobs-launcher="true"]');
  await expectHitTarget(jobs);
  const stage = await page.locator('#canvas-workspace').boundingBox();
  const launcher = await jobs.boundingBox();
  expect(stage, 'the canvas stage should have a layout box').not.toBeNull();
  expect(launcher, 'the Jobs launcher should have a layout box').not.toBeNull();
  expect(Math.round(launcher!.x + launcher!.width),
    'the launcher should end inside the canvas stage, clear of the dock').toBeLessThanOrEqual(Math.round(stage!.x + stage!.width) + 1);
  expect(Math.round(launcher!.y + launcher!.height),
    'the launcher should end above the status bar').toBeLessThanOrEqual(Math.round(stage!.y + stage!.height) + 1);

  const restingLift = await canvasBottomLift(page);
  expect(restingLift, 'the canvas bottom controls should have a layout box').not.toBeNull();
  const host = await openPublicAsk(page);
  const showPanels = host.locator('[data-ask-editor-panels="true"]');
  const topBarAsk = page.locator('[data-agent-run-topbar-shortcut]');
  const card = askCanvasStatus(page);

  // Idle Ask (a photo open, nothing asked): no card, the Next strip in its seat,
  // and the top bar's Ask entry as the way back.
  await showPanels.click();
  await expectHitTarget(topBarAsk);
  await expect(nextStrip(page)).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(await canvasBottomLift(page), 'nothing lifts the zoom bar for a card that is not there').toBe(restingLift);
  await expectHitTarget(jobs);
  await attachCpEvidence(testInfo, 'ux10-idle-no-card-1279.png', await page.screenshot(), 'image/png');

  // A draft on screen is something to show the person: the card appears and takes the strip's place.
  await topBarAsk.click();
  await submitPublicAsk(page, 'Make it warmer');
  await showPanels.click();
  await expect(card).toBeVisible();
  await expect(nextStrip(page)).toBeHidden();

  // D3-1 — the card says what is on screen. D9-1 — nothing is running, so
  // nothing is offered to stop. The way back into Ask is never withheld.
  await expect(card.getByRole('status')).toHaveText(ASK_COPY.checkedDraft);
  await expect(card).not.toContainText(ASK_COPY.noSource);
  await expect(card.getByRole('button', { exact: true, name: ASK_COPY.stop })).toHaveCount(0);
  await expectHitTarget(card.getByRole('button', { exact: true, name: ASK_COPY.openAsk }));

  const noticeSeat = page.locator('[data-editor-notice-seat]');
  const assertStatusAboveCanvas = async () => {
    await expect(noticeSeat.locator('[data-ask-canvas-status]')).toBeInViewport();
    const canvas = await page.locator('#canvas-workspace').boundingBox();
    const status = await card.boundingBox();
    expect(status!.y + status!.height).toBeLessThanOrEqual(canvas!.y);
  };
  await assertStatusAboveCanvas();
  expect(await canvasBottomLift(page), 'the reserved status row must leave the zoom bar in place').toBe(restingLift);
  await expectHitTarget(jobs);
  await attachCpEvidence(testInfo, 'ux3-strip-1279.png', await page.screenshot(), 'image/png');

  await page.evaluate(async () => {
    const { markServiceWorkerUpdateReady } = await import('/src/lib/platform/swUpdate.ts');
    markServiceWorkerUpdateReady(() => undefined);
  });
  await page.setViewportSize({ height: 812, width: 375 });
  await assertStatusAboveCanvas();
  await expectHitTarget(card.getByRole('button', { exact: true, name: ASK_COPY.openAsk }));
  await attachCpEvidence(testInfo, 'ux3-strip-375.png', await page.screenshot(), 'image/png');

  // Presentation only: the draft was never kept, so nothing touched the document.
  expect(await readCcDocument(page)).toEqual(original);
  errors.assertClean();
});

/**
 * ## Ask header-band measurements (archived 2026-09-16)
 *
 * The raw tables that set `ASK_SHORT_CHROME_MAX_HEIGHT`, moved out of
 * `AskWorkspaceFrame.tsx` where they sat beside the constant. This spec is the file
 * that re-measures them, so a re-measure belongs here and the constant's own comment
 * keeps only the rule.
 *
 * Chromium at 1440 px wide with one Keep card on screen, 2026-09-07 (header band
 * client/scroll):
 *
 *     660 -> 133/248   700 -> 173/248   720 -> 193/248   740 -> 213/248
 *     760 -> 233/248   780 -> 248/248   800 -> 248/248   820 -> 248/248
 *
 * The band grows 1:1 with the viewport, so the uncompacted 248 px header first fits at
 * 775 = 109 editor chrome + 248 header + 221 composer + 96 body floor + 101 Keep card.
 *
 * Re-measured after the public Ask shell gained its 44 px Ask entry row: at
 * 1440 × 801 the header band is 229/248 and scrolls, while 1440 × 820 restores the full
 * 248/248 band. Extending compaction through 820 keeps the full header out of that 19 px
 * overflow window without changing its controls, targets, or mount identity, and leaves
 * the common 812 px phone sheet on compact chrome, where spending a secondary meaning
 * line would otherwise reduce room for the composer.
 */


test('Ask opens with the panel rail and its panel button expands only the dock', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  await importCcFixture(page, 'Ask beside panels');
  const host = await openPublicAsk(page);
  const rail = page.locator('[data-ask-panel-rail]');
  await expect(rail).toBeVisible();
  const composer = host.locator('[data-ask-composer="true"]');
  await composer.fill('Keep these words');
  const show = host.getByRole('button', { name: ASK_COPY.showPanels, exact: true });
  await expect(show).toHaveAttribute('aria-pressed', 'false');
  await show.click();
  await expect(rail).toBeHidden();
  await expect(page.locator('#editor-panel-dock')).toBeVisible();
  await expect(host).toBeVisible();
  const hide = host.getByRole('button', { name: ASK_COPY.hidePanels, exact: true });
  await expect(hide).toHaveAttribute('aria-pressed', 'true');
  await hide.click();
  await expect(rail).toBeVisible();
  await expect(composer).toHaveValue('Keep these words');
});

test('Ask and the editor panels share a 1280 × 720 desktop with a usable canvas', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await importCcFixture(page, 'Ask shared desktop boundary');
  const host = await openPublicAsk(page);
  const dock = page.locator('#editor-panel-dock');
  await expect(host).toBeVisible();
  await expect(dock).toBeVisible();
  const canvas = (await page.locator('#canvas-workspace').boundingBox())!;
  expect(canvas.width).toBeGreaterThanOrEqual(560);
  await attachCpEvidence(testInfo, 'ask-shared-row-1280.png', await page.screenshot(), 'image/png');
});

for (const screen of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  for (const photo of [{ name: 'portrait', width: 800, height: 1200 }, { name: 'landscape', width: 1600, height: 1067 }, { name: 'square', width: 1000, height: 1000 }]) {
    for (const dock of [true, false]) {
      test(`the draft bar fits the canvas: ${screen.width} × ${screen.height}, ${photo.name}, dock ${dock}`, async ({ page }, testInfo) => {
        await page.setViewportSize(screen);
        const errors = collectBrowserErrors(page);
        await openFreshEditor(page);
        const bytes = await page.evaluate(async ({ width, height }) => {
          const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
          const context = canvas.getContext('2d')!;
          const sky = context.createLinearGradient(0, 0, 0, height);
          sky.addColorStop(0, '#548dc6'); sky.addColorStop(0.5, '#eacfa5'); sky.addColorStop(1, '#244932');
          context.fillStyle = sky; context.fillRect(0, 0, width, height);
          const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)));
          return Array.from(new Uint8Array(await blob.arrayBuffer()));
        }, photo);
        await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
          name: `${photo.name}.png`, mimeType: 'image/png', buffer: Buffer.from(bytes),
        });
        await expect.poll(async () => (await getStatus(page)).document?.width).toBe(photo.width);
        const host = await openPublicAsk(page);
        if (dock && await page.locator('[data-ask-panel-rail]').isVisible()) await host.getByRole('button', { name: ASK_COPY.showPanels, exact: true }).click();
        if (!dock && !await page.locator('[data-ask-panel-rail]').isVisible()) await host.getByRole('button', { name: ASK_COPY.hidePanels, exact: true }).click();
        if (dock) await expect(page.locator('#editor-panel-dock')).toBeVisible();
        else await expect(page.locator('[data-ask-panel-rail]')).toBeVisible();
        const settled = async () => {
          await expect.poll(() => page.evaluate(async () => {
            const { useEditorStore } = await import('/src/state/editorStore.ts');
            const { canvasFitInsets } = await import('/src/lib/shell/canvasFitInsets.ts');
            const state = useEditorStore.getState();
            const canvas = document.querySelector('#canvas-workspace')!.getBoundingClientRect();
            const bar = document.querySelector('[data-ask-draft-bar]');
            const seats = [...document.querySelectorAll('[data-contextual-action-bar], [data-contextual-action-bar-collapsed], [data-instant-effect-pill], [data-canvas-bottom-controls]')]
              .filter(element => element.getClientRects().length > 0).map(element => element.getBoundingClientRect());
            // Space is reserved only while a draft is on the photo; ordinary chrome never refits it.
            const expected = canvasFitInsets(canvas, bar ? [bar.getBoundingClientRect()] : [], bar ? seats : []);
            return (state.canvasSize.fitInsets?.top ?? 0) === expected.top && (state.canvasSize.fitInsets?.bottom ?? 0) === expected.bottom;
          })).toBe(true);
        };
        await settled();
        const before = await getStatus(page);
        // The starting row is chosen per photo (ADR 0126), so the request is typed rather than read from a tile that may not be shown.
        await host.locator('[data-ask-composer]').fill(ASK_STARTERS.find(starter => starter.id === 'warmer')!.text);
        await host.locator('form button[type="submit"]').click();
        const bar = page.locator('[data-ask-draft-bar="true"]');
        await expect(bar.locator('[data-ask-keep="bar"]')).toBeEnabled();
        await settled();
        const after = await getStatus(page);
        const canvas = (await page.locator('#canvas-workspace').boundingBox())!;
        const draft = (await bar.boundingBox())!;
        const image = { x: canvas.x + after.viewport.panX, y: canvas.y + after.viewport.panY,
          width: photo.width * after.viewport.zoom, height: photo.height * after.viewport.zoom };
        expect(draft.x).toBeGreaterThanOrEqual(canvas.x + 16);
        expect(draft.x + draft.width).toBeLessThanOrEqual(canvas.x + canvas.width - 16);
        expect(image.y).toBeGreaterThanOrEqual(draft.y + draft.height + 7);
        expect(image.y + image.height).toBeLessThanOrEqual(canvas.y + canvas.height - 50);
        expect(after.history).toEqual(before.history);
        expect(after.document).toEqual(before.document);
        await expect(page.locator('[data-canvas-bottom-controls] input')).toHaveValue(Math.round(after.viewport.zoom * 100).toString());
        await expectHitTarget(bar.locator('[data-ask-keep="bar"]'));
        await attachCpEvidence(testInfo, 'draft-bar-canvas-fit.json', JSON.stringify({ canvas, draft, image, before: before.viewport, after: after.viewport }), 'application/json');
        await attachCpEvidence(testInfo, 'draft-bar-canvas-fit.png', await page.screenshot(), 'image/png');
        await bar.getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
        await expect(bar).toBeHidden(); await settled();
        expect((await getStatus(page)).viewport).toEqual(before.viewport);
        if (screen.width === 1440 && photo.name === 'portrait' && dock) {
          await host.locator('[data-ask-composer]').fill('Make it warmer');
          await host.locator('form button[type="submit"]').click();
          await expect(bar.locator('[data-ask-keep="bar"]')).toBeEnabled(); await settled();
          await page.evaluate(async () => { const { useEditorStore } = await import('/src/state/editorStore.ts'); useEditorStore.getState().zoomTo(1.2); });
          const manual = (await getStatus(page)).viewport;
          await bar.getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
          await expect(bar).toBeHidden(); await settled();
          expect((await getStatus(page)).viewport).toEqual(manual);
        }
        expect((await getStatus(page)).history).toEqual(before.history);
        errors.assertClean();
      });
    }
  }
}
