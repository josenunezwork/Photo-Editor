// Pins the desktop package: step order, held-out refusal, a token-free environment, and a config
// that never publishes or notarises, signs ad hoc, and carries every fuse value.

import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { build } from 'esbuild';
import { encode } from 'jpeg-js';
import { load } from 'js-yaml';
import { describe, expect, it, afterEach, beforeEach } from 'vitest';

import { EXPECTED_FUSES, PRODUCT_NAME, VITE_CLI, asarPaths, failedChecks, filesNaming, isHoldoutPath, missingChecks, openArgs, packageEnv, packagePlan, updaterFindings } from './packagePlan.mjs';
import {
  ENGINE_BANNER,
  engineBuildOptions,
  engineFiles,
  engineLayout,
  importWarnings,
  isHoldoutPath as isHoldoutPath2,
} from './buildEngine.mjs';
import { tmpdir } from 'node:os';
import { buildPhotosPicker, findSwiftc, pickerCompileArgs, PICKER_NAME } from './buildPhotosPicker.mjs';

const here = nodePath.dirname(fileURLToPath(import.meta.url));
const desktopDir = nodePath.resolve(here, '..');
const root = nodePath.dirname(desktopDir);

type Config = Record<string, unknown> & { electronFuses?: Record<string, unknown>; mac?: Record<string, unknown> };
const readConfig = (): Config => load(readFileSync(nodePath.join(desktopDir, 'electron-builder.yml'), 'utf8')) as Config;

// electron-builder names each fuse in camel case; the readback uses the `@electron/fuses` names.
const camel = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

/** The fuse names whose configured value differs from the expected one. */
function fuseMismatches(config: Config): string[] {
  const fuses = config.electronFuses ?? {};
  const bad = Object.entries(EXPECTED_FUSES)
    .filter(([name, value]) => fuses[camel(name)] !== value)
    .map(([name]) => name);
  const extra = Object.keys(fuses).filter(key => !Object.hasOwn(EXPECTED_FUSES, key.charAt(0).toUpperCase() + key.slice(1)));
  return [...bad, ...extra];
}

