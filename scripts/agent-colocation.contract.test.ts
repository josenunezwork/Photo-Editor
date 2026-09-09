import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_SIX_GOLDEN,
  currentSixGoldenReceipt,
} from '@/lib/automation/agent/run/persistedAgentRunReceipt.testFixtures';
import {
  CURRENT_SIX_HISTORY_ENTRY_JSON,
  currentSixHistoryEntry,
} from '../tests/e2e/agent-colocation-history-fixture';
import {
  AgentRunHistoryStore,
  type AgentRunHistoryAppendInputV1,
} from '@/lib/automation/agent/run/agentRunHistoryStore';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '..');
const runner = readFileSync(resolve(repositoryRoot, 'scripts/run-agent-colocation-canary.mjs'), 'utf8');
const config = readFileSync(resolve(repositoryRoot, 'playwright.agent-colocation.config.ts'), 'utf8');

describe('Agent Replay colocation canary driver', () => {
  it('pins the exact Node 24, typecheck, build, preview, and Playwright boundary', () => {
    expect(runner).toContain('process.versions.node.split(\'.\')[0]');
    expect(runner).toContain('nodeMajor !== 24');
    expect(runner).toContain('[tscBin, \'-b\']');
    expect(runner).toContain('[viteBin, \'build\']');
    expect(runner).toContain('[playwrightBin, \'test\', \'--config=playwright.agent-colocation.config.ts\']');
    expect(runner).toContain('spawn(command, args,');
    expect(runner).toContain('const requestedOutDir = process.env.GIMPSHOP_BUILD_OUT_DIR?.trim();');
    expect(runner).toContain('const outDir = resolveAgentColocationOutput(root, requestedOutDir);');
    expect(runner).toContain('GIMPSHOP_BUILD_OUT_DIR');
    expect(runner).toContain("env.NODE_ENV = 'production';");
    expect(runner).toContain('output directory:');
    expect(runner).toContain('env.npm_package_version = packageJson.version');
    expect(runner).toContain('process.once(\'SIGINT\', interrupt)');
    expect(runner).toContain('await stopAll()');
  });

  it('removes ambient build selectors and leaves Playwright responsible for no server startup', () => {
    expect(runner).toContain('if (/^(?:VITE|GIMPSHOP)_/u.test(key)) delete env[key];');
    expect(runner).toContain('env.VITE_AGENTIC_BUILD = \'true\';');
    expect(config).not.toContain('webServer');
    expect(config).toContain('actionTimeout: 15_000');
    expect(config).toContain('navigationTimeout: 15_000');
    expect(config).toContain('baseURL: `http://127.0.0.1:${port.toString()}`');
  });

  it('rejects unsafe or stale output paths before any build child can start', async () => {
    const { resolveAgentColocationOutput } = await import('./agent-colocation-output.mjs');
    const root = resolve(repositoryRoot);
    expect(resolveAgentColocationOutput(root, undefined)).toBe(join(root, '.tmp', 'agent-colocation-dist'));
    expect(() => resolveAgentColocationOutput(root, '.tmp')).toThrow();
    expect(resolveAgentColocationOutput(root, '.tmp/fresh-dist')).toBe(join(root, '.tmp', 'fresh-dist'));
    for (const requested of ['.', 'src', '..']) {
      expect(() => resolveAgentColocationOutput(root, requested)).toThrow();
    }

    const externalParent = mkdtempSync(join(tmpdir(), 'agent-colocation-output-'));
    try {
      expect(() => resolveAgentColocationOutput(root, externalParent)).toThrow(/fresh nonexistent/u);
      const freshExternal = join(externalParent, 'fresh-dist');
      expect(resolveAgentColocationOutput(root, freshExternal)).toBe(join(realpathSync(externalParent), 'fresh-dist'));
    } finally {
      rmSync(externalParent, { force: true, recursive: true });
    }

    const resolvePosition = runner.indexOf('const outDir = resolveAgentColocationOutput(root, requestedOutDir);');
    const buildPosition = runner.indexOf('const typecheckCode = await run(');
    expect(resolvePosition).toBeGreaterThanOrEqual(0);
    expect(buildPosition).toBeGreaterThan(resolvePosition);
  });

  it('exits before tsc or Vite when the runner receives a rejected output path', () => {
    const externalParent = mkdtempSync(join(tmpdir(), 'agent-colocation-output-process-'));
    try {
      for (const requested of ['.', 'src', '..', externalParent]) {
        const child = spawnSync(
          process.execPath,
          [resolve(repositoryRoot, 'scripts/run-agent-colocation-canary.mjs')],
          {
            cwd: repositoryRoot,
            encoding: 'utf8',
            env: { ...process.env, GIMPSHOP_BUILD_OUT_DIR: requested, NODE_ENV: 'production' },
          },
        );
        const output = `${child.stdout}${child.stderr}`;
        expect(child.error).toBeUndefined();
        expect(child.status).not.toBe(0);
        expect(output).toContain('Agent colocation');
        expect(output).not.toContain('[agent-colocation] output directory:');
      }
    } finally {
      rmSync(externalParent, { force: true, recursive: true });
    }
  });

  it('rejects a redirected .tmp subtree for both default and explicit output', async () => {
    const { resolveAgentColocationOutput } = await import('./agent-colocation-output.mjs');
    const temporaryRoot = mkdtempSync(join(tmpdir(), 'agent-colocation-repo-'));
    try {
      mkdirSync(join(temporaryRoot, 'src'));
      symlinkSync('src', join(temporaryRoot, '.tmp'), 'dir');
      expect(() => resolveAgentColocationOutput(temporaryRoot, undefined)).toThrow(/non-symlink/u);
      expect(() => resolveAgentColocationOutput(temporaryRoot, '.tmp')).toThrow(/non-symlink/u);
    } finally {
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  });

  it('rejects an output child redirected to another .tmp child', async () => {
    const { resolveAgentColocationOutput } = await import('./agent-colocation-output.mjs');
    const temporaryRoot = mkdtempSync(join(tmpdir(), 'agent-colocation-repo-child-'));
    try {
      mkdirSync(join(temporaryRoot, '.tmp'));
      mkdirSync(join(temporaryRoot, '.tmp', 'victim'));
      symlinkSync('victim', join(temporaryRoot, '.tmp', 'out'), 'dir');
      expect(() => resolveAgentColocationOutput(temporaryRoot, '.tmp/out')).toThrow(/redirect/u);
    } finally {
      rmSync(temporaryRoot, { force: true, recursive: true });
    }
  });

  it('keeps the browser seed byte-identical to the current source receipt corpus', () => {
    expect(JSON.stringify(currentSixGoldenReceipt())).toBe(CURRENT_SIX_GOLDEN);
    const receipt = JSON.parse(CURRENT_SIX_GOLDEN) as Record<string, unknown>;
    expect(receipt.version).toBe('agent-run-receipt-v1');
    expect(receipt.terminal).toEqual({ stage: 'finished', status: 'agent-completed' });
  });

  it('accepts the exact browser history row through the shipped history schema', async () => {
    const store = new AgentRunHistoryStore({ indexedDb: new IDBFactory() });
    const entry = currentSixHistoryEntry() as unknown as AgentRunHistoryAppendInputV1;
    const result = await store.append(entry);
    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    expect(JSON.stringify(result.entry)).toBe(CURRENT_SIX_HISTORY_ENTRY_JSON);

    const listed = await store.list();
    expect(listed).toMatchObject({ status: 'listed', corruptCount: 0 });
    if (listed.status !== 'listed') return;
    expect(listed.entries).toHaveLength(1);
    expect(JSON.stringify(listed.entries[0])).toBe(CURRENT_SIX_HISTORY_ENTRY_JSON);
  });
});
