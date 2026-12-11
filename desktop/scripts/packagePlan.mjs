// The desktop package, as a pure list of steps. `package.mjs` runs them; the test pins the order,
// the environment and the refusals. Nothing here touches the disk or starts a process.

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

/** The environment every step runs in: no tokens, no signing identity, no keychain discovery. */
export function packageEnv(base) {
  const env = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !BLOCKED_ENV.test(key)) env[key] = value;
  }
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  return env;
}

/**
 * The ordered steps. `kind` says how the runner executes it: `guard` and `exists` and `fuses` and
 * `report` are runner checks, `run` spawns `command` with `args` and branches on its exit code.
 */
export function packagePlan(options) {
  const { root, desktopDir } = options;
  const web = `${root}/.tmp/desktop-web`;
  const out = `${root}/.tmp/desktop-out`;
  const app = `${out}/mac-arm64/GIMPshop.app`;
  return [
    { id: 'refuse-holdout', kind: 'guard', paths: [root, desktopDir, web, out] },
    {
      id: 'web-build',
      kind: 'run',
      command: 'npm',
      args: ['run', 'agentic:build'],
      cwd: root,
      env: { VITE_AGENTIC_BUILD: 'true', GIMPSHOP_BUILD_OUT_DIR: '.tmp/desktop-web', GIMPSHOP_PRIVACY_DIST: '.tmp/desktop-web' },
    },
    { id: 'check-headers', kind: 'exists', path: `${web}/_headers` },
    { id: 'shell-build', kind: 'run', command: 'npm', args: ['--prefix', 'desktop', 'run', 'build'], cwd: root, env: {} },
    {
      id: 'electron-builder',
      kind: 'run',
      command: `${desktopDir}/node_modules/.bin/electron-builder`,
      args: ['--mac', '--arm64', '--config', 'electron-builder.yml'],
      cwd: desktopDir,
      env: {},
    },
    { id: 'read-fuses', kind: 'fuses', app, expected: EXPECTED_FUSES },
    {
      id: 'smoke',
      kind: 'run',
      command: `${app}/Contents/MacOS/GIMPshop`,
      args: ['--smoke'],
      cwd: out,
      env: {},
      expectJson: true,
    },
    { id: 'report', kind: 'report', app },
  ];
}
