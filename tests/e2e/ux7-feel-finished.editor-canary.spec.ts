/**
 * UI round 7 — "feel finished" (`.codex/ux7-20260915-feel-finished.md`).
 *
 * The round's rule: *a control must be able to show the thing it exists to show —
 * its own value, its own sentence, its own reason — once, whole, and clear of
 * whatever floats over it.*
 *
 * Everything here is the half of that rule that only a real browser can decide,
 * and that ten lanes' jsdom suites structurally cannot:
 *
 *  - **Geometry.** Four widgets float over one canvas corner from four private
 *    constants (G8, G20). Whether they overlap is arithmetic over laid-out
 *    rects — a class string is not evidence, and the phone overlap the tour
 *    measured (`overlap:true`, Jobs 285–363 × 638–682 against the strip at
 *    298–356 × 640–683) was invisible in every unit test.
 *  - **Focus across a lazily mounted dialog.** Initial focus and focus restore
 *    after Escape (G16) run through Radix's own focus machinery and a real
 *    rAF; jsdom neither mounts the lazy chunk nor races the frame.
 *  - **Text metrics.** "Can this field show its value?" is `clientWidth` minus
 *    padding against the width the font actually draws (G1, G2). The unit
 *    width-budget receipt (`NumberInput.widthBudget.contract.test.ts`) models
 *    that arithmetic; this measures it.
 *  - **The accessible name a speech-input user says.** Read from Chromium's own
 *    accessibility tree over CDP, not from Playwright's locator engine, so the
 *    three Actual size controls are checked the way the platform exposes them
 *    (floating-chrome-3, cross-lane contradiction 3).
 *
 * Waits ride real signals only: readiness polls sit on quiet ground before the
 * heavy action, every corner rect comes from ONE in-page snapshot resampled
 * until it stops moving (the editor's chrome mounts in lazy chunks, so
 * `#canvas-workspace` is measurably still resizing when `openLayeredSample`
 * returns — read at 52 x 38 on one run against its settled 1096 x 760 on the
 * next, from byte-identical test code), and the transient toast is sampled by a
 * `MutationObserver` armed BEFORE the open, because a retrying matcher cannot
 * sample a sentence that expires.
 */
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  collectBrowserErrors,
  expectHitTarget,
  getStatus,
  libraryApi,
  openColorPanelMore,
  openFreshEditor,
  openLayeredSample,
} from './helpers';
import { LAYER_FIND_TOOLS_COPY } from '@/ui/panels/layerFindTools';
import { LAYER_MOVE_COPY } from '@/ui/panels/layerMoveCopy';
import { cropActionStripCopy } from '@/ui/canvas/overlay/cropActionStripCopy';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
import { createCropDocument } from './crop-fixtures';

interface Box {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface NamedBox {
  box: Box;
  name: string;
}

/** One in-page snapshot of the canvas's bottom-right stack, all four seats. */
interface CornerSnapshot {
  bar: Box | null;
  barClientHeight: number;
  barControls: { height: number; name: string; width: number }[];
  bell: Box | null;
  launcher: Box | null;
  strip: Box | null;
  workspace: Box | null;
}

/** WCAG 2.5.8 / the product's own `min-h-11 min-w-11` coarse-pointer floor. */
const TOUCH_TARGET_FLOOR = 44;

/**
 * The canvas view bar is one row of ~28px controls (44px on a coarse pointer)
 * inside `p-1`. Anything at or above this is the wrap the round removed: the bar
 * grew upward into the bell's seat and swallowed Compare at phone width.
 */
const ONE_ROW_CEILING = 60;

/** Consecutive identical frames before a laid-out box counts as settled. */
const STABLE_LAYOUT_SAMPLES = 2;

function fmt(box: Box | null): string {
  if (!box) {
    return 'absent';
  }

  return `${Math.round(box.x).toString()},${Math.round(box.y).toString()} ${Math.round(box.width).toString()}x${Math.round(box.height).toString()}`;
}

function overlapArea(first: Box, second: Box): number {
  const width = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
  const height = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);

  return width > 0 && height > 0 ? width * height : 0;
}

/** Shared edges are not an overlap; one painted pixel in common is. */
function expectDisjoint(first: NamedBox, second: NamedBox): void {
  expect(
    overlapArea(first.box, second.box),
    `${first.name} (${fmt(first.box)}) overlaps ${second.name} (${fmt(second.box)})`,
  ).toBe(0);
}

function required(box: Box | null, what: string): Box {
  if (!box) {
    throw new Error(`${what} is not mounted.`);
  }

  return box;
}

async function boxOf(locator: Locator, what: string): Promise<Box> {
  await expect(locator, `${what} is displayed`).toBeVisible();
  const box = await locator.boundingBox();

  if (!box) {
    throw new Error(`${what} has no bounding box.`);
  }

  return { height: box.height, width: box.width, x: box.x, y: box.y };
}

/** The lowest, widest piece of the canvas's bottom chrome, and the first seat. */
function canvasViewBar(page: Page): Locator {
  return page.locator('[data-canvas-bottom-controls="true"]');
}

/** Second seat. Mounted only once something has been announced. */
function notificationBell(page: Page): Locator {
  return page.getByRole('button', { name: /^Recent notifications,/ });
}

