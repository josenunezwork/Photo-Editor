import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * A Vitest source test that asks for a WebGL context is asking for something the runner cannot
 * give it. `vitest.config.ts` sets `environment: 'node'` for every project a `src/**` test can
 * land in, and the jsdom opt-in some files use returns `null` from `canvas.getContext('webgl2')`
 * because the optional `canvas` addon is deliberately not installed (`tests/runner/README.md`,
 * and the admission check in `tests/runner/isolated-projects.ts` refuses the run outright if it
 * ever is). So the probe always fails, and whatever the file does with the result is dead.
 *
 * That is not hypothetical. `src/engine/shaders/blend.parity.test.ts`,
 * `blendIf.parity.test.ts` and `lut3d.parity.test.ts` each wrapped their pixel assertions
 * in `describe.skipIf(<probe> === null)`. The first two were found and rewritten in August 2026;
 * the third survived until September 2026, reporting `1 skipped` — exit 0, reads as a pass —
 * while comparing zero pixels, including through a commit that changed the very shader it claimed
 * to prove. Nothing in the suite could notice, because a skip is not a failure.
 *
 * The honest home for a GPU assertion is a `.browser.test.ts` file, which
 * `src/test/moduleBrowser.ts` runs in native headless Chromium, or a Playwright spec under
 * `tests/e2e/`. This contract holds that line: request a context where one exists, or do not
 * request one at all.
 */

/**
 * Exact repository-relative paths only, and deliberately empty. An entry here would be a test
 * that probes for WebGL in a runner that has none — it needs a governing-spec reason, and moving
 * the file to `.browser.test.ts` is almost always the cheaper answer. Equality below also rejects
 * a stale entry once a file stops probing.
 */
const NODE_RUNNER_GL_PROBE_ALLOWLIST: readonly string[] = [];

/** Every `src/**` Vitest file except the ones the module browser actually runs in Chromium. */
function nodeRunnerTestPaths(directory = 'src'): string[] {
  return readdirSync(resolve(process.cwd(), directory), { withFileTypes: true }).flatMap(entry => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return nodeRunnerTestPaths(path);
    if (!/\.test\.tsx?$/.test(entry.name)) return [];
    return /\.browser\.test\.tsx?$/.test(entry.name) ? [] : [path];
  }).sort();
}

/**
 * A `getContext('webgl'|'webgl2'|'experimental-webgl')` call anywhere in the file's own source.
 * Code inside a `page.evaluate` body is the browser's, not the runner's — but a `.browser` file
 * is excluded above, so within this set every such call is executed by the Node runner.
 */
function probesWebglContext(source: string, path: string): boolean {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  let probes = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression)
          ? callee.argumentExpression.text
          : null;
      const [first] = node.arguments;
      if (name === 'getContext' && first && ts.isStringLiteralLike(first)
        && /^(?:experimental-)?webgl2?$/.test(first.text)) probes = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return probes;
}

describe('Node-runner source tests do not gate themselves on a WebGL context', () => {
  it('scans the whole source tree, including new untracked tests, with no unreviewed probe', () => {
    const paths = nodeRunnerTestPaths();
    // A traversal that found nothing would pass vacuously, exactly like the defect it guards.
    expect(paths.length).toBeGreaterThan(500);
    const probes = paths.filter(path => probesWebglContext(readFileSync(resolve(process.cwd(), path), 'utf8'), path));
    expect(probes).toEqual(NODE_RUNNER_GL_PROBE_ALLOWLIST);
  });

  it('sees the real `.browser` GPU tests, and excludes exactly those', () => {
    const browsers = ['src/engine/shaders/lut3d.parity.browser.test.ts',
      'src/engine/shaders/ops/composite.parity.browser.test.ts'];
    const scanned = new Set(nodeRunnerTestPaths());
    for (const path of browsers) {
      expect(scanned.has(path)).toBe(false);
      // Each really does probe, so the exclusion is doing work rather than hiding an empty set.
      expect(probesWebglContext(readFileSync(resolve(process.cwd(), path), 'utf8'), path)).toBe(true);
    }
  });

  it.each([
    ["const gl = canvas.getContext('webgl2', { alpha: true });", true],
    ['const gl = canvas.getContext("webgl");', true],
    ["const gl = canvas.getContext('experimental-webgl');", true],
    ["const gl = new OffscreenCanvas(1, 1).getContext('webgl2');", true],
    ["const gl = canvas?.getContext?.('webgl2');", true],
    ["const gl = canvas['getContext']('webgl2');", true],
    ['const gl = `webgl2`, context = canvas.getContext(`webgl2`);', true],
    // 2D and bitmap contexts exist under jsdom stubs and are not this rule's business.
    ["const context = canvas.getContext('2d');", false],
    ["const context = canvas.getContext('bitmaprenderer');", false],
    ["const label = 'webgl2';", false],
  ] as [string, boolean][])('classifies %s as probing=%s', (source, expected) => {
    expect(probesWebglContext(source, 'scratch.test.ts')).toBe(expected);
  });
});
