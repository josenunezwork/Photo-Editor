// Pins the desktop package: step order, held-out refusal, a token-free environment, and a config
// that never publishes or notarises, signs ad hoc, and carries every fuse value.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

import { EXPECTED_FUSES, isHoldoutPath, packageEnv, packagePlan } from './packagePlan.mjs';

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
      'web-build',
      'check-headers',
      'shell-build',
      'electron-builder',
      'read-fuses',
      'smoke',
      'report',
    ]);
    const web = steps.find(step => step.id === 'web-build');
    expect(web?.args).toEqual(['run', 'agentic:build']);
    expect(web?.env?.GIMPSHOP_BUILD_OUT_DIR).toBe('.tmp/desktop-web');
    expect(steps.find(step => step.id === 'smoke')?.args).toEqual(['--smoke']);
    const builder = steps.find(step => step.id === 'electron-builder');
    expect(builder?.args).not.toContain('--publish');
  });

  it('refuses held-out paths, and the real script stops at the guard before building', () => {
    expect(isHoldoutPath('/Users/dev/photos/holdout/a.jpg')).toBe(true);
    expect(isHoldoutPath('/Users/dev/HeldOut')).toBe(true);
    expect(isHoldoutPath('/Users/dev/project/.tmp/desktop-web')).toBe(false);
    const run = spawnSync(process.execPath, [nodePath.join(here, 'package.mjs'), '/Users/dev/holdout'], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('package: refuse-holdout');
    expect(run.stdout).not.toContain('package: web-build');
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
    expect(config.extraResources).toEqual([{ from: '../.tmp/desktop-web', to: 'web' }]);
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