/** Third seat. `[data-…]` rather than its name, which counts live jobs. */
function jobsLauncher(page: Page): Locator {
  return page.locator('[data-automation-jobs-launcher="true"]');
}

/**
 * Fourth seat, in whichever disclosure state it is in: the expanded section or
 * the collapsed pill. NOT the placement wrapper, which is a full-width
 * `pointer-events-none` flex box and would overlap everything by construction.
 */
function contextualStrip(page: Page): Locator {
  return page.locator('[data-contextual-action-bar="true"], [data-contextual-action-bar-collapsed="true"]');
}

function readCorner(page: Page): Promise<CornerSnapshot> {
  return page.evaluate(() => {
    const boxOfElement = (element: Element): Box => {
      const rect = element.getBoundingClientRect();
      return { height: rect.height, width: rect.width, x: rect.x, y: rect.y };
    };
    const find = (selector: string): Box | null => {
      const element = document.querySelector(selector);
      return element === null ? null : boxOfElement(element);
    };
    const bar = document.querySelector('[data-canvas-bottom-controls="true"]');

    return {
      bar: bar === null ? null : boxOfElement(bar),
      barClientHeight: bar?.clientHeight ?? 0,
      // `[role="button"]` as well as `<button>`: a refused control in this
      // product is a focusable span carrying the same box, and it has to meet
      // the same floor.
      barControls: [...(bar?.querySelectorAll('button, [role="button"]') ?? [])].map((control) => {
        const rect = control.getBoundingClientRect();
        return {
          height: rect.height,
          name: control.getAttribute('aria-label') ?? control.textContent ?? '(unnamed)',
          width: rect.width,
        };
      }),
      bell: find('button[aria-label^="Recent notifications,"]'),
      launcher: find('[data-automation-jobs-launcher="true"]'),
      strip: find('[data-contextual-action-bar="true"], [data-contextual-action-bar-collapsed="true"]'),
      workspace: find('#canvas-workspace'),
    };
  });
}

/**
 * The canvas corner, resampled across real animation frames until two
 * consecutive reads are identical.
 *
 * This is the shape `canvasArtifact` already uses for the WebGL surface, for
 * the same reason: `settleRender` proves the DOM is quiet, but the editor's
 * chrome arrives in lazy chunks, so the grid that gives `#canvas-workspace` its
 * area can still resolve a frame or two after `openLayeredSample` returns. A
 * single `boundingBox()` call there is a coin toss, and a geometry case built
 * on one fails — or passes — for reasons that have nothing to do with the
 * product.
 */
async function settledCorner(page: Page): Promise<{ frames: number; snapshot: CornerSnapshot }> {
  // The tool rail, the options bar, the dock and the status bar all arrive in
  // ONE lazy chunk behind `Suspense fallback={null}` (AppShell.tsx:134-146), and
  // until it resolves the stage grid gives `#canvas-workspace` no area at all —
  // measured at 52 x 38, with the canvas element sized to match. That state is
  // *stable*, so resampling alone would settle on it and measure a corner that
  // does not exist yet. The options bar's own `data-document-state` is the
  // product's published fact that the chrome has landed; gate on it first.
  // Three of them publish it — the tool rail, the options bar and the status
  // bar — and they all come out of that one chunk, so the first is proof.
  await expect(
    page.locator('[data-document-state="ready"]').first(),
    'the editor chrome chunk has resolved',
  ).toBeVisible();
  let previous = JSON.stringify(await readCorner(page));
  let identical = 0;
  let frames = 0;

  await expect
    .poll(
      async () => {
        await page.evaluate(() => new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => { resolve(); });
        }));
        const current = JSON.stringify(await readCorner(page));
        identical = current === previous ? identical + 1 : 0;
        previous = current;
        frames += 1;
        return identical;
      },
      { message: 'the canvas corner never stopped moving' },
    )
    .toBeGreaterThanOrEqual(STABLE_LAYOUT_SAMPLES);

  return { frames, snapshot: JSON.parse(previous) as CornerSnapshot };
}

/**
 * What a control has left for its own value, and what that value actually draws
 * at the font the browser resolved for it.
 *
 * `clientWidth` is the border box minus borders and scrollbars, so the padding
 * comes off here; the probe span copies the resolved font properties rather
 * than the `font` shorthand, which Chromium leaves empty once
 * `font-variant-numeric` is set (every `.numeric` field in this product).
 */
async function valueFit(field: Locator): Promise<{ inner: number; text: number; value: string }> {
  return field.evaluate((element) => {
    const input = element as HTMLInputElement;
    const style = window.getComputedStyle(input);
    const inner = input.clientWidth
      - Number.parseFloat(style.paddingLeft)
      - Number.parseFloat(style.paddingRight);
    const probe = document.createElement('span');
    probe.textContent = input.value;
    probe.style.position = 'absolute';
    probe.style.left = '-9999px';
    probe.style.top = '0';
    probe.style.visibility = 'hidden';
    probe.style.whiteSpace = 'pre';
    probe.style.fontFamily = style.fontFamily;
    probe.style.fontSize = style.fontSize;
    probe.style.fontStyle = style.fontStyle;
    probe.style.fontWeight = style.fontWeight;
    probe.style.letterSpacing = style.letterSpacing;
    probe.style.fontVariantNumeric = style.fontVariantNumeric;
    document.body.append(probe);
    const text = probe.getBoundingClientRect().width;
    probe.remove();

    return { inner, text, value: input.value };
  });
}

