import { PNG } from 'pngjs';
import { expect, test, type Page } from '@playwright/test';

import {
  HIGHLIGHT_CLIPPING_TRIGGER_BP,
  SHADOW_CLIPPING_TRIGGER_BP,
} from '@/lib/automation/agent/agentEditCritic';
import { AGENT_CRITIC_CALIBRATION_V1 } from '@/lib/automation/agent/review/agentCriticCalibrationV1';

import {
  collectBrowserErrors,
  getStatus,
  libraryApi,
  mainCanvas,
  openFreshEditor,
  settleRender,
} from './helpers';

/**
 * CR8 § 3.11 / north-star § 11.19 item 4 — the clipping critics' calibration
 * corpus, measured against real handle input.
 *
 * ## What this file is for
 * The shipped threshold tests prove implementation constants: given these two
 * numbers, this critic fires. They say nothing about whether the critic fires
 * when the physical event actually happened, which is the only question a
 * rollout decision can be made on. § 3.11 asks for a blinded corpus of real
 * slider moves with a false-negative rate at or under 2% and a false-positive
 * rate at or under 5% for the two clipping codes before any wider exposure is
 * considered. This spec is that corpus.
 *
 * ## What it does NOT do
 * It enables nothing. `AGENT_CRITIC_CALIBRATION_V1` stays exactly as it ships —
 * `nonClipping: 'bench-only'`, offers disabled — and this file asserts that,
 * because a calibration run that quietly widened what a build says is a
 * calibration run that has decided the thing it was measuring. Turning a
 * non-clipping voice on, or turning Guard offers on, remains a one-line owner
 * commit with these numbers as its evidence (§ 3.11 rollout items 2 and 3).
 *
 * ## The input is a hand on a handle, never a store call
 * Every trial is one `Shift+ArrowRight` / `Shift+ArrowLeft` on the shipped
 * Brightness slider in the effects inspector — real keyboard input through the
 * browser, on the same control a person uses, each press publishing its own
 * History command. Nothing here writes to a store, and nothing here is an
 * agent: no run is opened, no planner is asked, and no provider exists.
 *
 * ## The reference, and why it is not three human reviewers
 * § 3.11 asks for three blinded reviewers whose majority label becomes the
 * reference. For the two CLIPPING codes that ceremony would be measuring human
 * agreement about a question that is not a matter of opinion: § 3.11 rollout
 * item 1 says so itself — "a pixel is clipped or it is not — is the one class
 * whose synthetic boundary tests match the physical event". The reference here
 * is therefore an EXHAUSTIVE per-pixel count of the same frames, written
 * independently in this file from the definition of the encoded-signal
 * threshold rather than imported, so it is a second opinion rather than a
 * second call to the same function.
 *
 * That makes the corpus a measurement of the two things that CAN go wrong
 * between the physical event and the voice: the inspection's stride sampling,
 * and the trigger's rounding at the boundary. It is not a measurement of the
 * non-clipping codes, and this file deliberately calibrates none of them.
 *
 * ## Sessions, families, and where the numbers go
 * Three fixture families, each driven in its own browser page — § 3.11's "at
 * least three fixture families and two recorded browser sessions" — and every
 * trial is appended to one corpus that the last test scores, writes to
 * `test-results/` as JSON, and asserts against the approved targets.
 */

/** The corpus version this run records; bump it when a fixture changes. */
const CORPUS_VERSION = 'cr8-clipping-2026-09-05';

/** § 11.19 item 4's approved targets for the two clipping codes. */
const CLIPPING_FALSE_NEGATIVE_TARGET = 0.02;
const CLIPPING_FALSE_POSITIVE_TARGET = 0.05;

/** Where the corpus is written for the owner's rollout decision. */
const CORPUS_FILE = 'cr8-critic-calibration-corpus.json';

type ClippingCode = 'highlight-clipping-introduced' | 'shadow-clipping-introduced';

interface Trial {
  readonly family: string;
  readonly sessionId: string;
  readonly index: number;
  readonly direction: 'up' | 'down';
  /** What the critics said, from the shipped sampled inspection pair. */
  readonly critic: Readonly<Record<ClippingCode, boolean>>;
  /** What an exhaustive per-pixel count of the same two frames says. */
  readonly reference: Readonly<Record<ClippingCode, boolean>>;
  /** The reference deltas, in basis points of coverage weight. */
  readonly referenceDeltaBp: Readonly<Record<ClippingCode, number>>;
  /** The critic's own reported magnitudes, or null where it said nothing. */
  readonly criticMagnitudeBp: Readonly<Record<ClippingCode, number | null>>;
}

const CORPUS: Trial[] = [];

