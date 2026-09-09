import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_SIX_GOLDEN,
  currentSixGoldenReceipt,
} from '@/lib/automation/agent/run/persistedAgentRunReceipt.testFixtures';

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
    expect(runner).toContain('GIMPSHOP_BUILD_OUT_DIR');
    expect(runner).toContain('env.npm_package_version = packageJson.version');
    expect(runner).toContain('process.once(\'SIGINT\', interrupt)');
    expect(runner).toContain('await stopAll()');
  });

  it('removes ambient build selectors and leaves Playwright responsible for no server startup', () => {
    expect(runner).toContain('if (/^(?:VITE|GIMPSHOP)_/u.test(key)) delete env[key];');
    expect(runner).toContain('env.VITE_AGENTIC_BUILD = \'true\';');
    expect(config).not.toContain('webServer');
    expect(config).toContain('baseURL: `http://127.0.0.1:${port.toString()}`');
  });

  it('keeps the browser seed byte-identical to the current source receipt corpus', () => {
    expect(JSON.stringify(currentSixGoldenReceipt())).toBe(CURRENT_SIX_GOLDEN);
    const receipt = JSON.parse(CURRENT_SIX_GOLDEN) as Record<string, unknown>;
    expect(receipt.version).toBe('agent-run-receipt-v1');
    expect(receipt.terminal).toEqual({ stage: 'finished', status: 'agent-completed' });
  });
});
