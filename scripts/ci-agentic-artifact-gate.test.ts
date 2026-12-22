import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { inspectClientPrivacyDist } from './inspect-client-privacy-dist';

const ROOT = resolve(import.meta.dirname, '..');
const CI = readFileSync(resolve(ROOT, '.github/workflows/nightly.yml'), 'utf8');
const PACKAGE_JSON = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

const AGENTIC_BUILD_STEP = '- name: Build the agentic artifact';
const AGENTIC_BOUNDARIES_STEP = '- name: Check the agentic segmentation and chunk boundaries';
const AGENTIC_PRIVACY_STEP = 'run: npm run agentic:inspect:dist';

describe('the agentic artifact gate in CI', () => {
  it('builds the agentic artifact in its own directory after the standalone artifact checks', () => {
    const start = CI.indexOf(AGENTIC_BUILD_STEP);
    expect(start).toBeGreaterThan(CI.indexOf('run: npm run privacy:inspect:dist'));
    expect(start).toBeGreaterThan(CI.indexOf('run: npx vite-node scripts/check-bundle-budget.ts'));
    const build = CI.slice(start, CI.indexOf('- name:', start + AGENTIC_BUILD_STEP.length));
    expect(build).toContain('run: npm run build');
    expect(build).toContain('GIMPSHOP_BUILD_OUT_DIR: dist-agentic');
    expect(build).toContain("VITE_AGENTIC_BUILD: 'true'");
    expect(build).not.toMatch(/^\s+if:/mu);
    expect(build).not.toContain('secrets.');
  });

  it('checks the segmentation, chunk and privacy boundaries of that artifact', () => {
    const start = CI.indexOf(AGENTIC_BOUNDARIES_STEP);
    const privacy = CI.indexOf(AGENTIC_PRIVACY_STEP);
    expect(start).toBeGreaterThan(CI.indexOf(AGENTIC_BUILD_STEP));
    expect(privacy).toBeGreaterThan(start);
    const boundaryChecks = CI.slice(start, privacy);
    expect(boundaryChecks).toContain('scripts/check-segmentation-lazy-boundary.ts dist-agentic');
    expect(boundaryChecks).toContain('scripts/check-chunk-evaluation.ts dist-agentic');
    const privacyStep = CI.slice(CI.lastIndexOf('- name:', privacy), privacy);
    expect(privacyStep).toContain('GIMPSHOP_PRIVACY_DIST: dist-agentic');
  });

  it('runs in its own job, so a red standalone check cannot skip it', () => {
    const job = CI.indexOf('\n  agentic-artifact:\n');
    expect(job).toBeGreaterThan(CI.indexOf('run: npm run privacy:inspect:dist'));
    expect(CI.indexOf(AGENTIC_BUILD_STEP)).toBeGreaterThan(job);
    expect(CI.slice(job)).not.toMatch(/^\s+needs:/mu);
    // Under `bash -e` the first red command ends the step: the chunk evaluation goes first.
    expect(CI.indexOf('check-chunk-evaluation.ts --whole-manifest dist-agentic')).toBeLessThan(CI.indexOf('check-segmentation-lazy-boundary.ts dist-agentic'));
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

  it('retains the agentic inspection mode', () => {
    expect(PACKAGE_JSON.scripts['agentic:inspect:dist']).toContain('VITE_AGENTIC_BUILD=true');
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
