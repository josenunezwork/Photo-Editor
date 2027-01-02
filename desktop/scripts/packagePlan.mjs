// The desktop package, as a pure list of steps. `package.mjs` runs them; the test pins the order,
// the environment and the refusals. Nothing here writes to the disk or starts a process.

import { readFileSync } from 'node:fs';

/** The app's name on the disk: `npm run brand` writes it into the package file. */
export const PRODUCT_NAME = String(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).productName);

/** The fuse values the packaged app must carry, by `@electron/fuses` option name. */
export const EXPECTED_FUSES = Object.freeze({
  RunAsNode: false,
  EnableCookieEncryption: true,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  LoadBrowserProcessSpecificV8Snapshot: false,
  GrantFileProtocolExtraPrivileges: false,
});

/** Variables that could publish, sign with a real identity or notarise. They never reach a step. */
const BLOCKED_ENV = /^(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|CSC_.*|WIN_CSC_.*|APPLE_.*|ELECTRON_BUILDER_.*TOKEN.*)$/;

/** True when a path names a held-out folder. */
export function isHoldoutPath(value) {
  return /hold-?out|held-?out/i.test(String(value));
}

/**
 * Variables that would put the test-only agent driver (src/driver) into the packaged web build, or let the privacy
 * step accept it. A packaged app never carries the driver, whatever the calling shell exported.
 */
const DRIVER_ENV = Object.freeze(['VITE_GIMPSHOP_DRIVER', 'GIMPSHOP_DRIVER_DIST']);

/** The environment every step runs in: no tokens, no signing identity, no keychain discovery, no agent driver. */
export function packageEnv(base) {
  const env = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !BLOCKED_ENV.test(key)) env[key] = value;
  }
  for (const key of DRIVER_ENV) delete env[key];
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  return env;
}

/** Vite's own CLI, named by package path rather than through the shared `vite` bin name. */
export const VITE_CLI = 'node_modules/vite/bin/vite.js';

/** The agentic web build, written where the shell loads it and inspected there. */
const WEB_ENV = Object.freeze({ VITE_AGENTIC_BUILD: 'true', GIMPSHOP_BUILD_OUT_DIR: '.tmp/desktop-web', GIMPSHOP_PRIVACY_DIST: '.tmp/desktop-web' });

/** What packs a JPEG or a WebP for a person again (pydesk/lossyPacker.mjs), as it lies in the app under `Resources/pydesk`. Without it files still go out, much larger. */
export const PACKER_FILES = Object.freeze(['lossyPacker.mjs', 'codecs/package.json', ...['mozjpeg_enc', 'webp_enc_simd'].flatMap(name => [`codecs/${name}.js`, `codecs/${name}.wasm`])]);

/** The Python desk's host and the check of its questions, as they lie in the app under `Resources/deskhost`. Without them nobody's wish reaches the desk. */
export const DESK_HOST_FILES = Object.freeze(['bundle/host.mjs', 'bundle/question.mjs']);

/**
 * The ordered steps. `kind` says how the runner executes it: `guard` and `exists` and `fuses` and
 * `report` are runner checks, `run` spawns `command` with `args` and branches on its exit code.
 */