describe('desktop package plan', () => {
  it('runs the steps in order', () => {
    const steps = packagePlan({ root, desktopDir });
    expect(steps.map(step => step.id)).toEqual([
      'refuse-holdout',
      'web-typecheck',
      'web-build',
      'web-privacy',
      'web-chunk-cycles',
      'check-headers',
      'shell-build',
      'desk-python',
      'electron-builder',
      'check-deskhost/bundle/host.mjs', 'check-deskhost/bundle/question.mjs', 'check-lossyPacker.mjs', 'check-codecs/package.json', 'check-codecs/mozjpeg_enc.js', 'check-codecs/mozjpeg_enc.wasm', 'check-codecs/webp_enc_simd.js', 'check-codecs/webp_enc_simd.wasm',
      'check-no-builder',
      'read-fuses',
      'smoke',
      'smoke-launchservices',
      'check-no-updater',
      'single-instance',
      'check-seal',
      'report',
    ]);
    const web = steps.find(step => step.id === 'web-build');
    expect(web?.env?.GIMPSHOP_BUILD_OUT_DIR).toBe('.tmp/desktop-web');
    expect(web?.env?.VITE_AGENTIC_BUILD).toBe('true');
    const privacy = steps.find(step => step.id === 'web-privacy');
    expect(privacy?.args).toEqual(['run', 'agentic:inspect:dist']);
    expect(privacy?.env).toEqual(web?.env);
    const cycles = steps.find(step => step.id === 'web-chunk-cycles');
    expect(cycles?.args).toEqual(['vite-node', 'scripts/check-chunk-evaluation.ts', '--whole-manifest', `${root}/.tmp/desktop-web`]);
    expect(cycles?.env).toEqual(web?.env);
    expect(steps.find(step => step.id === 'smoke')?.args).toEqual(['--smoke']);
    const builder = steps.find(step => step.id === 'electron-builder');
    expect(builder?.args).not.toContain('--publish');
  });

  it('builds the engine inside shell-build, before packaging, and requires its smoke', () => {
    const steps = packagePlan({ root, desktopDir });
    const ids = steps.map(step => step.id);
    const shell = steps.find(step => step.id === 'shell-build');
    expect(shell?.args).toEqual(['--prefix', 'desktop', 'run', 'build']);
    const build = (JSON.parse(readFileSync(nodePath.join(desktopDir, 'package.json'), 'utf8')) as { scripts: { build: string } }).scripts.build;
    const parts = build.split('&&').map(part => part.trim());
    expect(parts).toContain('node scripts/buildEngine.mjs');
    expect(ids.indexOf('shell-build')).toBeLessThan(ids.indexOf('electron-builder'));
    const smoke = steps.find(step => step.id === 'smoke');
    const required = [
      'section:engine:bundled-engine-smoke',
      'dropped-file-readable', 'second-page-stops-file-access', 'desktop-folder-usable', 'refused-folder-says-so',
      'linked-folder-look', 'apply-goes-on-after-question', 'engine-panel-opens',
      'python-desk-runs', 'python-desk-lock-holds', 'python-desk-shut-without-lock',
      'section:desk:host-does-a-job',
    ];
    expect(smoke?.requireChecks).toEqual(required);
    const passing = Object.fromEntries(required.map(name => [name, true]));
    expect(missingChecks({ ok: true, checks: passing }, smoke?.requireChecks)).toEqual([]);
    for (const name of required) {
      expect(missingChecks({ ok: true, checks: { ...passing, [name]: false } }, smoke?.requireChecks)).toEqual([name]);
    }
    expect(missingChecks({ ok: true, checks: {} }, smoke?.requireChecks)).toEqual(required);
    expect(steps.find(step => step.id === 'report')?.engine).toMatch(new RegExp(`/${PRODUCT_NAME}[.]app/Contents/Resources/engine$`));
  });

  it('finds every file that names who built the app', () => {
    const files = new Map([['a.app/clean.pyc', 'python/lib/os.py'], ['a.app/home.pyc', '\0x\0/Volumes/Homes/somebody/lib/os.py'], ['a.app/account.map', 'by somebody'], ['a.app/somebody.txt', '']]);
    const naming = (account: string, home: string) => filesNaming([...files.keys()], { account, home }, (file: string) => Buffer.from(files.get(file)!));
    expect(naming('somebody', '/Volumes/Homes/somebody')).toEqual(['a.app/home.pyc', 'a.app/account.map', 'a.app/somebody.txt']);
    // A short name is an ordinary word, too: then only the home folder tells.
    files.set('a.app/short.pyc', '\0/Volumes/Homes/lib/x.py');
    expect(naming('lib', '/Volumes/Homes/lib')).toEqual(['a.app/short.pyc']);
  });

  it('names the smoke checks that failed', () => {
    expect(failedChecks({ ok: false, checks: { origin: true, 'section:folders:watch': false, late: null } }))
      .toBe('failed smoke checks: section:folders:watch, late');
    expect(failedChecks(null)).toBe('no smoke line was printed');
    expect(failedChecks({ ok: false })).toBe('the smoke line names no failed check');
  });

  it('builds the web app with Vite by package path, never through the shared `vite` bin rolldown-vite also claims', () => {
    const web = packagePlan({ root, desktopDir }).find(step => step.id === 'web-build');
    expect(web?.command).toBe('node');
    expect(web?.args).toEqual(['--max-old-space-size=8192', `${root}/node_modules/vite/bin/vite.js`, 'build']);
    expect(VITE_CLI).toBe('node_modules/vite/bin/vite.js');
    // The path is Vite's declared `vite` bin, so a Vite upgrade that moves it fails here, not in a package run.
    const manifest = JSON.parse(readFileSync(nodePath.join(root, 'node_modules/vite/package.json'), 'utf8')) as { name: string; bin: Record<string, string> };
    expect(manifest.name).toBe('vite');
    expect(`node_modules/vite/${manifest.bin.vite}`).toBe(VITE_CLI);
  });

  it('refuses held-out paths, and the real script stops at the guard before building', () => {
    expect(isHoldoutPath('/Users/dev/photos/holdout/a.jpg')).toBe(true);
    expect(isHoldoutPath('/Users/dev/HeldOut')).toBe(true);
    expect(isHoldoutPath('/Users/dev/project/.tmp/desktop-web')).toBe(false);
    const run = spawnSync(process.execPath, [nodePath.join(here, 'package.mjs'), '/Users/dev/holdout'], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('package: refuse-holdout');
    expect(run.stdout).not.toContain('package: web-typecheck');
    expect(run.stderr).toContain('held-out');
  });

  it('gives every step an environment with no token and no keychain discovery', () => {
    const env = packageEnv({
      PATH: '/usr/bin',
      GH_TOKEN: 'x',
      GITHUB_TOKEN: 'x',
      CSC_LINK: 'x',
      CSC_NAME: 'x',
      APPLE_ID: 'x',
      APPLE_APP_SPECIFIC_PASSWORD: 'x',
    });
    expect(env.CSC_IDENTITY_AUTO_DISCOVERY).toBe('false');
    expect(env.PATH).toBe('/usr/bin');
    for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'CSC_LINK', 'CSC_NAME', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD']) {
      expect(env).not.toHaveProperty(key);
    }
  });

  it('strips the test-only agent driver flags, so a packaged app never carries the driver', () => {
    const env = packageEnv({ PATH: '/usr/bin', VITE_GIMPSHOP_DRIVER: 'true', GIMPSHOP_DRIVER_DIST: '1', VITE_AGENTIC_BUILD: 'true' });
    expect(env).not.toHaveProperty('VITE_GIMPSHOP_DRIVER');
    expect(env).not.toHaveProperty('GIMPSHOP_DRIVER_DIST');
    expect(env.VITE_AGENTIC_BUILD).toBe('true');
    for (const step of packagePlan({ root, desktopDir })) {
      const stepEnv = (step as { env?: Record<string, string> }).env ?? {};
      expect(stepEnv).not.toHaveProperty('VITE_GIMPSHOP_DRIVER');
      expect(stepEnv).not.toHaveProperty('GIMPSHOP_DRIVER_DIST');
    }
  });
});

