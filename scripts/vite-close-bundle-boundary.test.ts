// The build-only fence around `vite.config.ts`'s post-build writes.
//
// Vite's plugin container fires `closeBundle` when a DEV SERVER closes, not
// only after a real build: `EnvironmentPluginContainer.close()` calls
// `buildEnd` and then `closeBundle` on every registered plugin. The artifact
// boundary's write half rewrites `<GIMPSHOP_BUILD_OUT_DIR>/_headers` with the
// running process's CSP mode, re-stamps `sw.js`, re-emits
// `precache-manifest.json`, and — in hosted mode — deletes
// `manifest.webmanifest` and installs the kill-switch worker. Registered
// without an `apply` restriction, all of that ran on the shutdown of any
// `vite-node` script or Playwright dev server that loaded the config, against
// whatever directory happened to be the output directory.
//
// That is not hypothetical. GR2 reproduced it 3/3 (`agentic:inspect:dist` then
// `privacy:inspect:dist` failed on `_headers`) and contained it by passing
// `GIMPSHOP_BUILD_OUT_DIR: dist-agentic` at one CI call site —
// `scripts/ci-agentic-artifact-gate.test.ts` pins that step, and it stays
// pinned. Containment at one call site is not the fix, because every other
// caller (a local `npx vite-node`, the hosted dev server on :4187, a future CI
// step) reaches the same hook. This file pins the fence itself, end to end and
// structurally.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveConfig } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const CONFIG_FILE = join(ROOT, 'vite.config.ts');
// The CLI the repo's own scripts run through (`npx vite-node <script>`), driven
// directly so the guard measures the config, not npm's resolution.
const VITE_NODE_CLI = join(ROOT, 'node_modules', 'vite-node', 'vite-node.mjs');
// An inert, side-effect-free module: loading it is the whole job, so the only
// thing the run can do to the output directory is what shutdown does.
const INERT_MODULE = 'scripts/chunk-policy.ts';

const STANDALONE_HEADERS = readFileSync(join(ROOT, 'public', '_headers'), 'utf8');
const STANDALONE_WORKER = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');
const MANIFEST = '{"name":"seeded artifact manifest"}';

const temporaryArtifacts: string[] = [];

afterEach(() => {
  for (const directory of temporaryArtifacts.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

/** A directory shaped like an already-emitted standalone artifact. */
function seedArtifact(): string {
  // realpath: macOS `/tmp` is a symlink to `/private/tmp`, and Vite resolves
  // module ids through the real path.
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'gimpshop-close-bundle-'));
  temporaryArtifacts.push(directory);
  writeFileSync(join(directory, '_headers'), STANDALONE_HEADERS, 'utf8');
  writeFileSync(join(directory, 'sw.js'), STANDALONE_WORKER, 'utf8');
  writeFileSync(join(directory, 'manifest.webmanifest'), MANIFEST, 'utf8');
  return directory;
}

function runViteNode(outDir: string, mode: Record<string, string>) {
  return spawnSync(process.execPath, [VITE_NODE_CLI, INERT_MODULE], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIMPSHOP_BUILD_OUT_DIR: outDir,
      VITE_AGENTIC_BUILD: '',
      VITE_HOSTED_ACCESS_ENABLED: '',
      ...mode,
    },
  });
}

function artifactBytes(directory: string) {
  return {
    headers: readFileSync(join(directory, '_headers'), 'utf8'),
    worker: readFileSync(join(directory, 'sw.js'), 'utf8'),
    manifest: existsSync(join(directory, 'manifest.webmanifest')),
    precache: existsSync(join(directory, 'precache-manifest.json')),
  };
}