/**
 * One deterministic, opaque 1600 x 1000 fixture, drawn in the page.
 *
 * The size matters: the crop this file measures is the middle of the canvas
 * viewport, so the document has to fill it. A small image would leave the
 * checkerboard backdrop inside the crop and every reading would be about the
 * backdrop as much as the photograph.
 */
type FixtureFamily = 'linear-ramp' | 'banded-midtones' | 'warm-two-axis';

const FIXTURE_FAMILIES: readonly FixtureFamily[] = [
  'linear-ramp',
  'banded-midtones',
  'warm-two-axis',
];

async function openFixture(page: Page, family: FixtureFamily): Promise<void> {
  await openFreshEditor(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  await page.evaluate(async (kind: string) => {
    const api = (window as Window & {
      gimpshopAutomation?: {
        openImageDataUrl: (request: { dataUrl: string; name: string }) => Promise<unknown>;
      };
    }).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    const width = 1600;
    const height = 1000;
    const source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    const context = source.getContext('2d');
    if (!context) throw new Error('No 2D context for the calibration fixture.');
    const image = context.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const across = x / (width - 1);
        const down = y / (height - 1);
        let r = 0;
        let g = 0;
        let b = 0;
        if (kind === 'linear-ramp') {
          r = Math.round(across * 255);
          g = r;
          b = r;
        } else if (kind === 'banded-midtones') {
          // Three flat plateaus with soft shoulders: a tone curve moves whole
          // bands across the clip level at once.
          const band = Math.floor(across * 3);
          const base = band === 0 ? 64 : band === 1 ? 128 : 192;
          r = Math.max(0, Math.min(255, base + Math.round((down - 0.5) * 24)));
          g = r;
          b = r;
        } else {
          // Two axes and a warm cast, so the frames are not neutral grey and
          // the channels reach the ceiling at different moments.
          r = Math.round(Math.min(1, across * 0.8 + down * 0.45) * 255);
          g = Math.round(Math.min(1, across * 0.7 + down * 0.35) * 255);
          b = Math.round(Math.min(1, across * 0.5 + down * 0.25) * 255);
        }
        image.data[offset] = r;
        image.data[offset + 1] = g;
        image.data[offset + 2] = b;
        image.data[offset + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    await api.openImageDataUrl({
      dataUrl: source.toDataURL('image/png'),
      name: `cr8-calibration-${kind}.png`,
    });
  }, family);
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await settleRender(page);
}

/**
 * Adds the shipped Brightness-Contrast adjustment through the inspector, the
 * same route a person takes, and returns its Brightness handle.
 */
async function addBrightnessHandle(page: Page) {
  await libraryApi(page).runEditorCommand('editor.window.focus-properties-panel');
  const inspector = page.locator('[data-inspector-primary="effects"]');
  await expect(inspector).toBeVisible();
  await inspector.getByRole('button', { exact: true, name: 'Add' }).click();
  await page
    .getByRole('textbox', { exact: true, name: 'Search filters and adjustments' })
    .fill('Brightness-Contrast');
  await page.getByRole('button', { name: /^Add Brightness-Contrast to / }).click();
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(1);
  const handle = page.getByRole('slider', { exact: true, name: 'Brightness value' });
  await expect(handle).toBeVisible();
  return handle;
}

/**
 * The middle of the canvas viewport, decoded.
 *
 * The same centre crop the parity helpers use and for the same reasons: a
 * direct WebGL element read can observe a discarded default framebuffer, and
 * the outer quarters carry rulers, HUDs and toasts that are not the
 * photograph. What is measured here is therefore what the operator is looking
 * at, in 8-bit sRGB, before and after each press — which is exactly the
 * subject a clipping critic is speaking about.
 */
async function sampleCrop(page: Page): Promise<{
  readonly data: Uint8Array;
  readonly height: number;
  readonly width: number;
}> {
  const box = await mainCanvas(page).boundingBox();
  if (!box) throw new Error('The main WebGL canvas has no visible bounding box.');
  await settleRender(page);
  const bytes = await page.screenshot({
    animations: 'disabled',
    clip: {
      height: Math.max(1, Math.floor(box.height * 0.5)),
      width: Math.max(1, Math.floor(box.width * 0.6)),
      x: Math.round(box.x + box.width * 0.2),
      y: Math.round(box.y + box.height * 0.25),
    },
  });
  const decoded = PNG.sync.read(bytes);
  return {
    data: new Uint8Array(decoded.data),
    height: decoded.height,
    width: decoded.width,
  };
}

/**
 * The reference, written from the definition rather than imported.
 *
 * `agentImageInspection.ts` decides a clipped pixel by an ENCODED-signal
 * threshold — luma in basis points of the 0..255 domain, at or below 78 for
 * shadows and at or above 9,922 for highlights. This is that rule applied to
 * every pixel of the crop instead of to a strided sample of it, which is the
 * whole difference the corpus exists to measure.
 */
function referenceClippingBp(frame: {
  readonly data: Uint8Array;
  readonly height: number;
  readonly width: number;
}): { readonly highlightsBp: number; readonly shadowsBp: number } {
  let highlights = 0;
  let shadows = 0;
  let counted = 0;
  for (let offset = 0; offset + 3 < frame.data.length; offset += 4) {
    const alpha = frame.data[offset + 3] ?? 0;
    if (alpha <= 0) continue;
    const r = frame.data[offset] ?? 0;
    const g = frame.data[offset + 1] ?? 0;
    const b = frame.data[offset + 2] ?? 0;
    const encodedLuma = Math.round((r * 2126 + g * 7152 + b * 722) / 255);
    counted += 1;
    if (encodedLuma <= 78) shadows += 1;
    if (encodedLuma >= 9922) highlights += 1;
  }
  if (counted === 0) return { highlightsBp: 0, shadowsBp: 0 };
  return {
    highlightsBp: Math.round((highlights / counted) * 10_000),
    shadowsBp: Math.round((shadows / counted) * 10_000),
  };
}

/**
 * The critics' own verdict over the same two frames, through the shipped
 * inspection and the shipped evaluator.
 *
 * Both modules are loaded in the page by their source path, so this is the
 * code the product runs, sampling exactly as the product samples.
 */
async function criticVerdict(
  page: Page,
  before: { data: Uint8Array; height: number; width: number },
  after: { data: Uint8Array; height: number; width: number },
): Promise<Readonly<Record<ClippingCode, number | null>>> {
  return page.evaluate(async ([first, second]) => {
    const inspection = await import('/src/lib/automation/agent/agentImageInspection.ts');
    const critic = await import('/src/lib/automation/agent/agentEditCritic.ts');
    const request = {
      metrics: critic.AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1,
      scope: 'document' as const,
    };
    const read = async (frame: { data: number[]; height: number; width: number }) =>
      inspection.inspectAgentImageV1(request, {
        data: Uint8Array.from(frame.data),
        height: frame.height,
        width: frame.width,
      });
    const report = critic.evaluateAgentEditCriticsV1(
      await read(first),
      await read(second),
      null,
    );
    const magnitude = (code: string): number | null =>
      report.findings.find((finding) => finding.code === code)?.magnitudeBp ?? null;
    return {
      'highlight-clipping-introduced': magnitude('highlight-clipping-introduced'),
      'shadow-clipping-introduced': magnitude('shadow-clipping-introduced'),
    };
  }, [
    { data: [...before.data], height: before.height, width: before.width },
    { data: [...after.data], height: after.height, width: after.width },
  ] as const);
}

/** Wilson score interval for a proportion, so a rate carries its uncertainty. */
function wilson(successes: number, total: number): { low: number; high: number } {
  if (total === 0) return { high: 0, low: 0 };
  const z = 1.96;
  const proportion = successes / total;
  const denominator = 1 + (z * z) / total;
  const centre = proportion + (z * z) / (2 * total);
  const spread = z * Math.sqrt((proportion * (1 - proportion) + (z * z) / (4 * total)) / total);
  return {
    high: Math.min(1, (centre + spread) / denominator),
    low: Math.max(0, (centre - spread) / denominator),
  };
}

/**
 * One fixture family's sweep: up to the ceiling, then all the way to the floor.
 *
 * Thirty presses per family, each its own trial. Up-presses drive coverage
 * through the highlight clip level and down-presses drive it through the
 * shadow one, so both clipping codes see genuine positives AND genuine
 * negatives from the same handle rather than from a fixture chosen per code.
 */
async function sweepFamily(page: Page, family: FixtureFamily): Promise<void> {
  const sessionId = `${family}-${String(Date.now())}`;
  await openFixture(page, family);
  const handle = await addBrightnessHandle(page);

  let previous = await sampleCrop(page);
  let previousReference = referenceClippingBp(previous);

  const press = async (direction: 'up' | 'down', index: number): Promise<void> => {
    await handle.press(direction === 'up' ? 'Shift+ArrowRight' : 'Shift+ArrowLeft');
    const current = await sampleCrop(page);
    const reference = referenceClippingBp(current);
    const magnitudes = await criticVerdict(page, previous, current);
    const highlightDelta = reference.highlightsBp - previousReference.highlightsBp;
    const shadowDelta = reference.shadowsBp - previousReference.shadowsBp;
    CORPUS.push({
      critic: {
        'highlight-clipping-introduced': magnitudes['highlight-clipping-introduced'] !== null,
        'shadow-clipping-introduced': magnitudes['shadow-clipping-introduced'] !== null,
      },
      criticMagnitudeBp: magnitudes,
      direction,
      family,
      index,
      reference: {
        'highlight-clipping-introduced': highlightDelta >= HIGHLIGHT_CLIPPING_TRIGGER_BP,
        'shadow-clipping-introduced': shadowDelta >= SHADOW_CLIPPING_TRIGGER_BP,
      },
      referenceDeltaBp: {
        'highlight-clipping-introduced': highlightDelta,
        'shadow-clipping-introduced': shadowDelta,
      },
      sessionId,
    });
    previous = current;
    previousReference = reference;
  };

  for (let index = 0; index < 10; index += 1) await press('up', index);
  for (let index = 0; index < 20; index += 1) await press('down', index);
}

for (const family of FIXTURE_FAMILIES) {
  test(`records the clipping corpus over the ${family} fixture`, async ({ page }) => {
    // Thirty real handle presses, each with two screenshots and two shipped
    // inspections. Long by construction; nothing waits on a clock.
    test.setTimeout(300_000);
    const browserErrors = collectBrowserErrors(page);
    await sweepFamily(page, family);
    expect(CORPUS.filter((trial) => trial.family === family)).toHaveLength(30);
    browserErrors.assertClean();
  });
}

test('scores the corpus against the approved clipping targets', async ({ page: _page }, testInfo) => {
  // § 3.11's corpus minimums, asserted before any rate is computed from it.
  expect(new Set(CORPUS.map((trial) => trial.family)).size).toBeGreaterThanOrEqual(3);
  expect(new Set(CORPUS.map((trial) => trial.sessionId)).size).toBeGreaterThanOrEqual(2);

  const codes: readonly ClippingCode[] = [
    'highlight-clipping-introduced',
    'shadow-clipping-introduced',
  ];
  const report = codes.map((code) => {
    let truePositive = 0;
    let falsePositive = 0;
    let trueNegative = 0;
    let falseNegative = 0;
    for (const trial of CORPUS) {
      const said = trial.critic[code];
      const happened = trial.reference[code];
      if (happened && said) truePositive += 1;
      else if (happened && !said) falseNegative += 1;
      else if (!happened && said) falsePositive += 1;
      else trueNegative += 1;
    }
    const positives = truePositive + falseNegative;
    const negatives = trueNegative + falsePositive;
    return {
      code,
      falseNegative,
      falseNegativeRate: positives === 0 ? 0 : falseNegative / positives,
      falseNegativeRateInterval: wilson(falseNegative, positives),
      falsePositive,
      falsePositiveRate: negatives === 0 ? 0 : falsePositive / negatives,
      falsePositiveRateInterval: wilson(falsePositive, negatives),
      negatives,
      positives,
      precision: truePositive + falsePositive === 0
        ? 1
        : truePositive / (truePositive + falsePositive),
      recall: positives === 0 ? 1 : truePositive / positives,
      trueNegative,
      truePositive,
    };
  });

  await testInfo.attach(CORPUS_FILE, {
    body: JSON.stringify(
      {
        calibrationAtRun: AGENT_CRITIC_CALIBRATION_V1,
        corpusVersion: CORPUS_VERSION,
        report,
        targets: {
          falseNegativeRate: CLIPPING_FALSE_NEGATIVE_TARGET,
          falsePositiveRate: CLIPPING_FALSE_POSITIVE_TARGET,
        },
        trials: CORPUS,
      },
      null,
      2,
    ),
    contentType: 'application/json',
  });

  for (const row of report) {
    // § 3.11's minimums, per code: a rate computed from five moves is not a
    // calibration, and reporting one as if it were is the failure this whole
    // exercise exists to prevent.
    expect(row.positives, `${row.code} positive trials`).toBeGreaterThanOrEqual(30);
    expect(row.negatives, `${row.code} negative trials`).toBeGreaterThanOrEqual(30);
    expect(row.falseNegativeRate, `${row.code} false-negative rate`)
      .toBeLessThanOrEqual(CLIPPING_FALSE_NEGATIVE_TARGET);
    expect(row.falsePositiveRate, `${row.code} false-positive rate`)
      .toBeLessThanOrEqual(CLIPPING_FALSE_POSITIVE_TARGET);
  }

  /*
    And the run changed nothing. § 3.11 rollout items 2 and 3 keep every
    non-clipping voice and every Guard offer behind a dated, owner-approved
    corpus; measuring one is not approving it, and a spec that flipped the
    constant while measuring would be the thing the staged rollout forbids.
  */
  expect(AGENT_CRITIC_CALIBRATION_V1.clipping).toBe('approved');
  expect(AGENT_CRITIC_CALIBRATION_V1.nonClipping).toBe('bench-only');
  expect(AGENT_CRITIC_CALIBRATION_V1.corpusVersion).toBeNull();
});