/** A minimal asar: the 16-byte pickle prefix, then the JSON header. */
function fakeAsar(files: Record<string, unknown>): Buffer {
  const json = Buffer.from(JSON.stringify({ files }));
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(json.length + 8, 4);
  prefix.writeUInt32LE(json.length + 4, 8);
  prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json]);
}

describe('LaunchServices smoke and output checks', () => {
  const app = '/out/mac-arm64/GIMPshop.app';

  it('runs the LaunchServices smoke after the direct smoke, then the output checks', () => {
    const ids = packagePlan({ root, desktopDir }).map(step => step.id);
    expect(ids.indexOf('smoke-launchservices')).toBe(ids.indexOf('smoke') + 1);
    expect(ids.indexOf('check-no-updater')).toBe(ids.indexOf('smoke-launchservices') + 1);
    expect(ids.indexOf('single-instance')).toBeGreaterThan(ids.indexOf('check-no-updater'));
    expect(packagePlan({ root, desktopDir }).find(step => step.id === 'smoke-launchservices')?.kind).toBe('launchservices');
  });

  it('opens a new instance, waits for it, captures both streams and passes only --smoke', () => {
    expect(openArgs(app, '/t/o', '/t/e')).toEqual(['-n', '-W', '--stdout', '/t/o', '--stderr', '/t/e', app, '--args', '--smoke']);
  });

  it('finds an updater artefact in the app tree or the asar, and passes a clean app', () => {
    const clean = fakeAsar({ 'package.json': {}, node_modules: { files: { electron: { files: {} } } } });
    expect(updaterFindings([`${app}/Contents/Info.plist`], asarPaths(clean))).toEqual([]);
    expect(updaterFindings([`${app}/Contents/Resources/app-update.yml`], asarPaths(clean))).toHaveLength(1);
    const dirty = fakeAsar({ node_modules: { files: { 'electron-updater': { files: { 'package.json': {} } } } } });
    expect(updaterFindings([], asarPaths(dirty))).toEqual([
      'electron-updater in asar: node_modules/electron-updater',
      'electron-updater in asar: node_modules/electron-updater/package.json',
    ]);
    expect(updaterFindings([], asarPaths(Buffer.from('not an asar at all')))).toEqual(['asar header unreadable']);
  });
});

