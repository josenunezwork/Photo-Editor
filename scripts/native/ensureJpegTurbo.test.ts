import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JPEG_TURBO_ADDON_ABI } from '../marketplaceBatch/jpegTurboNative';
import { EXPECTED_ADDON_ABI, isSilenced, main, probeAddonInChild, runBuildScript } from './ensureJpegTurbo.mjs';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ensure-jpeg-turbo-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** A fake build.sh that counts its runs and writes "ok" to $1 (or fails / hangs). */
function fakeBuild(kind: 'ok' | 'fail' | 'hang'): string {
  const path = join(dir, 'build.sh');
  const body = kind === 'ok' ? 'echo ok > "$1"' : kind === 'fail' ? 'echo "build.sh: libjpeg-turbo 3 not found" >&2; exit 2' : 'sleep 30';
  writeFileSync(path, '#!/bin/bash\necho run >> "' + join(dir, 'runs') + '"\n' + body + '\n');
  return path;
}
const buildRuns = () => (existsSync(join(dir, 'runs')) ? readFileSync(join(dir, 'runs'), 'utf8').trim().split('\n').length : 0);

function harness(opts: { stale?: boolean; present?: boolean; toolchain?: boolean; build?: 'ok' | 'fail' | 'hang'; env?: Record<string, string>; timeoutMs?: number }) {
  const addonPath = join(dir, 'turbo_decode.node');
  if (opts.present) writeFileSync(addonPath, 'ok\n');
  const counts = { probe: 0, toolchain: 0, build: 0 };
  const lines: string[] = [];
  const outcome = main({
    env: opts.env ?? {},
    addonPath,
    buildScript: fakeBuild(opts.build ?? 'ok'),
    timeoutMs: opts.timeoutMs ?? 10_000,
    probeAddon: (path) => {
      counts.probe += 1;
      return existsSync(path) && readFileSync(path, 'utf8') === 'ok\n' ? { ok: true } : { ok: false, reason: 'missing' };
    },
    isOlderThanSource: () => opts.stale === true && buildRuns() === 0,
    findToolchain: () => {
      counts.toolchain += 1;
      return opts.toolchain ? { ok: true, prefix: dir } : { ok: false, reason: 'static libturbojpeg.a not found (brew install jpeg-turbo, then npm run native:jpeg-turbo)' };
    },
    runBuild: (script, out, prefix, timeoutMs) => { counts.build += 1; return runBuildScript(script, out, prefix, timeoutMs); },
    log: (line) => { lines.push(line); },
  });
  return { outcome, counts, lines, exitCode: process.exitCode };
}

