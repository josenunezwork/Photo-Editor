import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(import.meta.dirname, 'PanelDock.tsx'), 'utf8');

describe('Automation focus routing', () => {
  it('focuses the Agent Run goal after expanding Automation for a generic focus command', () => {
    expect(source).toContain("document.querySelector<HTMLTextAreaElement>('#agent-run-goal')");
    expect(source).toContain('goal.focus({ preventScroll: true })');
    const focusCommandStart = source.indexOf("if (detail.command === 'focus') {");
    const focusCommandEnd = source.indexOf("if (detail.command === 'show')", focusCommandStart);
    const focusCommand = source.slice(focusCommandStart, focusCommandEnd);
    expect(focusCommand).toContain('setAutomationPanelCollapsed(false);');
    expect(focusCommand).toContain('window.requestAnimationFrame(() => focusAgentRunGoal());');
  });

  it('keeps retrying focus within a bounded animation-frame window for lazy and narrow mounts', () => {
    expect(source).toContain('const AGENT_RUN_GOAL_FOCUS_MAX_FRAMES = 4;');
    expect(source).toContain('attempt >= AGENT_RUN_GOAL_FOCUS_MAX_FRAMES');
    expect(source).toContain('window.requestAnimationFrame(() => focusAgentRunGoal(attempt + 1));');
  });
});