describe('electron-builder config', () => {
  it('has no publish and no notarize, signs ad hoc, and builds only an unpacked arm64 app', () => {
    const config = readConfig();
    const mac = config.mac ?? {};
    expect(config).not.toHaveProperty('publish');
    expect(mac).not.toHaveProperty('publish');
    expect(mac).not.toHaveProperty('notarize');
    expect(config).not.toHaveProperty('notarize');
    expect(mac.identity).toBe('-');
    expect(mac.target).toEqual([{ target: 'dir', arch: ['arm64'] }]);
    expect(config.asar).toBe(true);
    expect(config.appId).toBe('app.gimpshop.desktop');
    expect(config.directories).toEqual({ output: '../.tmp/desktop-out' });
    expect(config.extraResources).toEqual([
      { from: '../.tmp/desktop-web', to: 'web' },
      { from: '../.tmp/desktop-native', to: 'native' },
      { from: '../.tmp/desktop-engine', to: 'engine' },
      { from: '../.tmp/desktop-deskhost', to: 'deskhost' },
      { from: '../.tmp/desktop-python', to: 'python' },
      { from: '../.tmp/desktop-pydesk', to: 'pydesk' },
    ]);
    // The list of files says which macOS its libraries need; an older one could not load them.
    expect(mac.minimumSystemVersion).toBe((JSON.parse(readFileSync(nodePath.join(desktopDir, 'python/pinned.json'), 'utf8')) as { macOS: string }).macOS);
  });

  it('carries every fuse value, and no other', () => {
    expect(fuseMismatches(readConfig())).toEqual([]);
    expect(readConfig().electronFuses).toEqual({
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      loadBrowserProcessSpecificV8Snapshot: false,
      grantFileProtocolExtraPrivileges: false,
    });
  });

  it('the fuse assertion goes red when a fuse is flipped, missing or added', () => {
    const flipped = readConfig();
    flipped.electronFuses = { ...flipped.electronFuses, runAsNode: true };
    expect(fuseMismatches(flipped)).toEqual(['RunAsNode']);
    const missing = readConfig();
    delete missing.electronFuses?.onlyLoadAppFromAsar;
    expect(fuseMismatches(missing)).toEqual(['OnlyLoadAppFromAsar']);
    const added = readConfig();
    added.electronFuses = { ...added.electronFuses, someNewFuse: true };
    expect(fuseMismatches(added)).toEqual(['someNewFuse']);
  });
});

