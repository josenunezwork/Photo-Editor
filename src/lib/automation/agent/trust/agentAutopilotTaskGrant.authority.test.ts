import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const sourceRoot = join(process.cwd(), 'src');

function productionSources(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return productionSources(path);
    return /\.(?:ts|tsx)$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name) ? [path] : [];
  });
}

describe('Autopilot task grant authority', () => {
  it('keeps minting out of generic production paths and retires per-request reservations', () => {
    const sources = productionSources(sourceRoot).filter((path) => !path.endsWith(join('trust', 'agentAutopilotTaskGrant.ts')));
    const mintCallers = sources.filter((path) => readFileSync(path, 'utf8').includes('createAgentAutopilotTaskGrantV1('));
    const legacyReservations = sources.filter((path) => readFileSync(path, 'utf8').includes('reserveAgentAutopilotProviderRequestV1('));
    expect(mintCallers).toEqual([join(sourceRoot, 'ui', 'automation', 'agentRun', 'AgentRunWorkspace.tsx')]);
    expect(legacyReservations).toEqual([]);
    expect(statSync(join(sourceRoot, 'lib', 'automation', 'agent', 'trust', 'agentAutopilotTaskGrant.ts')).isFile()).toBe(true);
  });
});
