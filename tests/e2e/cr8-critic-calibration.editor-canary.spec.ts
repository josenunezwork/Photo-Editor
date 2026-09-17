import { writeFileSync } from 'node:fs';

import { PNG } from 'pngjs';
import { expect, test, type Page } from '@playwright/test';

import {
  AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1,
  evaluateAgentEditCriticsV1,
  HIGHLIGHT_CLIPPING_TRIGGER_BP,
  SHADOW_CLIPPING_TRIGGER_BP,
} from '@/lib/automation/agent/agentEditCritic';
import { inspectAgentImageV1 } from '@/lib/automation/agent/agentImageInspection';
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
 * **Contrast** slider in the effects inspector — real keyboard input through
 * the browser, on the same control a person uses, each press publishing its
 * own History command. Nothing here writes to a store, and nothing here is an
 * agent: no run is opened, no planner is asked, and no provider exists.
 *
 * Contrast rather than Brightness, and the reason is measured (2026-09-05).
 * The shipped brightness curve moves a pixel by a share of its distance to the
 * endpoint, so near-white and near-black pixels — the only ones that can cross
 * a clip level — barely move at all: three fixture designs and 450 trials
 * produced seven positives between them. Contrast pivots around the midpoint
 * and pushes both tails outward, so a mid-heavy frame walks coverage across
 * BOTH clip levels, progressively, from one handle.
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
 * `.artifacts/test-results/` as JSON, and asserts against the approved targets.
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
  /** The handle's own position after the press, as the control reports it. */
  readonly handleValue: string | null;
  /** The document revision after the press: proof the press published an edit. */
  readonly revision: number | null;
}

const CORPUS: Trial[] = [];

/**
 * The per-family ceiling and the trial count it has to hold.
 *
 * Each trial is one press, two screenshots decoded in the test process and two
 * shipped inspections — 22.8 s for a family on the Mac (measured 2026-09-17,
 * band 6900). GitHub's two-core Linux runner draws through SwiftShader and
 * decodes on the same two cores: CI run 35181774551 cut all three families at
 * this ceiling (bimodal-wide 306 s, -narrow 306 s, -warm 303 s) without a
 * family finishing, so the log bounds the cost from below only. A ceiling that
 * cannot be sized from evidence is a guess; instead the first trial is timed
 * and the family is skipped, by name and with its number, when 130 of them
 * cannot fit. The scorer then skips with the same count instead of reading an
 * empty corpus as a calibration failure.
 */
const FAMILY_CEILING_MS = 300_000;
const TRIALS_PER_FAMILY = 130;
/** The share of the ceiling a projected sweep may use; the rest is the fixture open and the scorer's own reads. */
// 0.5, not 0.8: the first trial under-estimates the per-trial cost (Mac: 127–146 ms first,
// ≥ 175 ms average over a family), and the runner's log puts a family right at the ceiling, so a
// higher budget could fail to trip and replay the 20-minute red instead of guarding it.
const PROJECTION_BUDGET = 0.5;

interface GuardedFamily {
  readonly family: FixtureFamily;
  readonly firstTrialMs: number;
  readonly projectedMs: number;
}

/** Families the speed probe skipped this run, printed by the scorer. */
const GUARDED: GuardedFamily[] = [];

/**
 * One deterministic, opaque 1600 x 1000 fixture, drawn in the page.
 *
 * Two properties, both measured rather than assumed (2026-09-05):
 *
 *  * **It fills the canvas.** The crop is a region of the canvas viewport, so
 *    a small document would leave the checkerboard backdrop inside it and
 *    every reading would be about the backdrop as much as the photograph.
 *  * **Every part of it spans the whole tone range.** The first cut used one
 *    long black-to-white ramp, whose only pure white is a strip at the very
 *    edge of the image — outside a crop that must avoid rulers and HUDs. The
 *    shipped brightness curve saturates asymptotically rather than adding a
 *    constant, so ±1.0 never carried the crop's brightest column across the
 *    clip level and 150 trials produced 150 zero-deltas. A SAWTOOTH repeats
 *    the full range many times across the width, so the crop cannot miss
 *    either end, and each press moves a real share of coverage across the
 *    levels.
 */
type FixtureFamily = 'bimodal-wide' | 'bimodal-narrow' | 'bimodal-warm';

