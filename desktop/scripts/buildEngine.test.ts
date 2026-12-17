// The engine build's file choice and layout, pinned without running esbuild or git.

import * as nodePath from 'node:path';

import { describe, expect, it } from 'vitest';

import { ENGINE_BANNER, engineBuildOptions, engineFiles, engineLayout, importWarnings, isHoldoutPath } from './buildEngine.mjs';

const api = { ENGINE_BANNER, engineBuildOptions, engineFiles, engineLayout, importWarnings, isHoldoutPath };

const TRACKED = [
  'scripts/generalImageWorker/engine.ts',
  'scripts/generalImageWorker/README.md',
  'scripts/generalImageWorker/colorMath.py',
  'scripts/generalImageWorker/colorMath_test.py',
  'scripts/generalImageWorker/test_contact_shadow.py',
  'scripts/generalImageWorker/defringeComponentBench.py',
  'scripts/generalImageWorker/geminiJpegDecodeWorker.mjs',
  'scripts/generalImageWorker/__fixtures__/identityGate/make-golden.py',
  'scripts/generalImageWorker/nested/other.py',
  'runtime/general-image-worker/bootstrap.py',
  'runtime/general-image-worker/requirements.lock',
  'runtime/general-image-worker/test_bootstrap.py',
];

describe('engineFiles', () => {
  it('keeps the non-test helpers and runtime files, and excludes tests, fixtures and benches', () => {
    expect(api.engineFiles(TRACKED)).toEqual([
      'runtime/general-image-worker/bootstrap.py',
      'runtime/general-image-worker/requirements.lock',
      'scripts/generalImageWorker/colorMath.py',
      'scripts/generalImageWorker/geminiJpegDecodeWorker.mjs',
    ]);
  });

  it('refuses a held-out path instead of skipping it', () => {
    expect(() => api.engineFiles([...TRACKED, 'runtime/general-image-worker/holdout-notes.py'])).toThrow(/held-out/);
    expect(() => api.engineFiles(['scripts/generalImageWorker/heldout.py'])).toThrow(/held-out/);
    expect(api.isHoldoutPath('/x/held-out/y')).toBe(true);
    expect(api.isHoldoutPath('/x/engine')).toBe(false);
  });
});

describe('engineLayout', () => {
  it('mirrors the repo under .tmp/desktop-engine', () => {
    const root = '/repo';
    const layout = api.engineLayout(root, ['scripts/generalImageWorker/colorMath.py', 'runtime/general-image-worker/bootstrap.py']);
    expect(layout.out).toBe(nodePath.join(root, '.tmp/desktop-engine'));
    expect(layout.bundle).toBe(nodePath.join(root, '.tmp/desktop-engine/scripts/generalImageWorker/engine.mjs'));
    expect(layout.copies).toEqual([
      { from: '/repo/scripts/generalImageWorker/colorMath.py', to: '/repo/.tmp/desktop-engine/scripts/generalImageWorker/colorMath.py' },
      { from: '/repo/runtime/general-image-worker/bootstrap.py', to: '/repo/.tmp/desktop-engine/runtime/general-image-worker/bootstrap.py' },
    ]);
    // The bundle and the helpers it reads with import.meta.dirname share one folder.
    expect(nodePath.dirname(layout.copies[0].to)).toBe(nodePath.dirname(layout.bundle));
  });

  it('bundles ESM for node 24 with the @ alias, the require banner, no minify and no sourcemap', () => {
    expect(api.engineBuildOptions('/repo')).toEqual({
      entryPoints: ['/repo/scripts/generalImageWorker/engine.ts'],
      outfile: '/repo/.tmp/desktop-engine/scripts/generalImageWorker/engine.mjs',
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      alias: { '@': '/repo/src' },
      banner: { js: api.ENGINE_BANNER },
      minify: false,
      sourcemap: false,
      logLevel: 'silent',
    });
  });
});

describe('importWarnings', () => {
  it('fails on unbound imports and lets other warnings through', () => {
    const warnings = [
      { id: 'import-is-undefined', text: 'Import "x" will always be undefined' },
      { id: 'unsupported-dynamic-import', text: 'This "import" expression will not be bundled' },
      { id: 'duplicate-case', text: 'This case clause will never be evaluated' },
    ];
    expect(api.importWarnings(warnings).map(warning => warning.id)).toEqual(['import-is-undefined', 'unsupported-dynamic-import']);
  });
});