function expectValueFits(
  what: string,
  fit: { inner: number; text: number; value: string },
): void {
  expect(
    fit.inner,
    `${what} has ${fit.inner.toString()}px of inner width for "${fit.value}", which draws ${fit.text.toString()}px`,
  ).toBeGreaterThanOrEqual(fit.text);
}

/**
 * What a real press at the control's own centre would hit. A centre outside the
 * layout viewport has no hit target at all, so `null` is the worst answer here,
 * not the best one (cp-ui's `reachOf`, same reasoning).
 */
async function reachOf(locator: Locator): Promise<string> {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) {
      return 'outside the viewport';
    }

    const target = document.elementFromPoint(x, y);

    if (!target) {
      return 'outside the viewport';
    }

    return target === element || element.contains(target) ? 'reachable' : 'covered by other chrome';
  });
}

/** Opens a menu from the menu bar, on quiet ground, with a real hit test first. */
async function openMenu(page: Page, menu: string): Promise<Locator> {
  const trigger = page.getByRole('button', { exact: true, name: menu });
  await expectHitTarget(trigger);
  await trigger.click();
  // The open menu, NOT the trigger's own `aria-expanded`: Radix portals the
  // content and marks the rest of the app `aria-hidden`, so while the menu is
  // open the trigger has left the accessibility tree and no role query can
  // reach it (the same trap eight legacy specs hit through a dialog). The
  // trigger returns to the tree once the menu closes, which is where the focus
  // restore below reads it.
  await expect(page.locator('[data-radix-menu-content]').first()).toBeVisible();

  return trigger;
}

