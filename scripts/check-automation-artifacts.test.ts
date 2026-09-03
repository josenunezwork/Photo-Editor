import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  canonicalAutomationManifestCopyErrors,
  checkAutomationArtifacts,
  isCliInvocation,
} from './check-automation-artifacts';

const COPY_ERROR =
  'automation-agent-kit/manifest/gimpshop-automation-tools.json must be a byte-for-byte copy of docs/generated/gimpshop-automation-tools.json.';

describe('automation artifact checker', () => {
  it('requires the agent-kit automation manifest to be a byte-for-byte canonical copy', () => {
    const canonical = '{\n  "generatedAt": "2026-09-02T00:00:00.000Z"\n}\n';
    expect(canonicalAutomationManifestCopyErrors(canonical, canonical)).toEqual([]);
    expect(canonicalAutomationManifestCopyErrors(
      canonical,
      canonical.replace('2026-09-02', '2026-09-03'),
    )).toEqual([COPY_ERROR]);
    expect(canonicalAutomationManifestCopyErrors(canonical, canonical.trimEnd())).toHaveLength(1);
    expect(checkAutomationArtifacts({
      agentKitManifestText: canonical.replace('2026-09-02', '2026-09-03'),
      runPlanningContractCheck: false,
    })).toContain(COPY_ERROR);
  });

  it('runs only for direct and vite-node CLI invocations', () => {
    const moduleUrl = new URL('./check-automation-artifacts.ts', import.meta.url).href;
    expect(isCliInvocation(moduleUrl, ['node', fileURLToPath(moduleUrl)])).toBe(true);
    expect(isCliInvocation(
      moduleUrl,
      ['node', '/repo/node_modules/.bin/vite-node'],
      'automation:artifacts:check',
    )).toBe(true);
    expect(isCliInvocation(moduleUrl, ['node', '/repo/node_modules/.bin/vite-node'])).toBe(false);
    expect(isCliInvocation(moduleUrl, ['node', '/repo/node_modules/vitest/vitest.mjs'])).toBe(false);
    expect(isCliInvocation(moduleUrl, ['node'])).toBe(false);
  });
});
