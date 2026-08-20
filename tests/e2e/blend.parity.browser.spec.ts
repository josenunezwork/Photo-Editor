import { expect, test } from '@playwright/test';

import { openFreshEditor } from './helpers';

/**
 * The GPU half of the blend parity canary.
 *
 * `src/engine/shaders/blend.parity.test.ts` can prove that the shipped GLSL still *says* what
 * `blendReference.ts` says, and that the epsilon is inside its designed window — but it runs
 * under `environment: 'node'`, which has no WebGL, so it can never prove that a real driver
 * *computes* it. That half used to exist as `describe.skipIf(parityGl === null)` and had
 * therefore never once executed. This spec is where it actually runs.
 *
 * The table, the epsilon and the runner are imported from the shipped harness, so the two halves
 * cannot drift: adding a mode to `PARITY_MODE_IDS` adds it here automatically.
 */
test('every parity case matches the CPU reference on a real GPU', async ({ page }) => {
  await openFreshEditor(page);

  const result = await page.evaluate(async () => {
    const harness = await import('/src/engine/shaders/blendParityHarness.ts');
    const gl = harness.webgl2ForParity();

    if (!gl) {
      return { gl: false as const };
    }

    const measurements = harness.runBlendParity(gl).map((measurement) => ({
      cpu: [...measurement.cpu],
      gpu: [...measurement.gpu],
      label: measurement.label,
      maxDelta: measurement.maxDelta,
      tolerance: measurement.tolerance,
    }));

    return {
      gl: true as const,
      caseCount: harness.BLEND_PARITY_CASES.length,
      epsilon: harness.PARITY_EPSILON,
      measurements,
      modeCount: harness.PARITY_MODE_IDS.length,
    };
  });

  // A skipped proof is not a proof: if Chromium cannot give us a float-renderable WebGL2 context
  // this spec must fail loudly rather than pass silently, which is the exact failure mode it exists
  // to remove. The launch args in playwright.config.ts (`--enable-webgl --ignore-gpu-blocklist`)
  // are what make this reachable in CI.
  expect(result.gl, 'Chromium did not provide a WebGL2 context with EXT_color_buffer_float').toBe(true);

  if (!result.gl) {
    return;
  }

  expect(result.modeCount).toBeGreaterThanOrEqual(18);
  expect(result.measurements).toHaveLength(result.caseCount);

  for (const measurement of result.measurements) {
    // `tolerance` is the epsilon scaled by the result's binary16 binade — identical to the
    // epsilon for every value in [0, 1], wider only for the unclamped modes that overshoot it.
    expect(
      measurement.maxDelta,
      `${measurement.label} — gpu ${measurement.gpu.join(', ')} vs cpu ${measurement.cpu.join(', ')}`,
    ).toBeLessThanOrEqual(measurement.tolerance);
  }

  // The tolerance must not be quietly doing the work: every in-range case has to clear the
  // unscaled epsilon on its own.
  for (const measurement of result.measurements.filter((entry) => entry.cpu.every((channel) => Math.abs(channel) <= 1))) {
    expect(measurement.maxDelta, `${measurement.label} (in range)`).toBeLessThanOrEqual(result.epsilon);
  }

  // A shader that silently failed to link, or a target that never got drawn to, would read back
  // all-zero and "match" a reference that also returned zero. Requiring the two implementations to
  // agree on a *non-trivial*, *varied* value keeps the parity claim honest.
  const distinct = new Set(result.measurements.map((measurement) => measurement.gpu.join(',')));

  expect(distinct.size).toBeGreaterThan(result.modeCount);
  expect(result.measurements.some((measurement) => measurement.gpu.some((channel) => channel > 0.01))).toBe(true);

  // And the deltas must be real measurements, not a constant: at least one case has to be
  // non-zero, or the harness is comparing something to itself.
  expect(result.measurements.some((measurement) => measurement.maxDelta > 0)).toBe(true);
});

/**
 * The GPU half of the Blend If parity canary. Same story as above: these assertions existed
 * behind `describe.skipIf(parityGl === null)` in a Node-only suite and had never executed.
 */
test('every Blend If case matches the CPU reference on a real GPU', async ({ page }) => {
  await openFreshEditor(page);

  const result = await page.evaluate(async () => {
    const harness = await import('/src/engine/shaders/blendIfParityHarness.ts');
    const gl = harness.webgl2ForParity();

    if (!gl) {
      return { gl: false as const };
    }

    return {
      gl: true as const,
      caseCount: harness.FACTOR_CASES.length,
      disabledFactor: harness.runBlendIfDisabled(gl),
      epsilon: harness.PARITY_EPSILON,
      measurements: harness.runBlendIfParity(gl).map((measurement) => ({ ...measurement })),
    };
  });

  expect(result.gl, 'Chromium did not provide a WebGL2 context with EXT_color_buffer_float').toBe(true);

  if (!result.gl) {
    return;
  }

  expect(result.measurements).toHaveLength(result.caseCount);

  for (const measurement of result.measurements) {
    expect(measurement.delta, `${measurement.label} — gpu ${String(measurement.gpu)} vs cpu ${String(measurement.cpu)}`)
      .toBeLessThan(result.epsilon);
  }

  // Liveness: a failed link or an all-zero readback must not be able to pass as agreement. A
  // *partial* factor is the case that can only come from the ramp actually being evaluated.
  expect(result.measurements.some((measurement) => measurement.cpu > 0.01 && measurement.cpu < 0.99)).toBe(true);

  // The disabled path is a different claim from parity: exactly 1, not approximately 1.
  expect(result.disabledFactor).toBe(1);
});