describe('the artifact boundary only writes after a real build', () => {
  it('leaves an emitted artifact byte-identical when an agentic vite-node script shuts down', () => {
    const artifact = seedArtifact();

    const run = runViteNode(artifact, { VITE_AGENTIC_BUILD: 'true' });

    expect(run.status).toBe(0);
    const after = artifactBytes(artifact);
    expect(after.headers).toBe(STANDALONE_HEADERS);
    // Named explicitly because this is the payload of the defect: the agentic
    // CSP is the only policy that permits a direct browser->provider request.
    expect(after.headers).not.toContain('api.openai.com');
    expect(after.worker).toBe(STANDALONE_WORKER);
    expect(after.precache).toBe(false);
  });

  it('leaves an emitted artifact byte-identical when a hosted dev server shuts down', () => {
    // The hosted mode of the same hook is the destructive one: it deletes the
    // web manifest and overwrites the offline worker with the kill switch.
    // `playwright.agent.servers.mjs` starts exactly this process on :4187.
    const artifact = seedArtifact();

    const run = runViteNode(artifact, { VITE_HOSTED_ACCESS_ENABLED: 'true' });

    expect(run.status).toBe(0);
    const after = artifactBytes(artifact);
    expect(after.headers).toBe(STANDALONE_HEADERS);
    expect(after.worker).toBe(STANDALONE_WORKER);
    expect(after.worker).not.toContain('GIMPSHOP_HOSTED_KILL_SWITCH');
    expect(after.manifest).toBe(true);
    expect(after.precache).toBe(false);
  });

  it('registers the writing plugin for a build and withholds it from serve', async () => {
    // Vite's own plugin filter is what enforces this, so ask Vite rather than
    // reading the source: `apply: 'build'` means the plugin is not in the
    // container at all during `serve`, so no hook of it can fire on shutdown.
    const build = await resolveConfig({ configFile: CONFIG_FILE, logLevel: 'silent' }, 'build');
    const serve = await resolveConfig({ configFile: CONFIG_FILE, logLevel: 'silent' }, 'serve');
    const names = (plugins: readonly { name: string }[]) => plugins.map((plugin) => plugin.name);

    expect(names(build.plugins)).toContain('gimpshop-hosted-artifact-post-build');
    expect(names(serve.plugins)).not.toContain('gimpshop-hosted-artifact-post-build');
    // The read-only half stays in dev: the hosted dev server has to keep
    // serving the hosted document, and a transform writes nothing to disk.
    expect(names(serve.plugins)).toContain('gimpshop-hosted-artifact-boundary');
  });

  it('keeps the hosted dev server serving the hosted document', async () => {
    // The read-only half of the boundary must survive the fence: `serve` still
    // has to strip the PWA manifest and stamp the hosted marker, because
    // :4187 is the only environment the hosted browser suite ever sees.
    vi.stubEnv('VITE_HOSTED_ACCESS_ENABLED', 'true');
    try {
      const serve = await resolveConfig({ configFile: CONFIG_FILE, logLevel: 'silent' }, 'serve');
      const boundary = serve.plugins.find((plugin) => plugin.name === 'gimpshop-hosted-artifact-boundary');
      const transform = boundary?.transformIndexHtml;

      expect(typeof transform).toBe('function');
      const html = '<head><link rel="manifest" href="/manifest.webmanifest">'
        + '<meta name="apple-mobile-web-app-capable" content="yes"></head>';
      const transformed = (transform as (input: string) => string).call(boundary, html);

      expect(transformed).not.toContain('rel="manifest"');
      expect(transformed).not.toContain('apple-mobile-web-app-capable');
      expect(transformed).toContain('<meta name="gimpshop-hosted-build" content="true">');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('leaves no gimpshop plugin able to write from a dev shutdown', async () => {
    // Generalised so the next post-build hook cannot repeat the mistake under a
    // different plugin name.
    const serve = await resolveConfig({ configFile: CONFIG_FILE, logLevel: 'silent' }, 'serve');

    const writers = serve.plugins
      .filter((plugin) => plugin.name.startsWith('gimpshop-') && plugin.closeBundle !== undefined)
      .map((plugin) => plugin.name);

    expect(writers).toEqual([]);
  });
});