describe('ensureJpegTurbo main()', () => {
  afterEach(() => { process.exitCode = 0; });

  it('(a) add-on present and loadable: no build, exit 0', () => {
    const r = harness({ present: true, toolchain: true });
    expect(r.outcome).toBe('ready');
    expect(r.counts).toEqual({ probe: 1, toolchain: 0, build: 0 });
    expect(buildRuns()).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.exitCode).toBe(0);
  });

  it('(b) missing with toolchain: build.sh runs once, exit 0', () => {
    const r = harness({ toolchain: true });
    expect(r.outcome).toBe('built');
    expect(buildRuns()).toBe(1);
    expect(r.counts).toEqual({ probe: 2, toolchain: 1, build: 1 });
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/built native JPEG decoder/);
    expect(r.exitCode).toBe(0);
  });

  it('(c) missing without toolchain: one skip line, build never runs, exit 0', () => {
    const r = harness({ toolchain: false });
    expect(r.outcome).toBe('no-toolchain');
    expect(buildRuns()).toBe(0);
    expect(r.counts.build).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/skipped build: .*brew install jpeg-turbo/);
    expect(r.exitCode).toBe(0);
  });

  it('(d1) build.sh fails: one line, exit 0', () => {
    const r = harness({ toolchain: true, build: 'fail' });
    expect(r.outcome).toBe('build-failed');
    expect(buildRuns()).toBe(1);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/build\.sh failed \(build\.sh: libjpeg-turbo 3 not found\)/);
    expect(r.exitCode).toBe(0);
  });

  it('(d2) build.sh times out: killed, one line, exit 0', () => {
    const started = Date.now();
    const r = harness({ toolchain: true, build: 'hang', timeoutMs: 500 });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(r.outcome).toBe('build-timeout');
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/timed out/);
    expect(r.exitCode).toBe(0);
  });

  it('(e) CI=1 or GIMPSHOP_SKIP_NATIVE=1: silent, no probe', () => {
    for (const env of [{ CI: '1' }, { CI: 'true' }, { GIMPSHOP_SKIP_NATIVE: '1' }] as Record<string, string>[]) {
      const r = harness({ toolchain: true, env });
      expect(r.outcome).toBe('skipped-env');
      expect(r.counts).toEqual({ probe: 0, toolchain: 0, build: 0 });
      expect(r.lines).toEqual([]);
      expect(r.exitCode).toBe(0);
    }
    expect(isSilenced({ CI: 'false' })).toBe(false);
    expect(isSilenced({ CI: '' })).toBe(false);
  });

  it('a loadable add-on older than turbo_decode.c is rebuilt when it can be, kept when it cannot', () => {
    const rebuilt = harness({ present: true, stale: true, toolchain: true });
    expect(rebuilt.outcome).toBe('built');
    expect(buildRuns()).toBe(1);
    rmSync(join(dir, 'runs'), { force: true });
    const kept = harness({ present: true, stale: true, toolchain: false });
    expect(kept.outcome).toBe('ready');
    expect(buildRuns()).toBe(0);
  });

  it('the real probe refuses a file that does not load in this Node (another ABI, platform or a broken build)', () => {
    const bogus = join(dir, 'turbo_decode.node');
    writeFileSync(bogus, 'not a shared library');
    const probe = probeAddonInChild(bogus);
    expect(probe.ok).toBe(false);
    expect(probe.ok ? '' : probe.reason).toMatch(/^unloadable \(/);
    expect(probeAddonInChild(join(dir, 'absent.node'))).toEqual({ ok: false, reason: 'missing' });
  });

  it('a throwing probe still exits 0 with one line', () => {
    process.exitCode = 0;
    const lines: string[] = [];
    const outcome = main({ env: {}, probeAddon: () => { throw new Error('boom'); }, log: (l) => { lines.push(l); } });
    expect(outcome).toBe('error');
    expect(lines).toHaveLength(1);
    expect(process.exitCode).toBe(0);
  });

  it('mirrors the loader ABI constant', () => {
    expect(EXPECTED_ADDON_ABI).toBe(JPEG_TURBO_ADDON_ABI);
  });

  it('the CLI exits 0 and prints nothing under CI', () => {
    const script = resolve(__dirname, 'ensureJpegTurbo.mjs');
    const child = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, CI: '1' } });
    expect(child.status).toBe(0);
    expect(child.stdout).toBe('');
    expect(child.stderr).toBe('');
  });
});

describe('package.json postinstall', () => {
  const repoRoot = resolve(__dirname, '../..');
  const postinstall = (JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts.postinstall;
  const runIn = (cwd: string, script: string) => spawnSync('sh', ['-c', script], { cwd, encoding: 'utf8', env: { ...process.env, CI: '', GIMPSHOP_SKIP_NATIVE: '' } });

  it('exits 0 and prints nothing where only package.json exists (fleet node_modules cache)', () => {
    copyFileSync(join(repoRoot, 'package.json'), join(dir, 'package.json'));
    const child = runIn(dir, postinstall);
    expect(child.stderr).toBe('');
    expect(child.stdout).toBe('');
    expect(child.status).toBe(0);
  });

  it('in a repo-shaped dir it still reaches ensureJpegTurbo.mjs: same single line as running the script directly', () => {
    copyFileSync(join(repoRoot, 'package.json'), join(dir, 'package.json'));
    mkdirSync(join(dir, 'scripts/native'), { recursive: true });
    copyFileSync(join(__dirname, 'ensureJpegTurbo.mjs'), join(dir, 'scripts/native/ensureJpegTurbo.mjs'));
    // A fake add-on that does not load, and no build.sh: the real script logs one probe/skip/build-failed line, never builds.
    mkdirSync(join(dir, '.tmp/native'), { recursive: true });
    writeFileSync(join(dir, '.tmp/native/turbo_decode.node'), 'not a shared library');
    const viaPostinstall = runIn(dir, postinstall);
    const direct = runIn(dir, 'node scripts/native/ensureJpegTurbo.mjs');
    expect(viaPostinstall.status).toBe(0);
    const lines = (viaPostinstall.stdout + viaPostinstall.stderr).trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^native:jpeg-turbo: /);
    expect(viaPostinstall.stdout + viaPostinstall.stderr).toBe(direct.stdout + direct.stderr);
  });

  it('native:jpeg-turbo still runs the script directly', () => {
    const scripts = (JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['native:jpeg-turbo']).toBe('node scripts/native/ensureJpegTurbo.mjs');
  });
});
