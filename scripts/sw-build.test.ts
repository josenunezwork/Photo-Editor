import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPrecacheManifest,
  checkStampedServiceWorker,
  deriveCacheVersion,
  isOnDemandAgentBriefAssetPath,
  isOnDemandAgentLearnAssetPath,
  isOnDemandAgentLookAssetPath,
  isOnDemandAgentProjectAssetPath,
  isOnDemandAgentProviderAssetPath,
  isOnDemandAgentReviewAssetPath,
  isOnDemandAgentRunAssetPath,
  isOnDemandLutPickerAssetPath,
  isOnDemandPixelProvenanceAssetPath,
  isOnDemandCreativeStudioAssetPath,
  isOnDemandDesignerTeamAssetPath,
  isOnDemandEditorCoachAssetPath,
  isOnDemandHistoryRecorderAssetPath,
  isOnDemandLocalSegmentationAssetPath,
  isOnDemandLocalSegmentationJavaScriptAssetPath,
  isOnDemandWholeLayerFiltersAssetPath,
  isOnDemandProjectAutomationAssetPath,
  isOnDemandRawDecoderAssetPath,
  isOnDemandWorkerAssetPath,
  rewriteServiceWorkerVersion,
  stampServiceWorker,
  standalonePrecachePaths,
  offlinePreloadPlugin,
} from './sw-build';
import { runInNewContext } from 'node:vm';
import { hostedServiceWorkerKillSwitch } from '../vite.config';

const SAMPLE = [
  '/* header comment */',
  "const CACHE_VERSION = 'gimpshop-dev';",
  '',
  "self.addEventListener('install', (event) => {",
  '  event.waitUntil(self.skipWaiting());',
  '});',
  '',
].join('\n');

