import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import type { ConfigEnv, UserConfig } from 'vite';

import config, { isViteNodeProcess } from '../../vite.config';

const loadConfig = config as (env: ConfigEnv) => UserConfig;
const env = (command: 'serve' | 'build'): ConfigEnv => ({ command, mode: command === 'serve' ? 'development' : 'production', isSsrBuild: false, isPreview: false });

describe('vite-node startup does not start the dev-server file watcher', () => {
  it('detects the vite-node entry script (bin link or mjs) and honours the opt-in', () => {
    expect(isViteNodeProcess(['node', '/repo/node_modules/vite-node/vite-node.mjs'], {})).toBe(true);
    expect(isViteNodeProcess(['node', '/repo/node_modules/.bin/vite-node'], {})).toBe(true);
    expect(isViteNodeProcess(['node', '/repo/node_modules/.bin/vite-node'], { GIMPSHOP_VITE_NODE_WATCH: '1' })).toBe(false);
    expect(isViteNodeProcess(['node', '/repo/node_modules/vite/bin/vite.js'], {})).toBe(false);
    expect(isViteNodeProcess(['node', '/repo/node_modules/vitest/vitest.mjs'], {})).toBe(false);
    expect(isViteNodeProcess(['node'], {})).toBe(false);
  });

  it('leaves the watcher untouched for dev serve, build and vitest (this process is vitest)', () => {
    expect(isViteNodeProcess()).toBe(false);
    expect('watch' in (loadConfig(env('serve')).server ?? {})).toBe(false);
    expect('watch' in (loadConfig(env('build')).server ?? {})).toBe(false);
  });

  it('resolves server.watch to null when a real vite-node process loads the config, and not with the opt-in', () => {
    mkdirSync('.tmp', { recursive: true });
    const dir = mkdtempSync(join(resolve('.tmp'), 'vite-node-no-watch-'));
    try {
      const probe = join(dir, 'probe.ts');
      // Same inline override the vite-node CLI passes (`server.watch: null`); Vite's mergeConfig drops it on its own.
      writeFileSync(probe, [
        "import { resolveConfig } from 'vite';",
        `const resolved = await resolveConfig({ configFile: ${JSON.stringify(resolve('vite.config.ts'))}, root: ${JSON.stringify(resolve('.'))}, logLevel: 'silent', server: { watch: null } }, 'serve');`,
        "console.log('WATCH=' + (resolved.server.watch === null ? 'null' : 'object'));",
      ].join('\n'));
      const run = (extraEnv: Record<string, string>) => spawnSync(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), probe], { env: { ...process.env, ...extraEnv }, encoding: 'utf8' });
      const off = run({});
      expect(off.stdout, off.stderr).toContain('WATCH=null');
      const on = run({ GIMPSHOP_VITE_NODE_WATCH: '1' });
      expect(on.stdout, on.stderr).toContain('WATCH=object');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