export function packagePlan(options) {
  const { root, desktopDir } = options;
  const web = `${root}/.tmp/desktop-web`;
  const out = `${root}/.tmp/desktop-out`;
  const app = `${out}/mac-arm64/${PRODUCT_NAME}.app`;
  return [
    { id: 'refuse-holdout', kind: 'guard', paths: [root, desktopDir, web, out] },
    // `npm run agentic:build` split in its three parts, so the build runs Vite by package path. `vite` and
    // `rolldown-vite` both declare a `vite` bin, and on a fresh install `node_modules/.bin/vite` can be rolldown-vite,
    // which ignores `sourcemapExcludeSources` and `onlyExplicitManualChunks`: every hidden map then embeds application
    // source and the privacy step refuses the dist (scripts/gate/build.mjs builds the same way for the same reason).
    // The gate's own check of the app: a plain `tsc -b` of everything runs out of memory.
    { id: 'web-typecheck', kind: 'run', command: 'node', args: ['scripts/gate/typecheck.mjs', 'app'], cwd: root, env: {} },
    // The flag is BUILD_HEAP_FLAG of scripts/gate/build.mjs: the build keeps 3.5 GB, and Node's own limit is about 4 GB.
    { id: 'web-build', kind: 'run', command: 'node', args: ['--max-old-space-size=8192', `${root}/${VITE_CLI}`, 'build'], cwd: root, env: WEB_ENV },
    { id: 'web-privacy', kind: 'run', command: 'npm', args: ['run', 'agentic:inspect:dist'], cwd: root, env: WEB_ENV },
    // Every static import cycle between chunks of the desktop build fails here, not only those reaching editor-core:
    // a cycle can evaluate a chunk before its import and crash on first use with a TDZ error (History, 2026-12-12).
    { id: 'web-chunk-cycles', kind: 'run', command: 'npx', args: ['vite-node', 'scripts/check-chunk-evaluation.ts', '--whole-manifest', web], cwd: root, env: WEB_ENV },
    { id: 'check-headers', kind: 'exists', path: `${web}/_headers` },
    // `npm --prefix desktop run build` also builds the engine bundle (scripts/buildEngine.mjs) into
    // `.tmp/desktop-engine`, which electron-builder copies to `Contents/Resources/engine`.
    { id: 'shell-build', kind: 'run', command: 'npm', args: ['--prefix', 'desktop', 'run', 'build'], cwd: root, env: {} },
    // The Python of the desk with its code, trimmed, licensed and signed from the inside out before the app is signed around it.
    { id: 'desk-python', kind: 'run', command: 'node', args: [`${desktopDir}/scripts/packDeskPython.mjs`], cwd: root, env: {} },
    {
      id: 'electron-builder',
      kind: 'run',
      command: `${desktopDir}/node_modules/.bin/electron-builder`,
      args: ['--mac', '--arm64', '--config', 'electron-builder.yml'],
      cwd: desktopDir,
      env: {},
    },
    ...DESK_HOST_FILES.map(name => ({ id: `check-deskhost/${name}`, kind: 'exists', path: `${app}/Contents/Resources/deskhost/${name}` })),
    ...PACKER_FILES.map(name => ({ id: `check-${name}`, kind: 'exists', path: `${app}/Contents/Resources/pydesk/${name}` })),
    // Before anything is run or measured: the app goes to other people, and no file of it may tell who built it.
    { id: 'check-no-builder', kind: 'no-builder', app },
    { id: 'read-fuses', kind: 'fuses', app, expected: EXPECTED_FUSES },
    {
      id: 'smoke',
      kind: 'run',
      command: `${app}/Contents/MacOS/${PRODUCT_NAME}`,
      args: ['--smoke'],
      cwd: out,
      env: {},
      expectJson: true,
      // Checks that must be present and true, not merely absent: the bundled engine's own smoke; file access
      // (desktop/src/fileAccessSmoke.ts), whose values only real Electron can show; a Look run on a linked
      // folder and the engine panel (desktop/src/smokeRealUse.ts); the desk's Python in its lock (desktop/src/pythonDeskSmoke.ts);
      // and a job that the desk's host does with it (desktop/src/deskSmoke.ts).
      requireChecks: [
        'section:engine:bundled-engine-smoke',
        'dropped-file-readable', 'second-page-stops-file-access', 'desktop-folder-usable', 'refused-folder-says-so',
        'linked-folder-look', 'apply-goes-on-after-question', 'engine-panel-opens',
        'python-desk-runs', 'python-desk-lock-holds', 'python-desk-shut-without-lock',
        'section:desk:host-does-a-job',
      ],
    },
    // The same smoke, started the way a person starts the app: through LaunchServices, with a GUI
    // environment and no shell PATH. `open` runs it detached from this process, so its one JSON
    // line is read back from the file `--stdout` points at.
    { id: 'smoke-launchservices', kind: 'launchservices', app },
    // No updater: the app carries no `app-update.yml` and its asar holds no `electron-updater`.
    { id: 'check-no-updater', kind: 'no-updater', app },
    // A second instance sharing the first one's data folder must exit at once and open no window.
    { id: 'single-instance', kind: 'single-instance', app, binary: `${app}/Contents/MacOS/${PRODUCT_NAME}` },
    // Asked last: the app has run by now, and must have written nothing into itself.
    { id: 'check-seal', kind: 'run', command: '/usr/bin/codesign', args: ['--verify', '--deep', '--strict', app], cwd: root, env: {} },
    { id: 'report', kind: 'report', app, engine: `${app}/Contents/Resources/engine` },
  ];
}

/** The required check names that are not `true` in a smoke line's `checks`. */
export function missingChecks(parsed, required) {
  const checks = parsed?.checks ?? {};
  return (required ?? []).filter(name => checks[name] !== true);
}

/** The names of a smoke line's checks that are not `true`, for the failure message; no line at all says so. */
export function failedChecks(parsed) {
  if (parsed === null || typeof parsed !== 'object') return 'no smoke line was printed';
  const failed = Object.entries(parsed.checks ?? {}).filter(([, value]) => value !== true).map(([name]) => name);
  return failed.length > 0 ? `failed smoke checks: ${failed.join(', ')}` : 'the smoke line names no failed check';
}

/** The `open` arguments that launch the app through LaunchServices and capture its output. */
export function openArgs(app, stdoutPath, stderrPath) {
  return ['-n', '-W', '--stdout', stdoutPath, '--stderr', stderrPath, app, '--args', '--smoke'];
}

/** The file paths named by an asar archive's header, or `null` when the buffer is not an asar. */
export function asarPaths(buffer) {
  if (buffer.length < 16 || buffer.readUInt32LE(0) !== 4) return null;
  const jsonLength = buffer.readUInt32LE(12);
  if (16 + jsonLength > buffer.length) return null;
  let header;
  try { header = JSON.parse(buffer.subarray(16, 16 + jsonLength).toString('utf8')); } catch { return null; }
  const paths = [];
  const walk = (node, prefix) => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const path = prefix === '' ? name : `${prefix}/${name}`;
      paths.push(path);
      if (child.files) walk(child, path);
    }
  };
  walk(header, '');
  return paths;
}

/** The files that name who built the app: the home folder, or the account where its name is long enough to be nobody else's word. */
export function filesNaming(files, { home, account }, read) {
  const words = [home, ...(account.length > 5 ? [account] : [])];
  return files.filter((file) => { const bytes = read(file); return words.some((word) => bytes.includes(word) || file.slice(file.indexOf('.app/')).includes(word)); });
}

/** What makes the output an auto-updating app: an `app-update.yml` anywhere, or `electron-updater` in the asar. */
export function updaterFindings(appFiles, asarFiles) {
  const findings = [];
  for (const path of appFiles) if (/(^|\/)app-update\.yml$/.test(path)) findings.push(`app-update.yml: ${path}`);
  if (asarFiles === null) findings.push('asar header unreadable');
  else for (const path of asarFiles) if (/(^|\/)electron-updater(\/|$)/.test(path)) findings.push(`electron-updater in asar: ${path}`);
  return findings;
}
