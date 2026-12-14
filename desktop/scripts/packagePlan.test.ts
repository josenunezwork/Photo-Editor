// Pins the desktop package: step order, held-out refusal, a token-free environment, and a config
// that never publishes or notarises, signs ad hoc, and carries every fuse value.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

import { EXPECTED_FUSES, VITE_CLI, asarPaths, isHoldoutPath, missingChecks, openArgs, packageEnv, packagePlan, updaterFindings } from './packagePlan.mjs';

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
      'electron-builder',
      'read-fuses',
      'smoke',
      'smoke-launchservices',
      'check-no-updater',
      'single-instance',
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
    expect(smoke?.requireChecks).toEqual(['section:engine:bundled-engine-smoke']);
    expect(missingChecks({ ok: true, checks: { 'section:engine:bundled-engine-smoke': true } }, smoke?.requireChecks)).toEqual([]);
    expect(missingChecks({ ok: true, checks: { 'section:engine:bundled-engine-smoke': false } }, smoke?.requireChecks)).toEqual(['section:engine:bundled-engine-smoke']);
    expect(missingChecks({ ok: true, checks: {} }, smoke?.requireChecks)).toEqual(['section:engine:bundled-engine-smoke']);
    expect(steps.find(step => step.id === 'report')?.engine).toMatch(/GIMPshop\.app\/Contents\/Resources\/engine$/);
  });

  it('builds the web app with Vite by package path, never through the shared `vite` bin rolldown-vite also claims', () => {
    const web = packagePlan({ root, desktopDir }).find(step => step.id === 'web-build');
    expect(web?.command).toBe('node');
    expect(web?.args).toEqual([`${root}/node_modules/vite/bin/vite.js`, 'build']);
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
    ]);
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