describe('buildEngine', () => {
  const isHoldoutPath = isHoldoutPath2;
  // The engine build's file choice and layout, pinned without running esbuild or git.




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

    it('ships the picture reader so that it reads a JPEG with no node_modules beside it', async () => {
      const home = mkdtempSync(nodePath.join(tmpdir(), 'engine-worker-')), name = 'scripts/generalImageWorker/geminiJpegDecodeWorker.mjs';
      try {
        const layout = api.engineLayout(root, [name]);
        expect([layout.copies, layout.workers.map(({ from }: { from: string }) => from)]).toEqual([[], [nodePath.join(root, name)]]);
        const to = nodePath.join(home, 'worker.mjs');
        await build(api.engineBuildOptions(root, { from: nodePath.join(root, name), to }));
        const jpeg = encode({ width: 16, height: 8, data: Buffer.alloc(16 * 8 * 4, 128) }, 90).data, bytes = Uint8Array.from(jpeg).buffer;
        const said = await new Promise<{ pixels?: ArrayBuffer }>((resolve, reject) => {
          new Worker(to, { workerData: { bytes, width: 16, height: 8, imageSize: '1K' } }).once('message', resolve).once('error', reject);
        });
        expect(said.pixels?.byteLength).toBe(16 * 8 * 4);
      } finally { rmSync(home, { recursive: true, force: true }); }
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
});

describe('buildPhotosPicker', () => {
  type Run = (command: string, args: readonly string[]) => { status: number | null; stdout: string };

  let dir = '';
  beforeEach(() => { dir = mkdtempSync(nodePath.join(tmpdir(), 'photos-picker-build-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  function recorder(answers: Record<string, { status: number | null; stdout: string }>) {
    const calls = [] as Array<{ command: string; args: readonly string[] }>;
    const run: Run = (command, args) => {
      calls.push({ command, args });
      const answer = answers[command] ?? { status: 0, stdout: '' };
      if (answer.status === 0 && args.includes('-o')) writeFileSync(args[args.indexOf('-o') + 1]!, 'binary');
      return answer;
    };
    return { calls, run };
  }

  const TOOLS = {
    '/usr/bin/xcode-select': { status: 0, stdout: '/Library/Developer/CommandLineTools\n' },
    '/usr/bin/xcrun': { status: 0, stdout: '/Library/Developer/CommandLineTools/usr/bin/swiftc\n' },
  };

  describe('buildPhotosPicker', () => {
    it('skips without swiftc: no compile, no helper, the output folder still exists', () => {
      const outDir = nodePath.join(dir, 'out');
      const { calls, run } = recorder({ '/usr/bin/xcode-select': { status: 2, stdout: '' } });
      const outcome = buildPhotosPicker({ desktopDir: dir, outDir, run, platform: 'darwin' });
      expect(outcome).toEqual({ built: false, reason: 'no-swiftc' });
      expect(calls.map(c => c.command)).toEqual(['/usr/bin/xcode-select']);
      expect(existsSync(outDir)).toBe(true);
      expect(existsSync(nodePath.join(outDir, PICKER_NAME))).toBe(false);
    });

    it('never calls the swiftc shim before xcode-select says the tools are there', () => {
      const { calls, run } = recorder({ '/usr/bin/xcode-select': { status: 0, stdout: '' } });
      expect(findSwiftc(run, 'darwin')).toBeNull();
      expect(calls.some(c => c.command.endsWith('swiftc'))).toBe(false);
      expect(findSwiftc(recorder(TOOLS).run, 'linux')).toBeNull();
    });

    it('compiles with the pinned argument array into the output folder', () => {
      const outDir = nodePath.join(dir, 'out');
      const { calls, run } = recorder(TOOLS);
      const outcome = buildPhotosPicker({ desktopDir: '/d', outDir, run, platform: 'darwin' });
      const output = nodePath.join(outDir, PICKER_NAME);
      expect(outcome).toEqual({ built: true, output });
      expect(calls.at(-1)).toEqual({
        command: '/Library/Developer/CommandLineTools/usr/bin/swiftc',
        args: ['-O', '-target', 'arm64-apple-macos13.0', '-framework', 'AppKit', '-framework', 'PhotosUI', '-o', output, '/d/native/photosPicker.swift'],
      });
      expect(pickerCompileArgs('/s', '/o')).toContain('PhotosUI');
    });

    it('a compile failure removes a stale helper and skips, or fails under strict', () => {
      const outDir = nodePath.join(dir, 'out');
      const swiftc = TOOLS['/usr/bin/xcrun'].stdout.trim();
      const failing = { ...TOOLS, [swiftc]: { status: 1, stdout: '' } };
      buildPhotosPicker({ desktopDir: '/d', outDir, run: recorder(TOOLS).run, platform: 'darwin' });
      expect(existsSync(nodePath.join(outDir, PICKER_NAME))).toBe(true);
      expect(buildPhotosPicker({ desktopDir: '/d', outDir, run: recorder(failing).run, platform: 'darwin' })).toEqual({ built: false, reason: 'compile-failed' });
      expect(existsSync(nodePath.join(outDir, PICKER_NAME))).toBe(false);
      expect(buildPhotosPicker({ desktopDir: '/d', outDir, run: recorder(failing).run, platform: 'darwin', strict: true }).fatal).toBe(true);
    });
  });

  describe('photosPicker.swift stays read-only', () => {
    const source = readFileSync(nodePath.resolve(import.meta.dirname, '../native/photosPicker.swift'), 'utf8');

    it('uses the system picker and no PhotoKit write API', () => {
      expect(source).toContain('PHPickerViewController');
      expect(source).toContain('preferredAssetRepresentationMode = .current');
      for (const write of ['performChanges', 'PHAssetChangeRequest', 'PHAssetCreationRequest', 'PHAssetCollectionChangeRequest', 'removeItem', 'PHPhotoLibrary.shared']) {
        expect(source).not.toContain(write);
      }
    });
  });

  describe('electron-builder.yml carries the helper and the usage sentence', () => {
    const config = load(readFileSync(nodePath.resolve(import.meta.dirname, '../electron-builder.yml'), 'utf8')) as {
      extraResources: Array<{ from: string; to: string }>;
      mac: { extendInfo?: Record<string, unknown> };
    };

    it('copies the built helper folder to Resources/native', () => {
      expect(config.extraResources).toContainEqual({ from: '../.tmp/desktop-native', to: 'native' });
    });

    it('declares one plain NSPhotoLibraryUsageDescription sentence', () => {
      const sentence = config.mac.extendInfo?.NSPhotoLibraryUsageDescription;
      expect(typeof sentence).toBe('string');
      expect(String(sentence)).toMatch(/^[A-Z][^.]*\.$/);
    });
  });
});