const FIXTURE_FAMILIES: readonly FixtureFamily[] = [
  'bimodal-wide',
  'bimodal-narrow',
  'bimodal-warm',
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
        const down = y / (height - 1);
        let r = 0;
        let g = 0;
        let b = 0;
        /*
          Two mid plateaus, one either side of the midpoint, repeated every 128
          px so no crop can miss either. Contrast pivots around the midpoint,
          so the upper plateau walks toward the ceiling and the lower one
          toward the floor as the handle moves — and because each plateau is a
          narrow band carrying a quarter of the frame's coverage, every press
          carries several percent of it across a clip level rather than the
          fraction of a percent a flat ramp gives (measured: an even ramp put
          every one of 150 trials under the 100 bp trigger).

          The three families differ in how far the plateaus start from the
          midpoint, so the crossings happen at different handle positions and
          the corpus is not three copies of one moment.
        */
        const phase = (x % 64) / 63;
        const upperBand = x % 128 < 64;
        const spread = kind === 'bimodal-narrow' ? 28 : kind === 'bimodal-warm' ? 44 : 60;
        const value = upperBand
          ? 128 + spread + phase * 24
          : 128 - spread - phase * 24;
        if (kind === 'bimodal-warm') {
          // A warm cast and a vertical tilt, so the three channels reach the
          // ceiling at different moments and no frame is neutral grey.
          const tilted = Math.max(0, Math.min(255, value + (down - 0.5) * 20));
          r = Math.round(Math.min(255, tilted * 1.08));
          g = Math.round(tilted);
          b = Math.round(tilted * 0.9);
        } else {
          r = Math.round(value);
          g = r;
          b = r;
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
 * same route a person takes, and returns its Contrast handle.
 */
async function addContrastHandle(page: Page) {
  await libraryApi(page).runEditorCommand('editor.window.focus-properties-panel');
  const inspector = page.locator('[data-inspector-primary="effects"]');
  await expect(inspector).toBeVisible();
  await inspector.getByRole('button', { exact: true, name: 'Add' }).click();
  await page
    .getByRole('textbox', { exact: true, name: 'Search filters and adjustments' })
    .fill('Brightness-Contrast');
  await page.getByRole('button', { name: /^Add Brightness-Contrast to / }).click();
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(1);
  const handle = page.getByRole('slider', { exact: true, name: 'Contrast' });
  await expect(handle).toBeVisible();
  return handle;
}

/**
 * The photograph as the operator sees it, decoded.
 *
 * A page screenshot rather than a direct WebGL element read, for the reason
 * the parity helper gives: an element read can observe a discarded default
 * framebuffer. The crop is nearly the full width of the canvas and the middle
 * half of its height, with the presentation-only overlays hidden for the
 * capture the same way `canvasArtifact` hides them.
 *
 * Width matters and was measured: the first cut took the middle 40% of both
 * axes, which on a black-to-white ramp is the band from roughly 76 to 178 —
 * and the shipped brightness curve saturates asymptotically, so ±1.0 moved
 * that band's mean from 94 to 175 and 47 without ever crossing either clip
 * level. Ninety trials, ninety zero-deltas, and a corpus with nothing in it
 * (2026-09-05). The crop has to contain the ends of the tone range, because
 * the ends are where clipping happens.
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
      width: Math.max(1, Math.floor(box.width * 0.94)),
      x: Math.round(box.x + box.width * 0.03),
      y: Math.round(box.y + box.height * 0.25),
    },
    style: [
      '#canvas-workspace > canvas.pointer-events-none',
      '#canvas-workspace > div > [aria-live="assertive"][role="alert"]',
      '#canvas-workspace > div > [aria-live="polite"][role="status"]',
    ].join(', ') + ' { visibility: hidden !important; }',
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
 * Both run in the test process, over the decoded crop, rather than in the
 * page. That is not a shortcut: they are pure modules with no DOM, no store
 * and no canvas, so this IS the code the product runs — and shipping two
 * seven-megabyte frames per trial across the CDP bridge crashed the worker
 * outright (SIGABRT, measured 2026-09-05). The sampling under test is the
 * inspection's own; nothing about it changes with the realm it runs in.
 */
async function criticVerdict(
  before: { data: Uint8Array; height: number; width: number },
  after: { data: Uint8Array; height: number; width: number },
): Promise<Readonly<Record<ClippingCode, number | null>>> {
  const request = {
    metrics: AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1,
    scope: 'document' as const,
  };
  const report = evaluateAgentEditCriticsV1(
    await inspectAgentImageV1(request, before),
    await inspectAgentImageV1(request, after),
    null,
  );
  const magnitude = (code: ClippingCode): number | null =>
    report.findings.find((finding) => finding.code === code)?.magnitudeBp ?? null;
  return {
    'highlight-clipping-introduced': magnitude('highlight-clipping-introduced'),
    'shadow-clipping-introduced': magnitude('shadow-clipping-introduced'),
  };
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
async function sweepFamily(page: Page, family: FixtureFamily): Promise<GuardedFamily | null> {
  const sessionId = `${family}-${String(Date.now())}`;
  await openFixture(page, family);
  const handle = await addContrastHandle(page);

  let previous = await sampleCrop(page);
  let previousReference = referenceClippingBp(previous);

  const press = async (direction: 'up' | 'down', index: number): Promise<void> => {
    await handle.press(direction === 'up' ? 'Shift+ArrowRight' : 'Shift+ArrowLeft');
    const current = await sampleCrop(page);
    const reference = referenceClippingBp(current);
    const magnitudes = await criticVerdict(previous, current);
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
      handleValue: await handle.getAttribute('aria-valuenow'),
      revision: (await getStatus(page)).document?.revision ?? null,
      sessionId,
    });
    // eslint-disable-next-line no-console -- temporary probe
    previous = current;
    previousReference = reference;
  };

  /*
    Up to the ceiling, then the full width of the handle five more times.
    A hundred and thirty presses per family: each crossing of a plateau past a clip level is
    a handful of positives and everything either side of it is a negative, so
    both codes see genuine positives AND genuine negatives from the same handle
    on the same fixture, with margin over § 3.11's thirty-of-each minimum
    (three families of fifty gave twenty of each, measured 2026-09-05).
  */
  let pressed = 0;
  // The speed probe: the first trial, timed, is the whole cost of one — the
  // press, the crop, the decode and both inspections — on this machine. It
  // carries the shader's first compile, so it over-estimates; the Mac's first
  // trial projects to well under a minute against a 300 s ceiling.
  const probeStarted = Date.now();
  await press('up', pressed++);
  const firstTrialMs = Date.now() - probeStarted;
  const projectedMs = firstTrialMs * TRIALS_PER_FAMILY;
  if (projectedMs > FAMILY_CEILING_MS * PROJECTION_BUDGET) {
    // The probe's own trial must not survive as a one-trial family.
    CORPUS.splice(CORPUS.findIndex((trial) => trial.sessionId === sessionId), 1);
    return { family, firstTrialMs, projectedMs };
  }
  for (let index = 0; index < 9; index += 1) await press('up', pressed++);
  for (const leg of ['down', 'up', 'down', 'up', 'down', 'up'] as const)
    for (let index = 0; index < 20; index += 1) await press(leg, pressed++);
  return null;
}

for (const family of FIXTURE_FAMILIES) {
  test(`records the clipping corpus over the ${family} fixture`, async ({ page }) => {
    // Thirty real handle presses, each with two screenshots and two shipped
    // inspections. Long by construction; nothing waits on a clock.
    test.setTimeout(FAMILY_CEILING_MS);
    const browserErrors = collectBrowserErrors(page);
    const guarded = await sweepFamily(page, family);
    if (guarded) {
      GUARDED.push(guarded);
      console.log('CR8_CORPUS_GUARDED ' + JSON.stringify(guarded));
      test.skip(
        true,
        `software-GL runner: one trial took ${guarded.firstTrialMs.toString()} ms, so ${TRIALS_PER_FAMILY.toString()} `
          + `project to ${Math.round(guarded.projectedMs / 1000).toString()} s against a ${(FAMILY_CEILING_MS / 1000).toString()} s ceiling`,
      );
    }
    expect(CORPUS.filter((trial) => trial.family === family)).toHaveLength(TRIALS_PER_FAMILY);
    browserErrors.assertClean();
  });
}

test('scores the corpus against the approved clipping targets', async ({ page: _page }, testInfo) => {
  // The guarded count, printed whether or not it is zero, so a run's record
  // says how many families the speed probe declined on this machine.
  console.log('CR8_CORPUS_GUARDED_COUNT ' + JSON.stringify({
    families: GUARDED.map((entry) => entry.family),
    guarded: GUARDED.length,
    of: FIXTURE_FAMILIES.length,
  }));
  test.skip(
    GUARDED.length > 0,
    `software-GL runner: ${GUARDED.length.toString()} of ${FIXTURE_FAMILIES.length.toString()} families were guarded, so there is no corpus to score`,
  );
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

  // Written to disk as well as attached: an attachment lives inside the report,
  // and the owner's rollout decision needs the numbers whether or not the run
  // passed its own targets.
  writeFileSync(testInfo.outputPath(CORPUS_FILE), JSON.stringify({ report, trials: CORPUS }, null, 2));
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
