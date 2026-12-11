import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseResponse } from '../../src/lib/platform/host/desktopBridgeContract';
import {
  candidatePaths,
  detectAiCatalog,
  INHERITED_ENV_KEYS,
  isSafeExecutable,
  nodeCatalogDeps,
  parseOllamaList,
  parseVersion,
  scrubbedEnvironment,
  type CatalogDeps,
} from './aiCliCatalog';

// Stub binaries only, in a fake home under the temp folder: no live CLI is run.
let home = '';
beforeAll(() => { home = mkdtempSync(nodePath.join(tmpdir(), 'ai-catalog-test-')); });
afterAll(() => { rmSync(home, { recursive: true, force: true }); });

function stub(relative: string, body: string, mode = 0o755): string {
  const path = nodePath.join(home, relative);
  mkdirSync(nodePath.dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, mode);
  return path;
}

/** The real stat and probe, with the candidate list rooted at the fake home only. */
function depsAt(): CatalogDeps {
  const real = nodeCatalogDeps();
  const allowed = new Set(Object.values(candidatePaths(home)).flat().filter(path => path.startsWith(home)));
  return { ...real, home, platform: 'darwin', stat: path => (allowed.has(path) ? real.stat(path) : Promise.resolve(null)) };
}

describe('aiCliCatalog', () => {
  it('finds stub CLIs at the fixed ~/.local/bin and npm-global locations and reads --version', async () => {
    stub('.local/bin/codex', 'echo "codex-cli 0.153.4"');
    stub('.npm-global/bin/claude', 'echo "2.1.9 (Claude Code)"');
    stub('.local/bin/agy', 'echo broken >&2; exit 2');
    stub('.local/bin/ollama', 'if [ "$1" = list ]; then printf "NAME ID SIZE MODIFIED\\nllama3.2:latest abc 2GB now\\nqwen2.5-vl:7b def 5GB now\\n"; fi');
    const catalog = await detectAiCatalog(depsAt());
    expect(catalog.clis).toEqual([{ id: 'codex', version: '0.153.4' }, { id: 'claude', version: '2.1.9' }]);
    expect(catalog.local.map(entry => entry.id)).toEqual(['ollama:llama3.2:latest', 'ollama:qwen2.5-vl:7b']);
    expect(parseResponse('ai.list', { ok: true, value: { clis: catalog.clis, local: catalog.local } }).ok).toBe(true);
    expect(catalog.runnable.get('codex')?.path).toBe(nodePath.join(home, '.local/bin/codex'));
    expect(catalog.runnable.has('agy')).toBe(false);
    expect(catalog.runnable.get('ollama:qwen2.5-vl:7b')).toMatchObject({ kind: 'ollama', model: 'qwen2.5-vl:7b' });
  });

  it('skips a world- or group-writable candidate and a folder', async () => {
    expect(isSafeExecutable({ isFile: true, mode: 0o100755 })).toBe(true);
    expect(isSafeExecutable({ isFile: true, mode: 0o100777 })).toBe(false);
    expect(isSafeExecutable({ isFile: true, mode: 0o100775 })).toBe(false);
    expect(isSafeExecutable({ isFile: true, mode: 0o100644 })).toBe(false);
    expect(isSafeExecutable({ isFile: false, mode: 0o040755 })).toBe(false);
    expect(isSafeExecutable(null)).toBe(false);
    const writable = stub('.local/bin/agy', 'echo 9.9.9', 0o777);
    chmodSync(writable, 0o777);
    const catalog = await detectAiCatalog(depsAt());
    expect(catalog.runnable.has('agy')).toBe(false);
  });

  it('probes --version with a 5 s timeout and never names a config or credential path', async () => {
    const probes: { file: string; args: readonly string[]; timeoutMs: number }[] = [];
    const statted: string[] = [];
    await detectAiCatalog({
      home: '/Users/someone', platform: 'darwin',
      stat: async (path) => { statted.push(path); return { isFile: true, mode: 0o100755 }; },
      probe: async (file, args, timeoutMs) => { probes.push({ file, args, timeoutMs }); return '1.0.0'; },
    });
    expect(probes.filter(probe => probe.args[0] === '--version').map(probe => probe.timeoutMs)).toEqual([5000, 5000]); // codex, claude (agy is not offered)
    for (const path of [...statted, ...probes.map(probe => probe.file)]) {
      expect(path).not.toMatch(/\/\.(codex|claude|gemini|config|antigravity|ollama)\//u);
      expect(path).toMatch(/\/(codex|claude|agy|ollama)$/u);
    }
  });

  it('a hanging --version is cut off and the CLI left out', async () => {
    const real = nodeCatalogDeps();
    const path = stub('hang/codex', 'sleep 30');
    const started = Date.now();
    await expect(real.probe(path, ['--version'], 300)).rejects.toThrow('probe failed');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('parses versions and ollama lists defensively', () => {
    expect(parseVersion('codex-cli 0.153.4\n')).toBe('0.153.4');
    expect(parseVersion('\n  v1.2.3-beta.1 build\n')).toBe('1.2.3-beta.1');
    expect(parseVersion('')).toBeNull();
    expect(parseVersion('nightly')).toBe('nightly');
    expect(parseOllamaList('NAME ID\n-bad x\nok:1 y\nok:1 z\n../evil x\n')).toEqual(['ok:1']);
  });

  it('the scrubbed environment carries the allowlist and a fixed PATH only', () => {
    const env = scrubbedEnvironment({ HOME: '/h', PATH: '/evil', OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', GEMINI_API_KEY: 'k', LANG: 'C' });
    expect(Object.keys(env).sort()).toEqual(['HOME', 'LANG', 'PATH']);
    expect(env.PATH).not.toContain('/evil');
    expect(INHERITED_ENV_KEYS.some(key => /KEY|TOKEN|SECRET/u.test(key))).toBe(false);
  });
});

describe('fix round 1: nothing a local entry runs leaves the Mac', () => {
  const LIST = 'NAME  ID  SIZE  MODIFIED\nllava:7b  8dd30f6b0cb1  4.7 GB  2 days ago\ngpt-oss:120b-cloud  569662207105  -  1 day ago\nqwen3-coder:cloud  aa11bb22cc33  -  1 day ago\n';
  it('an Ollama cloud model is not offered as a local, on-this-Mac source', async () => {
    expect(parseOllamaList(LIST)).toEqual(['llava:7b']);
    const catalog = await detectAiCatalog({ home: '/h', platform: 'darwin',
      stat: async path => (path === '/opt/homebrew/bin/ollama' ? { isFile: true, mode: 0o755 } : null), probe: async () => LIST });
    expect(catalog.local.map(entry => entry.id)).toEqual(['ollama:llava:7b']);
    expect([...catalog.runnable.keys()]).toEqual(['ollama:llava:7b']);
  });
  it('agy is not offered until a tools-off mode is proven for it', async () => {
    const catalog = await detectAiCatalog({ home: '/h', platform: 'darwin',
      stat: async path => (/\/(agy|codex)$/u.test(path) ? { isFile: true, mode: 0o755 } : null), probe: async () => '1.2.3\n' });
    expect(catalog.clis.map(cli => cli.id)).toEqual(['codex']);
    expect(catalog.runnable.has('agy')).toBe(false);
  });
});