describe('rewriteServiceWorkerVersion', () => {
  it('replaces the CACHE_VERSION literal with the given version', () => {
    const out = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-abc123');
    expect(out).toContain("const CACHE_VERSION = 'gimpshop-abc123';");
    expect(out).not.toContain("'gimpshop-dev'");
  });

  it('produces different output for different versions', () => {
    const a = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-aaa');
    const b = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-bbb');
    expect(a).not.toEqual(b);
  });

  it('leaves the rest of the file byte-identical', () => {
    const out = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-xyz');
    // Everything except the version token must survive verbatim.
    expect(out.replace('gimpshop-xyz', 'gimpshop-dev')).toEqual(SAMPLE);
    // Same length delta as the token length delta only — no stray edits.
    expect(out.split('\n').length).toBe(SAMPLE.split('\n').length);
  });

  it('is idempotent when rewriting to the same version', () => {
    const once = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-same');
    const twice = rewriteServiceWorkerVersion(once, 'gimpshop-same');
    expect(twice).toEqual(once);
  });

  it('throws when no CACHE_VERSION declaration is present', () => {
    expect(() => rewriteServiceWorkerVersion('const OTHER = 1;', 'gimpshop-x')).toThrow(
      /no `const CACHE_VERSION/,
    );
  });

  it('rewrites the actual checked-in public/sw.js placeholder', () => {
    const swPath = resolve(import.meta.dirname, '..', 'public', 'sw.js');
    const source = readFileSync(swPath, 'utf8');
    const out = rewriteServiceWorkerVersion(source, 'gimpshop-deadbee');
    expect(out).toContain("const CACHE_VERSION = 'gimpshop-deadbee';");
    expect(out).not.toEqual(source);
    // Only the version line changed.
    const changedLines = source
      .split('\n')
      .filter((line, i) => line !== out.split('\n')[i]);
    expect(changedLines).toEqual(["const CACHE_VERSION = 'gimpshop-dev';"]);
  });
});

describe('stampServiceWorker', () => {
  const source = readFileSync(resolve(import.meta.dirname, '..', 'public', 'sw.js'), 'utf8');
  const bytes = (text: string) => new TextEncoder().encode(text);
  const files = new Map([
    ['index.html', bytes('<script src="./assets/app.js"></script>')], ['assets/app.js', bytes('app')], ['heic-lazy/libheif.wasm', bytes('wasm')],
    ['assets/app.js.map', bytes('map')], ['_headers', bytes('h')], ['sw.js', bytes('w')], ['precache-manifest.json', bytes('[]')],
  ]);
  const install = ['./', './index.html', './assets/app.js'];
  const read = (worker: string) => JSON.parse(/^const BUILD_FILES = (.*);$/m.exec(worker)![1]) as Record<string, Record<string, string>>;

  it('lists each served file once, with its digest, and the page under the scope root', () => {
    const build = read(stampServiceWorker(source, 'gimpshop-abc', files, install));
    expect(Object.keys(build.install)).toEqual(['./assets/app.js', './']);
    expect(Object.keys(build.onDemand)).toEqual(['./heic-lazy/libheif.wasm']);
    // `printf app | openssl dgst -sha256 -binary | base64`
    expect(build.install['./assets/app.js']).toBe('sha256-oXLO3K5HR0thXFTVEKXYSo3qMDLpWFh0MLQTU4vj8zM=');
    expect(build.page).toEqual(['assets/app.js']);
    // scripts/offline-plan.ts decides the HEIC decoder is stored in the background.
    expect(build.background).toEqual(['./heic-lazy/libheif.wasm']);
  });

  it('names the cache after the content, so two builds of one commit never share it', () => {
    const name = (worker: string) => /CACHE_VERSION = '([^']*)'/.exec(worker)![1];
    const first = name(stampServiceWorker(source, 'gimpshop-abc', files, install));
    expect(first).toMatch(/^gimpshop-abc-[0-9a-f]{12}$/);
    expect(name(stampServiceWorker(source, 'gimpshop-abc', files, install))).toBe(first);
    expect(name(stampServiceWorker(source, 'gimpshop-abc', new Map([...files, ['assets/app.js', bytes('changed')]]), install))).not.toBe(first);
  });

  it('fails the build rather than ship a worker that could not install', () => {
    expect(() => stampServiceWorker(source, 'v', files, [...install, './assets/missing.js'])).toThrow('./assets/missing.js');
    expect(() => stampServiceWorker("const CACHE_VERSION = 'x';", 'v', files, install)).toThrow('BUILD_FILES');
    expect(() => stampServiceWorker(source, 'v', new Map([...files, ['index.html', bytes('empty')]]), install)).toThrow('index.html');
  });

  it('finds a build that no longer matches its worker', () => {
    const worker = stampServiceWorker(source, 'v', files, install);
    const check = (changes: [string, Uint8Array][], from = worker) => checkStampedServiceWorker(from, new Map([...files, ...changes]), install);
    expect(check([])).toEqual([]);
    expect(check([['assets/app.js.map', bytes('other map')], ['_headers', bytes('other')]])).toEqual([]);
    expect(check([['assets/app.js', bytes('minified later')]])).toEqual([expect.stringContaining('./assets/app.js')]);
    expect(check([['index.html', bytes('<script src="./assets/app.js"></script>\n')]])).toEqual([expect.stringContaining('./ is not')]);
    expect(check([['assets/late.js', bytes('late')]])).toEqual([expect.stringContaining('./assets/late.js')]);
    expect(check([], source)).toEqual([expect.stringContaining('never stamped')]);
    expect(check([], worker.replace('"background":["./heic-lazy/libheif.wasm"]', '"background":[]'))).toEqual([expect.stringContaining('in the background')]);
  });

  it('asks hosts not to edit the page', () => {
    const headers = readFileSync(resolve(import.meta.dirname, '..', 'public', '_headers'), 'utf8');
    for (const path of ['/', '/index.html']) {
      expect(headers.split(`\n${path}\n`)[1].split('\n')[0]).toMatch(/Cache-Control:.*\bno-transform\b/);
    }
  });
});

describe('deriveCacheVersion', () => {
  it('uses the git sha when available', () => {
    expect(deriveCacheVersion('587377c')).toBe('gimpshop-587377c');
  });

  it('falls back to a per-build token when the sha is dev', () => {
    expect(deriveCacheVersion('dev', 1234567890)).toBe(`gimpshop-dev-${(1234567890).toString(36)}`);
  });

  it('produces different fallback tokens for different build seeds', () => {
    expect(deriveCacheVersion('dev', 1)).not.toEqual(deriveCacheVersion('dev', 2));
  });
});

describe('buildPrecacheManifest', () => {
  it('always leads with the shell entries and appends the assets', () => {
    const json = buildPrecacheManifest(['assets/index-abc.js', 'assets/index-xyz.css']);
    const list = JSON.parse(json) as string[];
    expect(list[0]).toBe('./');
    expect(list[1]).toBe('./index.html');
    expect(list).toContain('./assets/index-abc.js');
    expect(list).toContain('./assets/index-xyz.css');
  });

  it('emits deterministic, sorted asset order regardless of input order', () => {
    const a = buildPrecacheManifest(['assets/b.js', 'assets/a.js', 'assets/c.js']);
    const b = buildPrecacheManifest(['assets/c.js', 'assets/a.js', 'assets/b.js']);
    expect(a).toEqual(b);
    const list = JSON.parse(a) as string[];
    expect(list.slice(2)).toEqual(['./assets/a.js', './assets/b.js', './assets/c.js']);
  });

  it('normalises leading ./ and / and de-duplicates entries', () => {
    const list = JSON.parse(
      buildPrecacheManifest(['./assets/x.js', '/assets/x.js', 'assets/x.js']),
    ) as string[];
    expect(list.filter((u) => u === './assets/x.js')).toHaveLength(1);
  });

  it('never double-lists the shell even if passed in explicitly', () => {
    const list = JSON.parse(
      buildPrecacheManifest(['index.html', './index.html', '', 'assets/y.js']),
    ) as string[];
    expect(list.filter((u) => u === './index.html')).toHaveLength(1);
    expect(list.filter((u) => u === './')).toHaveLength(1);
    expect(list).toContain('./assets/y.js');
  });

  it('produces valid JSON ending in a trailing newline', () => {
    const json = buildPrecacheManifest(['assets/z.js']);
    expect(json.endsWith('\n')).toBe(true);
    expect(() => JSON.parse(json)).not.toThrow();
  });

  it('handles an empty asset list (shell only)', () => {
    expect(JSON.parse(buildPrecacheManifest([]))).toEqual(['./', './index.html']);
  });

  it('keeps every on-demand class out of the install precache', () => {
    const list = JSON.parse(
      buildPrecacheManifest([
        'assets/app.js',
        'raw-wasm/libraw-hash.wasm',
        'assets/selfie_multiclass_256x256-abc123.tflite',
        'litert-wasm/litert_wasm_internal.wasm',
        'litert-wasm/litert_wasm_internal.js',
        'agent-lazy/agent-run-abc123.js',
        'lut-lazy/lut-picker-abc123.js',
        'provenance-lazy/pixel-provenance-abc123.js',
        'creative-studio-lazy/workspace-abc123.js',
        'history-recorder-lazy/replay-abc123.js',
        'segmentation-lazy/local-segmentation-abc123.js',
        'agent-brief-lazy/agent-brief-abc123.js',
        'agent-review-lazy/agent-review-abc123.js',
        'agent-project-lazy/agent-project-abc123.js',
        'agent-learn-lazy/agent-learn-abc123.js',
        'design-grammar-lazy/design-grammar-abc123.js',
        'design-delivery-lazy/design-delivery-abc123.js',
        'agent-look-lazy/agent-look-abc123.js',
        'editor-coach-lazy/editor-coach-abc123.js',
        'whole-layer-filters-lazy/whole-layer-filters-abc123.js',
        'project-automation-lazy/project-automation-abc123.js',
        'agent-provider-lazy/agent-provider-abc123.js',
        'heic-lazy/libheif-abc12345.js',
        'heic-lazy/libheif-abc12345.wasm',
      ]),
    ) as string[];
    // The specialist RAW decoder (ADR 0011) and the ~35.6 MB shipped LiteRT
    // runtime + model are fetched on first use, not warmed per deploy.
    expect(list).not.toContain('./raw-wasm/libraw-hash.wasm');
    expect(list.filter(url => url.includes('heic-lazy'))).toEqual([]);
    expect(list).not.toContain('./assets/selfie_multiclass_256x256-abc123.tflite');
    expect(list).not.toContain('./litert-wasm/litert_wasm_internal.wasm');
    expect(list).not.toContain('./litert-wasm/litert_wasm_internal.js');
    expect(list).not.toContain('./agent-lazy/agent-run-abc123.js');
    expect(list).not.toContain('./lut-lazy/lut-picker-abc123.js');
    expect(list).not.toContain('./provenance-lazy/pixel-provenance-abc123.js');
    expect(list).not.toContain('./creative-studio-lazy/workspace-abc123.js');
    expect(list).not.toContain('./history-recorder-lazy/replay-abc123.js');
    expect(list).not.toContain('./segmentation-lazy/local-segmentation-abc123.js');
    // Agent Experience (AX3) reserved family roots: filtered by decision from
    // the day they were reserved, not by omission from the enumeration.
    expect(list).not.toContain('./agent-brief-lazy/agent-brief-abc123.js');
    expect(list).not.toContain('./agent-review-lazy/agent-review-abc123.js');
    expect(list).not.toContain('./agent-project-lazy/agent-project-abc123.js');
    expect(list).not.toContain('./agent-learn-lazy/agent-learn-abc123.js');
    // Designer Team (DT0) reserved family roots, same standard.
    expect(list).not.toContain('./design-grammar-lazy/design-grammar-abc123.js');
    expect(list).not.toContain('./design-delivery-lazy/design-delivery-abc123.js');
    // Canvas Reply (north star §11 item 8) reserved roots, same standard.
    expect(list).not.toContain('./agent-look-lazy/agent-look-abc123.js');
    expect(list).not.toContain('./editor-coach-lazy/editor-coach-abc123.js');
    // The whole-layer CPU filters: the one root whose code already shipped
    // install-precached before it was reserved.
    expect(list).not.toContain('./whole-layer-filters-lazy/whole-layer-filters-abc123.js');
    // The two 2026-09-05 evictions (north-star §11.38), same standard again:
    // both roots carry code that already shipped install-precached.
    expect(list).not.toContain('./project-automation-lazy/project-automation-abc123.js');
    expect(list).not.toContain('./agent-provider-lazy/agent-provider-abc123.js');
    // A lookalike nested below assets is normal install surface, never an
    // unmeasured optional-root exemption.
    expect(JSON.parse(buildPrecacheManifest(['assets/lut-lazy/lookalike.js']))).toContain('./assets/lut-lazy/lookalike.js');
    // Ordinary application code is still install-time cache surface.
    expect(list).toContain('./assets/app.js');
  });

  it('matches only the dedicated RAW decoder path segment', () => {
    expect(isOnDemandRawDecoderAssetPath('raw-wasm/libraw.wasm')).toBe(true);
    expect(isOnDemandRawDecoderAssetPath('assets/raw-wasm/libraw.wasm')).toBe(false);
    expect(isOnDemandRawDecoderAssetPath('assets/raw-wasm-compat.wasm')).toBe(false);
  });

  it('matches the LiteRT runtime root and the model extension, never a hash', () => {
    expect(isOnDemandLocalSegmentationAssetPath('litert-wasm/litert_wasm_internal.wasm')).toBe(true);
    expect(isOnDemandLocalSegmentationAssetPath('./litert-wasm/litert_wasm_internal.js')).toBe(true);
    expect(isOnDemandLocalSegmentationAssetPath('assets/litert-wasm/anything.js')).toBe(false);
    expect(isOnDemandLocalSegmentationAssetPath('assets/selfie-abc123.tflite')).toBe(true);
    expect(isOnDemandLocalSegmentationAssetPath('assets/SELFIE-ABC123.TFLITE')).toBe(true);
    // Neighbouring names must stay cacheable.
    expect(isOnDemandLocalSegmentationAssetPath('assets/litert-wasm-shim.js')).toBe(false);
    expect(isOnDemandLocalSegmentationAssetPath('assets/tflite-loader.js')).toBe(false);
    expect(isOnDemandLocalSegmentationAssetPath('assets/index-abc123.js')).toBe(false);
  });

  it('matches only the reviewed top-level local-segmentation JavaScript root', () => {
    expect(isOnDemandLocalSegmentationJavaScriptAssetPath('segmentation-lazy/local-segmentation-abc.js')).toBe(true);
    expect(isOnDemandLocalSegmentationJavaScriptAssetPath('./segmentation-lazy/litert-runtime-abc.js')).toBe(true);
    expect(isOnDemandLocalSegmentationJavaScriptAssetPath('assets/segmentation-lazy/local-segmentation-abc.js')).toBe(false);
    expect(isOnDemandLocalSegmentationJavaScriptAssetPath('assets/segmentation-lazy-shim.js')).toBe(false);
  });

  it('matches only the stable Agent Run path segment', () => {
    expect(isOnDemandAgentRunAssetPath('agent-lazy/agent-run-abc.js')).toBe(true);
    expect(isOnDemandAgentRunAssetPath('./agent-lazy/agent-run-abc.js')).toBe(true);
    expect(isOnDemandAgentRunAssetPath('assets/agent-lazy/agent-run-abc.js')).toBe(false);
    expect(isOnDemandAgentRunAssetPath('assets/agent-lazy-shim.js')).toBe(false);
    expect(isOnDemandAgentRunAssetPath('assets/agent-run-abc.js')).toBe(false);
  });

  it('matches only the reserved Agent Experience family roots (AX3)', () => {
    expect(isOnDemandAgentBriefAssetPath('agent-brief-lazy/brief-abc123.js')).toBe(true);
    expect(isOnDemandAgentBriefAssetPath('./agent-brief-lazy/brief-abc123.js')).toBe(true);
    // Nested lookalikes and sibling names stay ordinary install surface.
    expect(isOnDemandAgentBriefAssetPath('assets/agent-brief-lazy/x.js')).toBe(false);
    expect(isOnDemandAgentBriefAssetPath('assets/agent-brief-lazy-shim.js')).toBe(false);
    expect(isOnDemandAgentBriefAssetPath('agent-lazy/agent-brief-abc.js')).toBe(false);
    expect(isOnDemandAgentReviewAssetPath('agent-review-lazy/review-abc.js')).toBe(true);
    expect(isOnDemandAgentReviewAssetPath('assets/agent-review-lazy/x.js')).toBe(false);
    expect(isOnDemandAgentReviewAssetPath('assets/agent-review-lazy-shim.js')).toBe(false);
    expect(isOnDemandAgentProjectAssetPath('agent-project-lazy/fanout-abc.js')).toBe(true);
    expect(isOnDemandAgentProjectAssetPath('assets/agent-project-lazy/x.js')).toBe(false);
    expect(isOnDemandAgentProjectAssetPath('assets/agent-project-lazy-shim.js')).toBe(false);
    expect(isOnDemandAgentLearnAssetPath('agent-learn-lazy/ledger-abc.js')).toBe(true);
    expect(isOnDemandAgentLearnAssetPath('assets/agent-learn-lazy/x.js')).toBe(false);
    expect(isOnDemandAgentLearnAssetPath('assets/agent-learn-lazy-shim.js')).toBe(false);
  });

  it('matches all five reserved Designer Team family roots (DT0)', () => {
    // DT0 reserved these in the gate's policy list and the non-Agent budget
    // aggregate but never here; the exclusion held only because vite.config.ts
    // never enumerated the directories either. The filter now implements the
    // policy independently of the enumeration.
    expect(isOnDemandDesignerTeamAssetPath('design-grammar-lazy/grammar-abc.js')).toBe(true);
    expect(isOnDemandDesignerTeamAssetPath('./design-council-lazy/council-abc.js')).toBe(true);
    expect(isOnDemandDesignerTeamAssetPath('design-evaluators-lazy/eval-abc.js')).toBe(true);
    expect(isOnDemandDesignerTeamAssetPath('design-substrate-lazy/substrate-abc.js')).toBe(true);
    expect(isOnDemandDesignerTeamAssetPath('design-delivery-lazy/delivery-abc.js')).toBe(true);
    // Nested lookalikes and sibling names stay ordinary install surface.
    expect(isOnDemandDesignerTeamAssetPath('assets/design-grammar-lazy/x.js')).toBe(false);
    expect(isOnDemandDesignerTeamAssetPath('assets/design-grammar-lazy-shim.js')).toBe(false);
    expect(isOnDemandDesignerTeamAssetPath('design-future-lazy/x.js')).toBe(false);
    expect(isOnDemandDesignerTeamAssetPath('agent-lazy/design-grammar-abc.js')).toBe(false);
  });

  it('matches only the reserved Canvas Reply roots', () => {
    expect(isOnDemandAgentLookAssetPath('agent-look-lazy/look-abc123.js')).toBe(true);
    expect(isOnDemandAgentLookAssetPath('./agent-look-lazy/look-abc123.js')).toBe(true);
    // Nested lookalikes and sibling names stay ordinary install surface.
    expect(isOnDemandAgentLookAssetPath('assets/agent-look-lazy/x.js')).toBe(false);
    expect(isOnDemandAgentLookAssetPath('assets/agent-look-lazy-shim.js')).toBe(false);
    // The Agent Run root is a different root: neither predicate captures the
    // other's directory, so a Look chunk cannot borrow agent-lazy's exemption.
    expect(isOnDemandAgentLookAssetPath('agent-lazy/agent-look-abc.js')).toBe(false);
    expect(isOnDemandAgentRunAssetPath('agent-look-lazy/look-abc.js')).toBe(false);
    expect(isOnDemandEditorCoachAssetPath('editor-coach-lazy/coach-abc123.js')).toBe(true);
    expect(isOnDemandEditorCoachAssetPath('./editor-coach-lazy/coach-abc123.js')).toBe(true);
    expect(isOnDemandEditorCoachAssetPath('assets/editor-coach-lazy/x.js')).toBe(false);
    expect(isOnDemandEditorCoachAssetPath('assets/editor-coach-lazy-shim.js')).toBe(false);
    expect(isOnDemandEditorCoachAssetPath('agent-look-lazy/look-abc.js')).toBe(false);
    expect(isOnDemandAgentLookAssetPath('editor-coach-lazy/coach-abc.js')).toBe(false);
  });

  it('matches only the reviewed recipe runner and provider roots', () => {
    expect(isOnDemandProjectAutomationAssetPath('project-automation-lazy/workspace-abc123.js')).toBe(true);
    expect(isOnDemandProjectAutomationAssetPath('./project-automation-lazy/workspace-abc123.js')).toBe(true);
    expect(isOnDemandProjectAutomationAssetPath('project-automation-lazy-extra/workspace.js')).toBe(false);
    // Nested lookalikes and sibling names stay ordinary install surface.
    expect(isOnDemandProjectAutomationAssetPath('assets/project-automation-lazy/x.js')).toBe(false);
    expect(isOnDemandProjectAutomationAssetPath('assets/project-automation-lazy-shim.js')).toBe(false);
    expect(isOnDemandAgentProviderAssetPath('agent-provider-lazy/protocol-abc123.js')).toBe(true);
    expect(isOnDemandAgentProviderAssetPath('./agent-provider-lazy/protocol-abc123.js')).toBe(true);
    expect(isOnDemandAgentProviderAssetPath('assets/agent-provider-lazy/x.js')).toBe(false);
    expect(isOnDemandAgentProviderAssetPath('assets/agent-provider-lazy-shim.js')).toBe(false);
    // The provider seat is charged to the non-Agent aggregate and its
    // directory is its own: `agent-lazy/` must not capture it, nor it them.
    expect(isOnDemandAgentRunAssetPath('agent-provider-lazy/protocol-abc.js')).toBe(false);
    expect(isOnDemandAgentProviderAssetPath('agent-lazy/agent-provider-abc.js')).toBe(false);
    expect(isOnDemandAgentProviderAssetPath('project-automation-lazy/workspace-abc.js')).toBe(false);
    expect(isOnDemandProjectAutomationAssetPath('agent-provider-lazy/protocol-abc.js')).toBe(false);
  });

  it('matches the whole-layer filter root without capturing the precached pixel-ops chunk', () => {
    expect(isOnDemandWholeLayerFiltersAssetPath('whole-layer-filters-lazy/filters-abc123.js')).toBe(true);
    expect(isOnDemandWholeLayerFiltersAssetPath('./whole-layer-filters-lazy/filters-abc123.js')).toBe(true);
    // The load-bearing negative: `whole-layer-pixel-ops` keeps the Layer >
    // Merge float-pyramid trio and MUST stay install-precached. It lives under
    // assets/ as an ordinary chunk file, and no prefix of this predicate may
    // reach it.
    expect(isOnDemandWholeLayerFiltersAssetPath('assets/whole-layer-pixel-ops-abc123.js')).toBe(false);
    expect(isOnDemandWholeLayerFiltersAssetPath('whole-layer-pixel-ops-abc123.js')).toBe(false);
    // Nested lookalikes and sibling names stay ordinary install surface.
    expect(isOnDemandWholeLayerFiltersAssetPath('assets/whole-layer-filters-lazy/x.js')).toBe(false);
    expect(isOnDemandWholeLayerFiltersAssetPath('assets/whole-layer-filters-lazy-shim.js')).toBe(false);
    expect(isOnDemandWholeLayerFiltersAssetPath('agent-look-lazy/look-abc.js')).toBe(false);
    expect(isOnDemandAgentLookAssetPath('whole-layer-filters-lazy/filters-abc.js')).toBe(false);
    expect(isOnDemandEditorCoachAssetPath('whole-layer-filters-lazy/filters-abc.js')).toBe(false);
  });

  it('matches only reviewed picker and provenance path segments', () => {
    expect(isOnDemandLutPickerAssetPath('lut-lazy/lut-picker-abc.js')).toBe(true);
    expect(isOnDemandLutPickerAssetPath('assets/lut-lazy/lut-picker-abc.js')).toBe(false);
    expect(isOnDemandLutPickerAssetPath('assets/lut-lazy-shim.js')).toBe(false);
    expect(isOnDemandPixelProvenanceAssetPath('provenance-lazy/pixel-provenance-abc.js')).toBe(true);
    expect(isOnDemandPixelProvenanceAssetPath('assets/provenance-lazy/pixel-provenance-abc.js')).toBe(false);
    expect(isOnDemandPixelProvenanceAssetPath('assets/provenance-lazy-shim.js')).toBe(false);
    expect(isOnDemandCreativeStudioAssetPath('creative-studio-lazy/workspace-abc.js')).toBe(true);
    expect(isOnDemandCreativeStudioAssetPath('assets/creative-studio-lazy/workspace-abc.js')).toBe(false);
    expect(isOnDemandCreativeStudioAssetPath('assets/creative-studio-lazy-shim.js')).toBe(false);
    expect(isOnDemandHistoryRecorderAssetPath('history-recorder-lazy/replay-abc.js')).toBe(true);
    expect(isOnDemandHistoryRecorderAssetPath('assets/history-recorder-lazy/replay-abc.js')).toBe(false);
    expect(isOnDemandHistoryRecorderAssetPath('assets/history-recorder-lazy-shim.js')).toBe(false);
  });

});

describe('standalonePrecachePaths', () => {
  it('warms the app deterministically while leaving segmentation and Agent Run on demand', () => {
    const a = standalonePrecachePaths(
      ['selfie-abc123.tflite', 'app-def456.js', 'index-ghi789.css'],
      ['litert_wasm_internal.wasm', 'litert_wasm_internal.js'],
      ['agent-run-jkl012.js'],
    );
    const b = standalonePrecachePaths(
      ['index-ghi789.css', 'app-def456.js', 'selfie-abc123.tflite'],
      ['litert_wasm_internal.js', 'litert_wasm_internal.wasm'],
      ['agent-run-jkl012.js'],
    );
    expect(a).toBe(b);
    // The ~16.4 MB model and the ~18.7 MB reachable LiteRT WASM set are deliberately
    // absent: the fetch handler caches them on first use instead of every
    // client re-downloading them on every deploy.
    expect(JSON.parse(a)).toEqual([
      './',
      './index.html',
      './assets/app-def456.js',
      './assets/index-ghi789.css',
    ]);
  });

  it('omits the recorder root whether it is absent or emitted', () => {
    const absent = JSON.parse(standalonePrecachePaths(['app.js'], [], [], {})) as string[];
    const present = JSON.parse(standalonePrecachePaths(
      ['app.js'], [], [], { historyRecorder: ['replay-abc.js'] },
    )) as string[];
    expect(absent.some((path) => path.includes('history-recorder-lazy/'))).toBe(false);
    expect(present.some((path) => path.includes('history-recorder-lazy/'))).toBe(false);
  });

  it('omits segmentation JavaScript without granting nested lookalikes an exemption', () => {
    const list = JSON.parse(standalonePrecachePaths(
      ['app.js', 'segmentation-lazy/lookalike.js'], [], [], { segmentation: ['local-segmentation-abc.js'] },
    )) as string[];
    expect(list).not.toContain('./segmentation-lazy/local-segmentation-abc.js');
    expect(list).toContain('./assets/segmentation-lazy/lookalike.js');
  });

  it('enumerates and omits every reserved Agent Experience family root (AX3)', () => {
    // Enumerated so the exclusion is PROVEN by the pure builder, not
    // accidental-by-omission; filtered so the proof holds.
    const list = JSON.parse(standalonePrecachePaths(
      ['app.js', 'agent-brief-lazy/lookalike.js'], [], [], {
        agentBrief: ['brief-abc123.js'],
        agentReview: ['review-abc123.js'],
        agentProject: ['fanout-abc123.js'],
        agentLearn: ['ledger-abc123.js'],
      },
    )) as string[];
    expect(list).not.toContain('./agent-brief-lazy/brief-abc123.js');
    expect(list).not.toContain('./agent-review-lazy/review-abc123.js');
    expect(list).not.toContain('./agent-project-lazy/fanout-abc123.js');
    expect(list).not.toContain('./agent-learn-lazy/ledger-abc123.js');
    expect(list.some((path) => path.includes('agent-brief-lazy/brief'))).toBe(false);
    // A nested lookalike below assets/ is ordinary install surface.
    expect(list).toContain('./assets/agent-brief-lazy/lookalike.js');
    expect(list).toContain('./assets/app.js');
  });

  it('enumerates and omits both reserved Canvas Reply roots', () => {
    // Enumerated while still empty for the AX reason above: the exclusion is
    // then PROVEN by the pure builder rather than accidental-by-omission. If
    // vite.config.ts stopped passing these keys the assertions below would
    // still pass vacuously, which is why the enumeration itself is asserted by
    // scripts/vite.config.chunk-policy.test.ts.
    const list = JSON.parse(standalonePrecachePaths(
      ['app.js', 'agent-look-lazy/nested.js', 'editor-coach-lazy/nested.js'], [], [], {
        agentLook: ['look-abc123.js'],
        editorCoach: ['coach-abc123.js'],
      },
    )) as string[];
    expect(list).not.toContain('./agent-look-lazy/look-abc123.js');
    expect(list).not.toContain('./editor-coach-lazy/coach-abc123.js');
    expect(list.some((path) => path.includes('agent-look-lazy/look'))).toBe(false);
    expect(list.some((path) => path.includes('editor-coach-lazy/coach'))).toBe(false);
    // Nested lookalikes below assets/ stay ordinary install surface.
    expect(list).toContain('./assets/agent-look-lazy/nested.js');
    expect(list).toContain('./assets/editor-coach-lazy/nested.js');
    expect(list).toContain('./assets/app.js');
  });

  it('enumerates and omits the whole-layer filter root', () => {
    const list = JSON.parse(standalonePrecachePaths(
      ['app.js', 'whole-layer-pixel-ops-abc123.js', 'whole-layer-filters-lazy/nested.js'], [], [], {
        wholeLayerFilters: ['filters-abc123.js'],
      },
    )) as string[];
    expect(list).not.toContain('./whole-layer-filters-lazy/filters-abc123.js');
    expect(list.some((path) => path.includes('whole-layer-filters-lazy/filters'))).toBe(false);
    // The Merge float-pyramid chunk is NOT what moved: it must still be warmed
    // at install so Layer > Merge keeps working on a cold offline open.
    expect(list).toContain('./assets/whole-layer-pixel-ops-abc123.js');
    expect(list).toContain('./assets/whole-layer-filters-lazy/nested.js');
    expect(list).toContain('./assets/app.js');
  });

  it('keeps the Jobs dialog out of the install precache while its root is still enumerated', () => {
    const emitted = ['automation-jobs-dialog-abc123.js'];
    const list = JSON.parse(standalonePrecachePaths(['app.js', 'AutomationWorkspaceHost-abc123.js', 'automation-jobs-dialog-lazy/nested.js'], [], [], {
      automationJobsDialog: emitted,
    })) as string[];
    // Opened only from the Jobs launcher through a dynamic import: built and served, never warmed at install.
    expect(emitted).toHaveLength(1);
    expect(list).not.toContain('./automation-jobs-dialog-lazy/automation-jobs-dialog-abc123.js');
    expect(list.some((path) => path.startsWith('./automation-jobs-dialog-lazy/'))).toBe(false);
    // The host that opens it stays installed, and a nested lookalike under assets is install surface.
    expect(list).toContain('./assets/AutomationWorkspaceHost-abc123.js');
    expect(list).toContain('./assets/automation-jobs-dialog-lazy/nested.js');
    const raw = JSON.parse(buildPrecacheManifest(['automation-jobs-dialog-lazy/automation-jobs-dialog-abc123.js', 'assets/app.js'])) as string[];
    expect(raw).toEqual(['./', './index.html', './assets/app.js']);
  });

  it('keeps the desktop host out of the install precache but keeps its web neighbour', () => {
    const list = JSON.parse(buildPrecacheManifest([
      'desktop-host-lazy/desktopPlatformHost-abc123.js',
      'assets/platformHost-abc123.js',
      'assets/desktop-host-lazy/lookalike.js',
    ])) as string[];
    expect(list).not.toContain('./desktop-host-lazy/desktopPlatformHost-abc123.js');
    expect(list).toContain('./assets/platformHost-abc123.js');
    // Only the exact top-level root is excluded; a lookalike nested below assets is install surface.
    expect(list).toContain('./assets/desktop-host-lazy/lookalike.js');
  });

  it('enumerates and omits the recipe runner and provider roots', () => {
    const list = JSON.parse(standalonePrecachePaths(
      [
        'app.js',
        'project-automation-lazy-extra/workspace.js',
        'project-automation-lazy/nested.js',
        'agent-provider-lazy/nested.js',
      ], [], [], {
        projectAutomation: ['project-automation-abc123.js'],
        agentProvider: ['agent-provider-abc123.js'],
      },
    )) as string[];
    expect(list).not.toContain('./project-automation-lazy/project-automation-abc123.js');
    expect(list).not.toContain('./agent-provider-lazy/agent-provider-abc123.js');
    expect(list.some((path) => path.includes('project-automation-lazy/project-automation'))).toBe(false);
    expect(list.some((path) => path.includes('agent-provider-lazy/agent-provider'))).toBe(false);
    // Only the exact top-level roots are excluded from install precache.
    expect(list).toContain('./assets/project-automation-lazy/nested.js');
    expect(list).toContain('./assets/agent-provider-lazy/nested.js');
    expect(list).toContain('./assets/project-automation-lazy-extra/workspace.js');
    expect(list).toContain('./assets/app.js');
  });

  it('omits first-use method and canvas extension chunks from install while retaining assets lookalikes', () => {
    const list = JSON.parse(standalonePrecachePaths(
      ['app.js', 'project-method-lazy/nested.js'], [], [], {
        projectMethod: ['project-method-abc123.js', 'project-method-contracts-def456.js'],
        canvasExtension: ['canvas-extension-abc123.js'],
      },
    )) as string[];
    expect(list).toEqual(['./', './index.html', './assets/app.js', './assets/project-method-lazy/nested.js']);
  });

  it('omits Catalogue Check from install precache while retaining assets lookalikes', () => {
    const list = JSON.parse(standalonePrecachePaths(['app.js', 'catalogue-check-lazy/nested.js'], [], [], {
      catalogueCheck: ['catalogue-check-abc123.js'],
    }));
    expect(list).toEqual(['./', './index.html', './assets/app.js', './assets/catalogue-check-lazy/nested.js']);
  });

  it('omits optional editor surfaces while retaining the installed save and History code and the save conflict', () => {
    const list = JSON.parse(standalonePrecachePaths(['editor-core.js', 'saveProjectEdit.js'], [], [], {
      automationPanel: ['automation-panel-abc123.js'],
      clearHistory: ['clear-history-def456.js'],
      projectPhotoConflict: ['project-photo-conflict-ghi789.js'],
    }));
    expect(list).toEqual(['./', './index.html', './assets/editor-core.js', './assets/saveProjectEdit.js', './project-photo-conflict-lazy/project-photo-conflict-ghi789.js']);
  });

  it('precaches the first-open decoder, the recovery and export workers and their codec chunks without warming optional workers', () => {
    for (const hash of ['Dqz0QmXG', '-9_aB4de']) {
      const list = JSON.parse(standalonePrecachePaths(['app.js', 'worker-codec-core.js'], [], [], {
        worker: [
          `codec-worker-decode-${hash}.js`,
          `codec-worker-pack-${hash}.js`,
          `codec-worker-export-${hash}.js`,
          `codec-worker-recovery-${hash}.js`,
          `wholeLayerKernels-${hash}.js`,
          `nested/codec-worker-decode-${hash}.js`,
        ],
        imageCodecs: [`image-codecs-${hash}.js`, `export-jpeg-encoder-${hash}.js`],
      }));
      expect(list).toEqual([
        './',
        './index.html',
        './assets/app.js',
        './assets/worker-codec-core.js',
        `./image-codecs-lazy/export-jpeg-encoder-${hash}.js`,
        `./image-codecs-lazy/image-codecs-${hash}.js`,
        `./worker-lazy/codec-worker-decode-${hash}.js`,
        `./worker-lazy/codec-worker-export-${hash}.js`,
        `./worker-lazy/codec-worker-recovery-${hash}.js`,
      ]);
    }
  });

  it('precaches the selection fill worker, so a first fill works offline', () => {
    const list = JSON.parse(standalonePrecachePaths(['app.js'], [], [], {
      worker: ['selectionFill.worker-Dqz0QmXG.js', 'wandSelect.worker-Dqz0QmXG.js', 'nested/selectionFill.worker-Dqz0QmXG.js'],
    }));
    expect(list).toEqual(['./', './index.html', './assets/app.js', './worker-lazy/selectionFill.worker-Dqz0QmXG.js', './worker-lazy/wandSelect.worker-Dqz0QmXG.js']);
  });

  it('matches the worker-build root without capturing a nested lookalike', () => {
    expect(isOnDemandWorkerAssetPath('worker-lazy/wholeLayerKernels-abc123.js')).toBe(true);
    expect(isOnDemandWorkerAssetPath('./worker-lazy/wholeLayerKernels-abc123.js')).toBe(true);
    // Vite takes the worker entry, chunk and asset names from ONE output
    // config, so all three kinds land under this one root and all three must
    // match here: a dependency chunk and a referenced asset, not just an entry.
    expect(isOnDemandWorkerAssetPath('worker-lazy/seamCarving-abc123.js')).toBe(true);
    expect(isOnDemandWorkerAssetPath('worker-lazy/kernelTable-abc123.bin')).toBe(true);
    // Exact top-level root only, like every predicate above.
    expect(isOnDemandWorkerAssetPath('assets/worker-lazy/x.js')).toBe(false);
    expect(isOnDemandWorkerAssetPath('assets/worker-lazy-shim.js')).toBe(false);
    expect(isOnDemandWorkerAssetPath('assets/app.js')).toBe(false);
    // The load-bearing negative: sw.js is the SERVICE worker, a reviewed
    // top-level artifact this root must never claim and that the install
    // manifest handles on its own terms.
    expect(isOnDemandWorkerAssetPath('sw.js')).toBe(false);
    // No neighbouring root claims worker output, and it claims none of theirs.
    expect(isOnDemandAgentRunAssetPath('worker-lazy/wholeLayerKernels-abc.js')).toBe(false);
    expect(isOnDemandWholeLayerFiltersAssetPath('worker-lazy/wholeLayerKernels-abc.js')).toBe(false);
    expect(isOnDemandWorkerAssetPath('whole-layer-filters-lazy/filters-abc.js')).toBe(false);
  });

  it('enumerates and omits the worker-build root', () => {
    // This is the root Vite fills by DEFAULT with install-precached output:
    // worker file names come from config.worker.rollupOptions.output, a second
    // output config none of the main build's chunk routing governs, whose own
    // default is assets/. Enumerated by vite.config.ts and filtered here, so
    // the exclusion is proven by the pure builder rather than resting on the
    // builder never being handed the directory — the DT0 mistake.
    const list = JSON.parse(standalonePrecachePaths(
      ['app.js', 'worker-lazy/nested.js'], [], [], {
        worker: ['wholeLayerKernels-abc123.js', 'seamCarving-abc123.js'],
      },
    )) as string[];
    expect(list).not.toContain('./worker-lazy/wholeLayerKernels-abc123.js');
    expect(list).not.toContain('./worker-lazy/seamCarving-abc123.js');
    expect(list.some((path) => path.startsWith('./worker-lazy/'))).toBe(false);
    // A nested lookalike below assets/ stays ordinary install surface.
    expect(list).toContain('./assets/worker-lazy/nested.js');
    expect(list).toContain('./assets/app.js');
  });
});


describe('marketplace first-use assets', () => {
  it('never precaches the batch or the shared numerical leaf', () => {
    const paths = ['marketplace-batch-lazy/marketplace-batch-a.js', 'marketplace-batch-lazy/marketplace-color-difference-b.js'];
    const manifest = JSON.parse(buildPrecacheManifest(['assets/index-a.js', ...paths])) as string[];
    expect(manifest).toContain('./assets/index-a.js');
    for (const path of paths) expect(manifest).not.toContain('./' + path);
    expect(JSON.parse(standalonePrecachePaths(['index-a.js'], [], [], { marketplaceBatch: ['marketplace-batch-a.js', 'marketplace-color-difference-b.js'] }))).toEqual(manifest);
  });
});


describe('Photoshop first-use cache policy', () => {
  it('excludes codec and vendor roots while keeping the shell installable', () => {
    const manifest = standalonePrecachePaths(['index-123.js'], [], [], {
      photoshop: ['photoshop-123.js'], photoshopVendor: ['photoshop-vendor-123.js'],
    });
    expect(JSON.parse(manifest)).toEqual(['./', './index.html', './assets/index-123.js']);
    expect(JSON.parse(buildPrecacheManifest([
      'assets/index-123.js', 'photoshop-lazy/photoshop-123.js',
      './photoshop-vendor-lazy/photoshop-vendor-123.js',
    ]))).toEqual(['./', './index.html', './assets/index-123.js']);
  });
});

it('excludes the first-use duplicate review chunk from install precache', () => {
  expect(JSON.parse(standalonePrecachePaths(['app.js'], [], [], { projectDuplicates: ['review.js'] })))
    .toEqual(['./', './index.html', './assets/app.js']);
  expect(JSON.parse(buildPrecacheManifest(['project-duplicates-lazy/review.js'])))
    .toEqual(['./', './index.html']);
});

it('excludes the first-use product families chunk from install precache', () => {
  expect(JSON.parse(standalonePrecachePaths(['app.js'], [], [], { projectFamilies: ['families.js'] })))
    .toEqual(['./', './index.html', './assets/app.js']);
  expect(JSON.parse(buildPrecacheManifest(['project-families-lazy/families.js'])))
    .toEqual(['./', './index.html']);
});

describe('sw-preload', () => {
interface CacheQueryEvent {
  data: { type: string; urls: unknown };
  ports: { postMessage: (value: boolean) => void }[];
  waitUntil: (promise: Promise<void>) => void;
}

function workerQuery(cached: ReadonlySet<string>) {
  // Like a browser, every listener of a type runs: sw.js answers messages in more than one place.
  const handlers: { type: string; handler: (event: CacheQueryEvent) => void }[] = [];
  const match = vi.fn(async (url: string) => cached.has(url) ? { status: 200 } : undefined);
  const open = vi.fn(async () => ({ match }));
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self: {
      addEventListener: (type: string, handler: (event: CacheQueryEvent) => void) => handlers.push({ type, handler }),
      location: { origin: 'https://editor.test' },
      registration: { scope: 'https://editor.test/' },
    },
    caches: { open }, URL,
  });
  return {
    open, match,
    async query(urls: unknown, type = 'GIMPSHOP_PRELOAD_CACHED') {
      const postMessage = vi.fn();
      const waiting: Promise<void>[] = [];
      for (const { type: listened, handler } of handlers) {
        if (listened === 'message') handler({ data: { type, urls }, ports: [{ postMessage }], waitUntil: (promise) => { waiting.push(promise); } });
      }
      await Promise.all(waiting);
      return postMessage;
    },
  };
}

describe('worker preload cache query', () => {
  const url = 'https://editor.test/assets/editor.js';
  it('admits only complete closures in the active cache, with the same Vary policy as fetch', async () => {
    const worker = workerQuery(new Set([url]));
    expect(await worker.query([url])).toHaveBeenCalledWith(true);
    expect(worker.open).toHaveBeenCalledWith(`gimpshop-shell:${encodeURIComponent('https://editor.test/')}:gimpshop-dev`);
    expect(worker.match).toHaveBeenCalledWith(url, { ignoreVary: true });
    expect(await worker.query([url, 'https://editor.test/agent-lazy/run.js'])).toHaveBeenCalledWith(false);
  });

  it.each([null, ['https://foreign.test/run.js'], [url + '?token=secret'], [5], ['invalid'], Array(2049).fill(url)])('refuses invalid query %s without opening the cache', async (urls) => {
    const worker = workerQuery(new Set([url]));
    expect(await worker.query(urls)).toHaveBeenCalledWith(false);
    expect(worker.open).not.toHaveBeenCalled();
  });

  it('ignores unrelated messages and refuses storage errors', async () => {
    const worker = workerQuery(new Set([url]));
    expect(await worker.query([url], 'unrelated')).not.toHaveBeenCalled();
    worker.open.mockRejectedValueOnce(new Error('storage unavailable'));
    expect(await worker.query([url])).toHaveBeenCalledWith(false);
  });
});

describe('Vite preload integration', () => {
  it('includes emitted singleton targets without changing HTML or resurrecting removed CSS chunks', async () => {
    const plugin = offlinePreloadPlugin();
    if (typeof plugin.config !== 'function' || typeof plugin.generateBundle !== 'function') throw new Error('Expected build hooks');
    const config = await Reflect.apply(plugin.config, {}, [{}, { command: 'build', mode: 'production' }]);
    const resolve = config.build.modulePreload.resolveDependencies;
    Reflect.apply(plugin.generateBundle, {}, [{}, { leaf: { type: 'chunk', fileName: 'agent-lazy/leaf.js', imports: [], dynamicImports: [], isEntry: false, code: '' } }]);
    expect(resolve('agent-lazy/leaf.js', [], { hostType: 'js' })).toEqual(['agent-lazy/leaf.js']);
    expect(resolve('agent-lazy/leaf.js', ['agent-lazy/leaf.js', 'assets/shared.js'], { hostType: 'js' })).toEqual(['agent-lazy/leaf.js']);
    expect(resolve('agent-lazy/leaf.js', ['agent-lazy/leaf.js', 'assets/shared.js'], { hostType: 'html' })).toEqual(['agent-lazy/leaf.js', 'assets/shared.js']);
    expect(resolve('removed-css.js', [], { hostType: 'js' })).toEqual([]);
    expect(resolve('agent-lazy/leaf.js', [], { hostType: 'html' })).toEqual([]);
  });

  it('finds every file a lazy part needs: a page in one table, a worker in the files themselves', async () => {
    const chunk = (fileName: string, imports: string[], dynamicImports: string[] = [], facadeModuleId: string | null = null) => ({
      type: 'chunk', fileName, imports, dynamicImports, facadeModuleId, isEntry: facadeModuleId !== null, map: { mappings: 'AAAA' },
      code: imports.map((name) => `import{a}from"../${name}";`).join('') + 'import("../lazy/other.js");',
    });
    const page = chunk('assets/page.js', ['assets/boot.js'], ['lazy/panel.js', 'lazy/alone.js'], '/repo/index.html');
    const chunks = [
      page, chunk('assets/worker.js', [], ['lazy/panel.js'], '/repo/codec.worker.ts'), chunk('assets/boot.js', []), chunk('assets/core.js', []),
      chunk('lazy/panel.js', ['assets/core.js', 'lazy/parts.js']), chunk('lazy/parts.js', ['assets/core.js']), chunk('lazy/alone.js', ['assets/boot.js']),
    ];
    const plugin = offlinePreloadPlugin();
    if (typeof plugin.generateBundle !== 'function') throw new Error('Expected a build hook');
    Reflect.apply(plugin.generateBundle, {}, [{}, Object.fromEntries(chunks.map((entry) => [entry.fileName, entry]))]);
    // The panel's own import of core comes along with its parts, so it is not written.
    expect(page.code).toMatch(/^globalThis\.gimpshopLazyFiles\("assets\/core;lazy\/panel,2;lazy\/parts,0",new URL\("\.\.\/",import\.meta\.url\)\.href\);\nimport/u);
    expect(page.map.mappings).toBe(';AAAA');
    expect(() => Reflect.apply(plugin.generateBundle as () => void, {}, [{}, { odd: { ...chunk('odd.js', ['lazy/parts.js']), code: '' } }])).toThrow('odd.js');

    const url = (name: string) => `https://editor.test/${name}`;
    const load = async (files: readonly string[]) => [...files].sort();
    const refuse = (error: unknown) => Promise.reject(error);
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (from: string) => {
      asked.push(from);
      return new Response(chunks.find(({ fileName }) => url(fileName) === from)?.code, { headers: { 'content-type': 'text/javascript' } });
    });
    const needed = ['assets/core.js', 'lazy/panel.js', 'lazy/parts.js'].map(url);
    const importLine = /\b(?:from|import)\s*"(\.{1,2}\/[^"]+\.js)"/gu;
    try {
      for (const scope of [undefined, {}]) {
        vi.resetModules();
        vi.stubGlobal('document', scope);
        const { loadWithCachedPreload, takeLazyFileTable } = await import('@/lib/platform/swPreload');
        if (scope) takeLazyFileTable(/"([^"]+)"/u.exec(page.code)![1], url(''));
        await expect(loadWithCachedPreload(load, [url('lazy/panel.js')], refuse, importLine)).resolves.toEqual(needed);
        expect(asked.splice(0).sort()).toEqual(needed);
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it('never calls the preload or import on a cache miss, and permits cached and online loads', async () => {
    const transform = offlinePreloadPlugin().transform;
    if (typeof transform !== 'function') throw new Error('Expected a transform function');
    const result = await Reflect.apply(transform, {}, [
      'const assetsURL = (dep, importer) => new URL(dep, importer).href; export const __vitePreload = (load) => load().catch(error => { captureError(error); throw error; });',
      '\0vite/preload-helper.js',
    ]);
    const requireCachedPreload = vi.fn(async (_urls: string[]) => undefined);
    const context = {
      navigator: { onLine: false }, document: { baseURI: 'https://editor.test/' }, URL,
      captureError: vi.fn(),
      loadWithCachedPreload: (load: () => Promise<string>, urls: string[], unavailable: (error: unknown) => Promise<string>) =>
        context.navigator.onLine ? load() : requireCachedPreload(urls).then(load, unavailable),
      preload: null as unknown as (load: () => Promise<string>, deps: string[], importer: string) => Promise<string>,
    };
    runInNewContext(result.code.replace(/^import[^\n]+\n/u, '').replace('export const __vitePreload =', 'globalThis.preload ='), context);
    const load = vi.fn(async () => 'loaded');
    requireCachedPreload.mockRejectedValueOnce(new Error('uncached'));
    await expect(context.preload(load, ['../agent-lazy/run.js'], 'https://editor.test/assets/entry.js')).rejects.toThrow('uncached');
    expect(load).not.toHaveBeenCalled();
    expect(context.captureError).toHaveBeenCalledTimes(1);
    expect(requireCachedPreload).toHaveBeenCalledWith(['https://editor.test/agent-lazy/run.js']);
    await expect(context.preload(load, ['../agent-lazy/run.js'], 'https://editor.test/assets/entry.js')).resolves.toBe('loaded');
    expect(load).toHaveBeenCalledTimes(1);
    requireCachedPreload.mockClear();
    context.navigator.onLine = true;
    await expect(context.preload(load, [], 'https://editor.test/assets/entry.js')).resolves.toBe('loaded');
    expect(load).toHaveBeenCalledTimes(2);
    expect(requireCachedPreload).not.toHaveBeenCalled();
  });

  it('preflights a module worker without invoking the DOM preload helper', async () => {
    const transform = offlinePreloadPlugin().transform;
    if (typeof transform !== 'function') throw new Error('Expected a transform function');
    const result = await Reflect.apply(transform, {}, [
      'const assetsURL = (dep, importer) => new URL(dep, importer).href; export const __vitePreload = () => { throw new Error("DOM helper reached"); };',
      '\0vite/preload-helper.js',
    ]);
    const preflight = vi.fn().mockRejectedValueOnce(new Error('uncached')).mockResolvedValue(undefined);
    const context = {
      URL,
      loadWithCachedPreload: (load: () => Promise<string>, urls: string[], unavailable: (error: unknown) => Promise<string>) => preflight(urls).then(load, unavailable),
      preload: null as unknown as (load: () => Promise<string>, deps: string[], importer: string) => Promise<string>,
    };
    runInNewContext(result.code.replace(/^import[^\n]+\n/u, '').replace('export const __vitePreload =', 'globalThis.preload ='), context);
    const load = vi.fn(async () => 'ready');
    await expect(context.preload(load, ['../worker-lazy/codec.js'], 'https://editor.test/assets/worker.js')).rejects.toThrow('uncached');
    expect(load).not.toHaveBeenCalled();
    await expect(context.preload(load, ['../worker-lazy/codec.js'], 'https://editor.test/assets/worker.js')).resolves.toBe('ready');
    expect(preflight).toHaveBeenLastCalledWith(['https://editor.test/worker-lazy/codec.js']);
  });

  it('guards the generated helper without replacing Vite resource loading or touching other modules', async () => {
    const plugin = offlinePreloadPlugin();
    const transform = plugin.transform;
    if (typeof transform !== 'function') throw new Error('Expected a transform function');
    const invoke = (source: string, id: string) => Reflect.apply(transform, {}, [source, id]);
    expect(await invoke('export const normal = 1;', 'normal.ts')).toBeUndefined();
    const result = await invoke('export const __vitePreload = function(load) { return load(); }', '\0vite/preload-helper.js');
    expect(result.code).toContain('const vitePreload = function(load) { return load(); }');
    expect(result.code).toContain("loadWithCachedPreload((files) => typeof document === 'undefined' ? load() : vitePreload(load, files, importer)");
    expect(result.code).toContain('(deps || []).map');
    expect(result.code).toContain("error => typeof document === 'undefined' ? Promise.reject(error) : vitePreload(() => Promise.reject(error), [], importer)");
    expect(() => invoke('changed helper', '\0vite/preload-helper.js')).toThrow('Vite preload helper changed');
  });
});

describe('worker activation', () => {
  it('drops only obsolete build caches in the worker’s own scope', async () => {
    const handlers = new Map<string, (event: { waitUntil: (promise: Promise<void>) => void }) => void>();
    const scope = 'https://editor.test/photos/';
    const version = 'gimpshop-ff38c6b62';
    const active = `gimpshop-shell:${encodeURIComponent(scope)}:${version}`;
    const obsolete = `gimpshop-shell:${encodeURIComponent(scope)}:gimpshop-de063aadd`;
    const keys = new Set([
      active,
      obsolete,
      'catalogue-viewer-test-offline-v1',
      'gimpshop-local-models-v1',
      'gimpshop-de063aadd',
      `gimpshop-shell:${encodeURIComponent('https://editor.test/photos/archive/')}:gimpshop-de063aadd`,
      `gimpshop-shell:${encodeURIComponent('https://editor.test/')}:gimpshop-dev`,
    ]);
    const remove = vi.fn(async (key: string) => keys.delete(key));
    const claim = vi.fn(async () => undefined);
    const worker = rewriteServiceWorkerVersion(readFileSync('public/sw.js', 'utf8'), version);
    runInNewContext(worker, {
      self: { addEventListener: (type: string, handler: (event: { waitUntil: (promise: Promise<void>) => void }) => void) => handlers.set(type, handler),
        registration: { scope }, clients: { claim, matchAll: async () => [] } },
      caches: { keys: async () => [...keys], delete: remove, open: async () => ({ put: async () => undefined }) }, Response, URL,
    });
    const activate = handlers.get('activate');
    if (!activate) throw new Error('Expected a worker activation handler');
    await new Promise<void>((resolve) => activate({ waitUntil: resolve }));
    expect(claim).toHaveBeenCalledOnce();
    expect(keys.has('catalogue-viewer-test-offline-v1')).toBe(true);
    expect(remove.mock.calls).toEqual([[obsolete]]);
  });
});
});

describe('hosted-kill-switch-caches', () => {
  it('the hosted kill-switch worker clears shell caches and keeps downloaded models', async () => {
    const names = new Set(['gimpshop-shell:scope:gimpshop-abc1234', 'gimpshop-room-test:scope', 'gimpshop-v2', 'gimpshop-local-models-v1', 'other-app']);
    const listeners = new Map<string, (event: { waitUntil: (work: Promise<unknown>) => void }) => void>();
    const self = {
      addEventListener: (type: string, listener: (event: { waitUntil: (work: Promise<unknown>) => void }) => void) => listeners.set(type, listener),
      skipWaiting: vi.fn(async () => undefined),
      registration: { unregister: vi.fn(async () => true) },
      clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []) },
    };
    const caches = { keys: async () => [...names], delete: async (name: string) => names.delete(name) };
    new Function('self', 'caches', hostedServiceWorkerKillSwitch)(self, caches);
    let work: Promise<unknown> | undefined;
    listeners.get('activate')?.({ waitUntil: (pending) => { work = pending; } });
    await work;
    expect([...names].sort()).toEqual(['gimpshop-local-models-v1', 'other-app']);
    expect(self.registration.unregister).toHaveBeenCalledOnce();
  });
});
