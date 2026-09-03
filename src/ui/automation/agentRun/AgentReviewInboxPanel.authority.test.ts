import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync(
  new URL('./AgentReviewInboxPanel.tsx', import.meta.url),
  'utf8',
);
const channelSource = readFileSync(
  new URL(
    '../../../lib/automation/agent/review/agentReviewInboxChannel.ts',
    import.meta.url,
  ),
  'utf8',
);

const importSpecifiers = [
  ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
  ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
].map((match) => match[1]!);

describe('AgentReviewInboxPanel authority boundary', () => {
  it('contains no decision control tokens', () => {
    const bannedTokens = [
      'onApprove',
      'onKeep',
      'onUndo',
      'Approve',
      'Keep Edit',
      'Undo Edit',
      'Resume',
      'Retry',
    ] as const;

    for (const token of bannedTokens) {
      expect(source, `panel source must not contain ${token}`).not.toContain(
        token,
      );
    }
  });

  it('imports no review component owned by Agent Run', () => {
    const bannedComponents = [
      'AgentDiffViewer',
      'DeferredMilestoneReview',
      'AgentRepairOfferCard',
      'AgentConversationThread',
    ] as const;

    for (const component of bannedComponents) {
      expect(
        source,
        `panel source must not reference ${component}`,
      ).not.toContain(component);
    }
  });

  it('does not cross the Agent Run internals or AgentRunWorkspace value boundary', () => {
    const internalDirectories = [
      'workspace',
      'ghost',
      'hooks',
      'plan',
      'proposal',
      'provider',
      'repair',
      'reviewed',
      'run',
    ] as const;
    expect(
      importSpecifiers.some(
        (specifier) => internalDirectories.some(
          (directory) =>
            specifier.startsWith(`./${directory}/`) ||
            specifier.startsWith(
              `@/ui/automation/agentRun/${directory}/`,
            ),
        ),
      ),
    ).toBe(false);
    expect(
      /^\s*import(?!\s+type\b)[^;]*\bAgentRunWorkspace\b[^;]*from\s+['"][^'"]+['"];?/gmu.test(
        source,
      ),
    ).toBe(false);
  });

  it('keeps the automation channel UI-neutral', () => {
    expect(channelSource).not.toMatch(/from\s+['"]react['"]/u);
    expect(channelSource).not.toMatch(/\buseSyncExternalStore\s*\(/u);
  });
});