test.describe('UX7 at 1440 x 900 on a fine pointer', () => {
  test.use({ viewport: { height: 900, width: 1440 } });

  test('the canvas corner seats the view bar, the bell, the Jobs launcher and the suggestion strip without a collision', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    expect(
      await page.evaluate(() => window.matchMedia('(pointer: fine)').matches),
      'this case is the fine-pointer tier',
    ).toBe(true);
    await expect(notificationBell(page)).toBeVisible();
    await expect(jobsLauncher(page)).toBeVisible();
    await expect(contextualStrip(page)).toBeVisible();

    const { frames, snapshot } = await settledCorner(page);
    const bar = required(snapshot.bar, 'the canvas view bar');
    const bell = required(snapshot.bell, 'the notification bell');
    const launcher = required(snapshot.launcher, 'the Jobs launcher');
    const strip = required(snapshot.strip, 'the contextual action strip');

    // The round's measured corner, printed so the evidence record carries rects.
    console.log('UX7_GEOMETRY ' + JSON.stringify({
      bell: fmt(bell),
      frames,
      launcher: fmt(launcher),
      strip: fmt(strip),
      viewBar: fmt(bar),
      viewport: '1440x900 fine',
      workspace: fmt(snapshot.workspace),
    }));

    expect(
      snapshot.barClientHeight,
      'the canvas view bar must stay ONE row — wrapping is what grew it into the bell',
    ).toBeLessThan(ONE_ROW_CEILING);
    expectDisjoint({ box: bell, name: 'the notification bell' }, { box: bar, name: 'the canvas view bar' });
    expectDisjoint({ box: launcher, name: 'the Jobs launcher' }, { box: bar, name: 'the canvas view bar' });
    expectDisjoint({ box: strip, name: 'the contextual action strip' }, { box: launcher, name: 'the Jobs launcher' });
    browserErrors.assertClean();
  });

  test('the first toast is as wide as its sentence and sits clear of the picture', async ({ page }) => {
    // On the two-core Linux runner every animation frame after the open
    // carries a SwiftShader composite of the freshly opened sample: CI run
    // 35181774551 cut this journey at 121 s, and 35194179133 at 360 s with
    // `test.slow()` — the measurement then counted frames, and sixty of them
    // cost more than the whole ceiling. It now spends frames only on the two
    // that must agree; the ceiling stays raised for the composites those carry.
    test.slow();
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);

    // The COLD open cannot be measured on the runner, so it is paid first and
    // the toast is measured on a WARM open of the same sample. CI run
    // 35208424979's trace: the click lands at 2.40 s, `showToast('Opened
    // layered sample project')` arms its 4.2 s dismiss timer at ~2.5 s
    // (`src/ui/canvas/CanvasView.tsx`, `notificationAutoDismissDelay`), and the
    // first SwiftShader composite then holds the main thread until 23.7 s —
    // no screencast frame, console line or action between 2.62 s and 23.70 s.
    // The lazy `NotificationCenter.tsx` chunk is only requested at 23.68 s (the
    // network trace), by which time the dismiss timer is 17 s overdue: it runs
    // before the chunk commits, so `[data-canvas-toast-stack]` never enters the
    // DOM (no DOM snapshot in the trace has it; the 24.32 s frame shows the bell
    // and no card) and the observer below waited the whole 360 s ceiling. A
    // warm open finds the chunk resident and the programs compiled, so the
    // toast outlives the composite that follows it. The first toast expiring
    // is awaited as a DOM signal so the stack the observer finds holds only the
    // measured card.
    await openLayeredSample(page);
    await expect(
      page.locator('[data-canvas-toast-stack="true"]'),
      'the cold open\'s toast has expired',
    ).toHaveCount(0);
    await libraryApi(page).runEditorCommand('editor.window.project-hub');
    await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');

    // Armed on quiet ground, BEFORE the open: a success toast lives 4.2s, so a
    // retrying matcher is racing an expiry rather than waiting for a signal.
    // The card's own `getAnimations()` promises say when its slide-up has
    // finished; the editor's lazy chrome is then awaited as a DOM signal (its
    // `data-document-state="ready"` landing, observed rather than polled per
    // frame); and only then are the rects resampled until two consecutive
    // frames agree — the chrome is still mounting around the toast that
    // announces it, and the stage gives the workspace no area before it lands.
    const toastGeometry = page.evaluate(() => new Promise<{
      canvas: Box | null;
      card: Box;
      centreCoveredByToast: boolean;
      stack: Box;
    } | null>((resolve, reject) => {
      const workspace = document.getElementById('canvas-workspace');
      const noticeSeat = document.querySelector('[data-editor-notice-seat]');

      if (!workspace || !noticeSeat) {
        reject(new Error('The canvas workspace and notice seat must be mounted.'));
        return;
      }

      const rectOf = (element: Element): Box => {
        const rect = element.getBoundingClientRect();
        return { height: rect.height, width: rect.width, x: rect.x, y: rect.y };
      };
      const observer = new MutationObserver(() => {
        const stack = noticeSeat.querySelector('[data-canvas-toast-stack="true"]');
        const card = stack?.querySelector('[role="alert"] > *, [role="status"] > *') ?? null;

        if (!stack || !(card instanceof HTMLElement)) {
          return;
        }

        observer.disconnect();
        void (async () => {
          await Promise.allSettled(card.getAnimations().map((animation) => animation.finished));

          // The editor's lazy chrome, as a signal rather than a frame budget:
          // before it lands the stage gives the workspace no area, and a
          // *stable* collapsed canvas would otherwise be measured as if it
          // were the picture. Observing the attribute costs no frames while
          // the chunk resolves; the frames below are the only ones spent.
          const chromeReadySelector = '[data-document-state="ready"]';
          await new Promise<void>((ready) => {
            if (document.querySelector(chromeReadySelector) !== null) {
              ready();
              return;
            }
            const chrome = new MutationObserver(() => {
              if (document.querySelector(chromeReadySelector) !== null) {
                chrome.disconnect();
                ready();
              }
            });
            chrome.observe(document.documentElement, {
              attributeFilter: ['data-document-state'],
              attributes: true,
              childList: true,
              subtree: true,
            });
          });

          const canvas = workspace.querySelector('canvas[data-effect-comparison-active]');
          const sample = (): string => JSON.stringify([
            rectOf(card),
            rectOf(noticeSeat),
            canvas === null ? null : rectOf(canvas),
          ]);
          let previous = sample();
          let identical = 0;

          // Quiet ground: the rects agree across two consecutive frames. No
          // frame count bounds this — the test's own ceiling does — because a
          // frame here is a composite whose cost is the machine's, not the
          // measurement's. The card's expiry is named rather than measured:
          // a detached card has a zero rect, which is stable and meaningless.
          while (identical < 2) {
            await new Promise<void>((next) => {
              window.requestAnimationFrame(() => { next(); });
            });
            if (!card.isConnected) {
              reject(new Error('The toast expired before the workspace geometry settled.'));
              return;
            }
            const current = sample();
            identical = current === previous ? identical + 1 : 0;
            previous = current;
          }

          const centre = canvas === null
            ? null
            : (() => {
                const rect = canvas.getBoundingClientRect();
                return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
              })();

          resolve({
            canvas: canvas === null ? null : rectOf(canvas),
            card: rectOf(card),
            centreCoveredByToast: centre !== null && stack.contains(centre),
            stack: rectOf(noticeSeat),
          });
        })();
      });

      observer.observe(noticeSeat, { childList: true, subtree: true });
    }));

    await openLayeredSample(page);
    const toast = await toastGeometry;

    if (!toast) {
      throw new Error('The open never published a toast.');
    }

    // The round's measured toast, printed so the evidence record carries rects.
    console.log('UX7_TOAST ' + JSON.stringify({
      canvas: fmt(toast.canvas),
      card: fmt(toast.card),
      stack: fmt(toast.stack),
    }));

    const canvas = required(toast.canvas, 'the main canvas');
    expect(canvas.width, `the canvas had not finished laying out (${fmt(canvas)})`).toBeGreaterThan(500);
    expect(
      toast.card.width,
      `the toast card (${fmt(toast.card)}) must shrink-wrap its sentence inside the stack (${fmt(toast.stack)}), not stretch to a slab`,
    ).toBeLessThan(toast.stack.width);
    expect(toast.centreCoveredByToast, 'the toast must not cover the centre of the picture').toBe(false);
    expect(
      toast.card.y + toast.card.height,
      `the toast card (${fmt(toast.card)}) must sit above the canvas (${fmt(canvas)})`,
    ).toBeLessThanOrEqual(canvas.y);
    browserErrors.assertClean();
  });

  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    test(`notices leave all eight crop handles reachable at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(() => {
        Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
      });
      await openFreshEditor(page);
      await createCropDocument(page, 600, 400, 'White');
      await page.getByRole('button', { name: 'Crop tool, shortcut C', exact: true }).click();
      const workspace = page.locator('#canvas-workspace');
      const beforeSave = await workspace.boundingBox();
      const viewBeforeSave = (await getStatus(page)).viewport;
      await page.getByRole('button', { name: 'File', exact: true }).click();
      const downloaded = page.waitForEvent('download', { timeout: 15_000 });
      await page.getByRole('menuitem', { name: /^Save Project(?! As)/ }).click();
      await downloaded;
      const toast = page.getByRole('button', { name: /^Dismiss notification: Sent .* to your browser downloads/u });
      await expect(toast).toBeVisible();
      expect(await workspace.boundingBox()).toEqual(beforeSave);
      expect((await getStatus(page)).viewport).toEqual(viewBeforeSave);

      await page.getByRole('button', { name: toolOptionsBarCopy.cropStartCanvas, exact: true }).click();
      const crop = page.getByRole('group', { name: cropActionStripCopy.preview, exact: true });
      const height = crop.getByRole('spinbutton', { name: cropActionStripCopy.height, exact: true });
      await height.fill('220');
      await height.press('Tab');
      await expect(height).toHaveValue('220');
      // Put the top edge under the former toast band while leaving space for the crop controls below.
      await page.evaluate(async () => {
        const { useEditorStore } = await import('/src/state/editorStore.ts');
        useEditorStore.getState().setViewport({ panY: 28 });
      });
      const before = await workspace.boundingBox();
      const beforeView = (await getStatus(page)).viewport;

      await page.evaluate(async () => {
        const { markServiceWorkerUpdateReady } = await import('/src/lib/platform/swUpdate.ts');
        markServiceWorkerUpdateReady(() => undefined);
      });
      const later = page.getByRole('button', { name: 'Later: dismiss update notice' });
      await expect(later).toBeInViewport();
      await expect(toast).toBeInViewport();

      const handles = await workspace.evaluate((element, view) => {
        const box = element.getBoundingClientRect();
        return [[0, 0], [300, 0], [600, 0], [0, 110], [600, 110], [0, 220], [300, 220], [600, 220]].map(([x, y]) => {
          const screen = { x: box.left + view.panX + x! * view.zoom, y: box.top + view.panY + y! * view.zoom };
          const target = document.elementFromPoint(screen.x, screen.y);
          return {
            ...screen,
            reachable: target === element || (target?.parentElement === element && target.hasAttribute('data-canvas-tool-surface')),
          };
        });
      }, beforeView);
      expect(handles.map(handle => handle.reachable)).toEqual(Array<boolean>(8).fill(true));
      expect(await workspace.boundingBox()).toEqual(before);
      expect((await getStatus(page)).viewport).toEqual(beforeView);

      const top = handles[1]!;
      await page.mouse.move(top.x, top.y);
      await expect(workspace).toHaveClass(/\bcursor-crop-ns\b/);
      await page.mouse.down();
      await page.mouse.move(top.x, top.y + 14, { steps: 3 });
      await page.mouse.up();
      await expect.poll(async () => Number(await height.inputValue())).toBeLessThan(220);
      await toast.press('Enter');
      await expect(toast).toHaveCount(0);
      expect(await workspace.boundingBox()).toEqual(before);
      await crop.getByRole('button', { name: cropActionStripCopy.cancel, exact: true }).click();
      await page.getByRole('button', { name: 'Move tool, shortcut V', exact: true }).click();
      const history = (await getStatus(page)).history;
      await later.press('ArrowUp');
      expect((await getStatus(page)).history).toEqual(history);
      await later.press('Enter');
      await expect(later).toHaveCount(0);
    });
  }

  test('the Layers footer fits the dock, and the row meta stops repeating the stripe', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    await settledCorner(page);

    const addLayer = page.getByRole('button', { exact: true, name: 'Add raster layer' });
    await expect(addLayer).toBeVisible();
    const footer = page.locator('div.sticky.bottom-0').filter({ has: addLayer });
    const footerButtons = footer.getByRole('button');
    // UX10 C3 moved the Move Layer launcher from a full-width button into this
    // toolbar as an eighth icon, keeping its name; the slicing check below is the
    // one that matters, and it now has to hold with that extra icon.
    await expect(
      footerButtons,
      'the footer is eight icon buttons: add, group, mask, duplicate, delete, move down, move up, Move Layer',
    ).toHaveCount(8);
    await expect(footer.getByRole('button', { exact: true, name: LAYER_MOVE_COPY.title })).toHaveCount(1);

    const last = await boxOf(footerButtons.last(), 'the last Layers footer button');
    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    expect(
      last.x + last.width,
      `the last footer button (${fmt(last)}) is sliced by the dock edge`,
    ).toBeLessThanOrEqual(viewport?.width ?? 0);

    // layers-panel-3: the 4px stripe beside the row already says "Red", and it
    // says it to assistive technology as `Color label Red`. The one 10px meta
    // line must not spend itself repeating the word.
    const grade = page.getByRole('treegrid', { name: 'Layers' })
      .getByRole('row', { name: /Cinematic grade/ });
    await expect(grade).toBeVisible();
    const meta = grade.locator('div[class*="text-[10px]"]');
    await expect(meta).toHaveCount(1);
    const metaText = (await meta.innerText()).trim();
    expect(metaText, 'the row meta still says what is unusual about the layer').toContain('Adjustment');
    expect(metaText, 'the row meta must not repeat the colour label the stripe draws').not.toMatch(/red/i);
    await expect(
      grade.getByLabel('Color label Red'),
      'the stripe still names the colour for assistive technology',
    ).toHaveCount(1);

    // layers-panel-1 cut the ninth footer button; its name must be gone, not
    // merely hidden behind the dock edge.
    await expect(page.getByRole('button', { name: /^Move layer .+ to top$/ })).toHaveCount(0);
    browserErrors.assertClean();
  });

  test('the Move tool position fields and the Color channels can print their own values', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    await settledCorner(page);
    expect((await getStatus(page)).activeLayer?.name).toBe('Editable headline text');

    const move = page.getByRole('button', { name: /^Move tool/ });
    await expectHitTarget(move);
    await move.click();
    await expect.poll(async () => (await getStatus(page)).activeTool).toBe('move');

    const positionX = page.getByRole('spinbutton', { exact: true, name: 'Set X position for Editable headline text' });
    const positionY = page.getByRole('spinbutton', { exact: true, name: 'Set Y position for Editable headline text' });
    await expect(positionX).toBeVisible();
    await expect(positionY).toBeVisible();
    const xFit = await valueFit(positionX);
    const yFit = await valueFit(positionY);

    // The measured field widths, printed for the evidence record.
    console.log('UX7_FIELDS ' + JSON.stringify({ positionX: xFit, positionY: yFit }));

    expectValueFits('Position X', xFit);
    expectValueFits('Position Y', yFit);

    const colorTab = page.locator('[data-essential-panel-tab="color"]');
    await expectHitTarget(colorTab);
    await colorTab.click();
    const hex = page.locator('#color-panel-active-hex');
    await expect(hex).toBeVisible();
    await hex.fill('#F2F2F4');
    await hex.press('Enter');
    // UX10 E1: in Essentials the RGB fields sit inside the Color panel's one More disclosure.
    await openColorPanelMore(page);

    const channels = [
      { label: 'Foreground red channel', value: '242' },
      { label: 'Foreground green channel', value: '242' },
      { label: 'Foreground blue channel', value: '244' },
    ];

    for (const channel of channels) {
      const field = page.getByRole('spinbutton', { exact: true, name: channel.label });
      await expect(field).toHaveValue(channel.value);
      const fit = await valueFit(field);
      // The measured field widths, printed for the evidence record.
      console.log('UX7_FIELDS ' + JSON.stringify({ [channel.label]: fit }));
      expectValueFits(channel.label, fit);
    }

    browserErrors.assertClean();
  });

  test('all three Actual size controls answer to the percentage they print, read from Chromium own accessibility tree', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    await settledCorner(page);

    // The canvas view bar's copy is an overlay INSIDE the canvas section, which
    // takes pointer capture: a real hit test is the only thing that proves the
    // control is operable there (blind-spot catalog 1).
    await expectHitTarget(canvasViewBar(page).getByRole('button', { name: /^Actual size/ }));

    await page.getByRole('button', { exact: true, name: 'Switch to Pro workspace. Current workspace: Essentials.' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
    const navigatorHeader = page.getByRole('button', { name: /^Expand Navigator panel/ });

    if (await navigatorHeader.count() > 0) {
      await expectHitTarget(navigatorHeader);
      await navigatorHeader.click();
    }

    await expect(page.getByRole('button', { name: /^Collapse Navigator panel/ })).toBeVisible();

    const zoomTool = page.getByRole('button', { name: /^Zoom tool/ });
    await expectHitTarget(zoomTool);
    await zoomTool.click();
    await expect.poll(async () => (await getStatus(page)).activeTool).toBe('zoom');

    // Read the names the platform exposes, not the ones Playwright computes:
    // Label in Name (WCAG 2.5.3) is about what a speech-input user can say, and
    // the accessibility tree is where that lives.
    const cdp = await page.context().newCDPSession(page);

    try {
      const tree = await cdp.send('Accessibility.getFullAXTree');
      const names = tree.nodes
        .filter((node) => node.ignored !== true && node.role?.value === 'button')
        .map((node) => (typeof node.name?.value === 'string' ? node.name.value : ''))
        .filter((name) => /actual size/i.test(name));

      // The three names, printed for the evidence record.
      console.log('UX7_AX_NAMES ' + JSON.stringify(names));

      expect(
        names.filter((name) => name !== 'Actual size, 100%'),
        'every Actual size control carries the percentage it prints',
      ).toEqual([]);
      expect(names, 'the canvas bar, the Navigator and the options bar all mount one').toHaveLength(3);
    } finally {
      await cdp.detach();
    }

    browserErrors.assertClean();
  });

  test('Preferences, Keyboard Shortcuts and Open Recent open on a useful control and hand focus back to their menu', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    await settledCorner(page);

    // --- Preferences, from Edit. Focus lands in the first section, not on the
    // close button, so the first Enter no longer dismisses the dialog (G16).
    const editMenu = await openMenu(page, 'Edit');
    await page.getByRole('menuitem', { name: /^Preferences…/ }).click();
    const preferences = page.getByRole('dialog', { exact: true, name: 'Preferences' });
    await expect(preferences).toBeVisible();
    await expect(preferences.getByRole('button', { exact: true, name: 'Close Preferences dialog' })).not.toBeFocused();
    await expect(
      preferences.locator('section[aria-labelledby="preferences-experience-heading"]'),
      'Preferences opens on its Workspace experience section',
    ).toBeFocused();
    await preferences.press('Escape');
    await expect(preferences).toBeHidden();
    await expect(editMenu, 'Escape returns focus to the menu that opened the dialog').toBeFocused();

    // --- Keyboard Shortcuts, from Help. The row prints its own chord, and a
    // menu item's accessible name is its text, so this is a prefix match.
    const helpMenu = await openMenu(page, 'Help');
    await page.getByRole('menuitem', { name: /^Keyboard Shortcuts/ }).click();
    const shortcuts = page.getByRole('dialog', { exact: true, name: 'Keyboard Shortcuts' });
    await expect(shortcuts).toBeVisible();
    await expect(shortcuts.getByRole('button', { exact: true, name: 'Close Keyboard Shortcuts dialog' })).not.toBeFocused();
    await expect(
      shortcuts.getByRole('searchbox', { exact: true, name: 'Search keyboard shortcuts' }),
      'the sheet opens on its search field',
    ).toBeFocused();
    await shortcuts.press('Escape');
    await expect(shortcuts).toBeHidden();
    await expect(helpMenu).toBeFocused();

    // --- Open Recent, from File. On a fresh profile the MRU is empty — opening
    // the sample records no recent file (`rememberRecentFile` is called by the
    // real file and export paths only) — so the dialog's first useful control
    // is the footer's Open…, the one action left, which is what `initialFocusRef` selects.
    const fileMenu = await openMenu(page, 'File');
    await page.getByRole('menuitem', { name: /^Open Recent…/ }).click();
    const recent = page.getByRole('dialog', { exact: true, name: 'Open Recent' });
    await expect(recent).toBeVisible();
    await expect(recent.getByRole('button', { exact: true, name: 'Close Open Recent dialog' })).not.toBeFocused();
    const recentSearch = recent.getByRole('searchbox', { exact: true, name: 'Search recent files' });
    const firstUseful = await recentSearch.count() > 0
      ? recentSearch
      : recent.getByRole('button', { exact: true, name: 'Open…' });
    await expect(firstUseful, 'Open Recent opens on its first useful control').toBeFocused();
    await recent.press('Escape');
    await expect(recent).toBeHidden();
    await expect(fileMenu).toBeFocused();

    // --- Export for Web is the carry-forward: it mounts lazily, and after
    // Escape it may still land on the canvas workspace. The contract asserted
    // here is only that focus is not dropped on the floor.
    await openMenu(page, 'File');
    await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
    const exportDialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title });
    await expect(exportDialog).toBeVisible();
    await exportDialog.press('Escape');
    await expect(exportDialog).toBeHidden();
    const landed = await page.evaluate(() => {
      const active = document.activeElement;
      return {
        id: active instanceof HTMLElement ? active.id : '',
        label: active instanceof HTMLElement ? active.getAttribute('aria-label') ?? '' : '',
        tag: active?.tagName ?? 'NONE',
      };
    });
    // Where the lazily mounted dialog actually lands, for the record.
    console.log('UX7_EXPORT_FOCUS ' + JSON.stringify(landed));
    expect(landed.tag, `Export for Web dropped focus on ${JSON.stringify(landed)}`).not.toBe('BODY');
    browserErrors.assertClean();
  });
});

test.describe('UX7 at 375 x 812 with real touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 812, width: 375 } });

  test('the Jobs launcher and the suggestion strip no longer share the phone corner', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    expect(
      await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches),
      'this case is the coarse-pointer tier',
    ).toBe(true);
    await expect(jobsLauncher(page)).toBeVisible();
    await expect(contextualStrip(page)).toBeVisible();

    const { frames, snapshot } = await settledCorner(page);
    const bar = required(snapshot.bar, 'the canvas view bar');
    const launcher = required(snapshot.launcher, 'the Jobs launcher');
    const strip = required(snapshot.strip, 'the contextual action strip');

    // The phone corner the tour measured as overlapping, for the record.
    console.log('UX7_GEOMETRY ' + JSON.stringify({
      frames,
      launcher: fmt(launcher),
      strip: fmt(strip),
      viewBar: fmt(bar),
      viewport: '375x812 touch',
      workspace: fmt(snapshot.workspace),
    }));

    expect(
      snapshot.barClientHeight,
      'the canvas view bar must stay ONE row and scroll instead of wrapping',
    ).toBeLessThan(ONE_ROW_CEILING);
    expectDisjoint({ box: launcher, name: 'the Jobs launcher' }, { box: strip, name: 'the contextual action strip' });
    browserErrors.assertClean();
  });

});

test.describe('UX7 at 1024 x 768 with a coarse pointer', () => {
  // A touch tablet at a desktop width: `hasTouch` alone makes `(pointer: coarse)`
  // true while the Essentials dock keeps its tab strip, which a 375 px phone
  // replaces with a sheet — the round's tour measured this context separately,
  // and the Layers tab these cases press does not exist at phone width.
  test.use({ hasTouch: true, viewport: { height: 768, width: 1024 } });

  test('the tablet corner clears the bell, and every control it stacks meets the touch floor', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    expect(
      await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches),
      'this case is the coarse-pointer tier at desktop width',
    ).toBe(true);
    await expect(notificationBell(page)).toBeVisible();
    await expect(contextualStrip(page)).toBeVisible();

    const { frames, snapshot } = await settledCorner(page);
    const bell = required(snapshot.bell, 'the notification bell');
    const strip = required(snapshot.strip, 'the contextual action strip');

    // The tablet collision the tour measured, for the record.
    console.log('UX7_GEOMETRY ' + JSON.stringify({
      bell: fmt(bell),
      controls: snapshot.barControls.length,
      frames,
      strip: fmt(strip),
      viewBar: fmt(snapshot.bar),
      viewport: '1024x768 coarse',
    }));

    expectDisjoint({ box: bell, name: 'the notification bell' }, { box: strip, name: 'the contextual action strip' });
    expect(bell.width, `the bell (${fmt(bell)}) meets the coarse floor`).toBeGreaterThanOrEqual(TOUCH_TARGET_FLOOR);
    expect(bell.height, `the bell (${fmt(bell)}) meets the coarse floor`).toBeGreaterThanOrEqual(TOUCH_TARGET_FLOOR);
    expect(snapshot.barControls.length, 'the view bar still carries its controls').toBeGreaterThan(5);

    for (const control of snapshot.barControls) {
      expect(control.width, `${control.name} is ${control.width.toString()}px wide`).toBeGreaterThanOrEqual(TOUCH_TARGET_FLOOR);
      expect(control.height, `${control.name} is ${control.height.toString()}px tall`).toBeGreaterThanOrEqual(TOUCH_TARGET_FLOOR);
    }

    browserErrors.assertClean();
  });

  test('the Layers search fills a 44px frame and the Layer menu reaches its Selected Layers commands', async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await openLayeredSample(page);
    await settledCorner(page);

    const layersTab = page.locator('[data-essential-panel-tab="layers"]');
    await expectHitTarget(layersTab);
    await layersTab.click();

    // UX10 C1: the seven-layer sample keeps search behind Find Layers. That
    // control is now the first thing a coarse pointer presses, so it meets the
    // same floor; revealing the tools focuses the search box.
    const findLayers = page.getByRole('button', { exact: true, name: LAYER_FIND_TOOLS_COPY.reveal });
    await expectHitTarget(findLayers);
    const findLayersHeight = (await findLayers.boundingBox())?.height ?? 0;
    expect(findLayersHeight, `Find Layers is ${findLayersHeight.toString()}px tall on a coarse pointer`).toBeGreaterThanOrEqual(TOUCH_TARGET_FLOOR);
    await findLayers.click();

    // The frame is the control: the field fills it, and a press anywhere in the
    // box focuses the input. Measuring the input alone would report the 20px
    // strip the round removed from inside a 28px frame (layers-panel-9).
    const search = page.getByRole('searchbox', { exact: true, name: 'Search layers' });
    await expect(search).toBeFocused();
    const frameHeight = await search.evaluate((element) => element.closest('label')?.getBoundingClientRect().height ?? 0);
    expect(
      frameHeight,
      `the Search layers frame is ${frameHeight.toString()}px on a coarse pointer`,
    ).toBeGreaterThanOrEqual(TOUCH_TARGET_FLOOR);

    // Cross-lane hunt 1: R7-A gave every disabled row a second line while R7-F
    // moved six commands into a submenu. Either half alone can leave the Layer
    // menu taller than the viewport with no painted scroll affordance.
    await openMenu(page, 'Layer');
    const submenu = page.getByRole('menuitem', { exact: true, name: 'Selected Layers' });
    await expect(submenu).toBeVisible();
    await submenu.click();

    const selectedLayerCommands = [
      /^Duplicate Selected Layers\b/,
      /^Delete Selected Layers\b/,
      /^Hide Selected Layers\b/,
      /^Lock Selected Layers\b/,
      /^Merge Selected as HDR \(Exposure Fusion\)/,
      /^Focus Stack Selected Layers\b/,
    ];

    for (const name of selectedLayerCommands) {
      const item = page.getByRole('menuitem', { name });
      await expect(item, `${name.source} is in the Selected Layers submenu`).toHaveCount(1);
      expect(await reachOf(item), `${name.source} is reachable`).toBe('reachable');
    }

    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    browserErrors.assertClean();
  });
});
