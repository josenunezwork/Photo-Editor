import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { inspectClientPrivacyDist } from './inspect-client-privacy-dist';

/**
 * CI runs the emitted-agentic browser suite, and inspects the bytes it emitted.
 *
 * ADR 0046 ships two artifacts. Only the standalone one had continuous browser proof: CI ran the
 * default suite, the Agent Run suite and the shipped-standalone suite, and never
 * `test:e2e:agent-run:agentic` — so every build-mode-specific provider behaviour was gated by unit
 * tests and string inspection alone, with the suite that exercises the real bytes sitting unrun in
 * `package.json`. GR1 wired it in as it stands, with the agentic privacy policy applied to the
 * `dist-agentic` output it produces.
 *
 * This file is the gate on the gate. A workflow step is deleted by one line and nothing else in the
 * repo notices; these assertions are what make that deletion red.
 */
const ROOT = resolve(import.meta.dirname, '..');
// CI10 moved the two artifact qualifications from the per-push workflow to the nightly one;
// every assertion below reads the file that carries them now.
const CI = readFileSync(resolve(ROOT, '.github/workflows/nightly.yml'), 'utf8');
const AGENTIC_CONFIG = readFileSync(resolve(ROOT, 'playwright.agentic.config.ts'), 'utf8');
const PACKAGE_JSON = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

const AGENTIC_SUITE_STEP = 'run: npm run test:e2e:agent-run:agentic';
const AGENTIC_PRIVACY_STEP = 'run: npm run agentic:inspect:dist';

describe('the agentic artifact gate in CI', () => {
  it('runs the emitted-agentic browser suite', () => {
    expect(CI).toContain(AGENTIC_SUITE_STEP);
  });

  it('runs it unconditionally, like the shipped-standalone qualification', () => {
    // The two dev-server suites carried `if: needs.setup.outputs.browser-run != 'false'` in
    // ci.yml so a prose push could reuse recent proof (since CI11 they run beside this one in
    // nightly.yml). An artifact suite must never be gated that way: a prose push still ships
    // these bytes, and the reuse helper (`scripts/ci-browser-proof.ts`, digest-pinned in ci.yml)
    // only ever accounts for the two dev-server steps.
    const stepStart = CI.lastIndexOf('- name:', CI.indexOf(AGENTIC_SUITE_STEP));
    const step = CI.slice(stepStart, CI.indexOf(AGENTIC_SUITE_STEP) + AGENTIC_SUITE_STEP.length);
    expect(stepStart).toBeGreaterThan(-1);
    expect(step).not.toContain('browser-proof');
    expect(step).not.toMatch(/^\s+if:/mu);
  });

  it('needs no provider credential', () => {
    // A gate that only runs when a secret is present is not a gate. Nothing in the step may read
    // `secrets.`, and the specs it collects make no network call of their own.
    const stepStart = CI.lastIndexOf('- name:', CI.indexOf(AGENTIC_SUITE_STEP));
    const step = CI.slice(stepStart, CI.indexOf(AGENTIC_SUITE_STEP) + AGENTIC_SUITE_STEP.length);
    expect(step).not.toContain('secrets.');
  });

  it('sequences the agentic build after every step that reads dist/', () => {
    // The agentic build writes `dist-agentic`, but it is still a full `npm run build` inside the
    // suite's webServer. Running it before the standalone privacy inspection or the bundle budget
    // would put a second build between `dist/` and its readers.
    expect(CI.indexOf(AGENTIC_SUITE_STEP)).toBeGreaterThan(CI.indexOf('run: npm run privacy:inspect:dist'));
    expect(CI.indexOf(AGENTIC_SUITE_STEP)).toBeGreaterThan(CI.indexOf('run: npx vite-node scripts/check-bundle-budget.ts'));
  });

  it('inspects the privacy boundary of the bytes that suite emitted, not dist/', () => {
    const stepStart = CI.lastIndexOf('- name:', CI.indexOf(AGENTIC_PRIVACY_STEP));
    const step = CI.slice(stepStart, CI.indexOf(AGENTIC_PRIVACY_STEP) + AGENTIC_PRIVACY_STEP.length);
    expect(step).toContain('GIMPSHOP_PRIVACY_DIST: dist-agentic');
    // …and after the suite that produces them.
    expect(CI.indexOf(AGENTIC_PRIVACY_STEP)).toBeGreaterThan(CI.indexOf(AGENTIC_SUITE_STEP));
  });

  it('keeps the agentic CSP stamp off the standalone artifact', () => {
    // `closeBundle()` in vite.config.ts rewrites `<GIMPSHOP_BUILD_OUT_DIR>/_headers` with the
    // current mode's CSP, and Vite fires `closeBundle` on vite-node server shutdown — not only
    // after a real build. Without this variable the agentic inspection stamps the agentic CSP onto
    // `dist/_headers`, and the standalone artifact silently stops matching its own policy
    // (reproduced 3/3: `agentic:inspect:dist` then `privacy:inspect:dist` fails on `_headers`).
    const stepStart = CI.lastIndexOf('- name:', CI.indexOf(AGENTIC_PRIVACY_STEP));
    const step = CI.slice(stepStart, CI.indexOf(AGENTIC_PRIVACY_STEP) + AGENTIC_PRIVACY_STEP.length);
    expect(step).toContain('GIMPSHOP_BUILD_OUT_DIR: dist-agentic');
    expect(readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8'))
      .toContain("const buildOutDir = process.env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist';");
  });

  it('keeps the three moving parts the wiring depends on', () => {
    // Each of these is a separate file that could drift out from under the workflow.
    expect(PACKAGE_JSON.scripts['test:e2e:agent-run:agentic']).toContain('playwright.agentic.config.ts');
    expect(PACKAGE_JSON.scripts['agentic:inspect:dist']).toContain('VITE_AGENTIC_BUILD=true');
    expect(AGENTIC_CONFIG).toContain("const outDir = 'dist-agentic'");
    expect(AGENTIC_CONFIG).toMatch(/command:[^\n]*npm run build/u);
  });

  it('honours GIMPSHOP_PRIVACY_DIST, which is how the inspector reaches those bytes', () => {
    // The inspector's CLI resolves its directory from this variable; if that ever stops being
    // true the CI step above would silently re-inspect `dist/` under the agentic policy and pass.
    const inspector = readFileSync(resolve(ROOT, 'scripts/inspect-client-privacy-dist.ts'), 'utf8');
    expect(inspector).toContain('process.env.GIMPSHOP_PRIVACY_DIST');
    expect(inspectClientPrivacyDist({ dist: resolve(ROOT, 'dist-agentic-absent'), mode: 'agentic' }))
      .toEqual(['Build artifact directory is missing: ' + resolve(ROOT, 'dist-agentic-absent')]);
  });
});
