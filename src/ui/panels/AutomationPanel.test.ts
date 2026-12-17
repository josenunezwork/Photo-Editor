import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(import.meta.dirname, 'AutomationPanel.tsx'), 'utf8');

describe('AutomationPanel execution availability', () => {
  it('natively disables every execution entry point when coordination is unavailable', () => {
    // Native `disabled` carries only the non-busy reasons; a run in flight is
    // aria-disabled so a focused button keeps focus, and each onClick refuses
    // while the synchronous busy latch is held.
    expect(source).toMatch(/aria-disabled=\{!automationExecution\.available \|\| !hasDocument \|\| running\}\s+disabled=\{!automationExecution\.available \|\| !hasDocument\}\s+onClick=\{\(\) => \{ if \(!runningRef\.current\) void runVariants\(\); \}\}/);
    expect(source).toMatch(/aria-disabled=\{!automationExecution\.available \|\| !hasDocument \|\| running\}\s+disabled=\{!automationExecution\.available \|\| !hasDocument\}\s+onClick=\{\(\) => \{ if \(!runningRef\.current\) void runRecipe\(\); \}\}/);
    expect(source).toMatch(/aria-disabled=\{!automationExecution\.available \|\| batchProjectDocumentCount === 0 \|\| running\}\s+disabled=\{!automationExecution\.available \|\| batchProjectDocumentCount === 0\}\s+onClick=\{\(\) => \{ if \(!runningRef\.current\) void runProjectBatch\(\); \}\}/);
    expect(source).toMatch(/aria-disabled=\{!automationExecution\.available \|\| batchFiles\.length === 0 \|\| running\}\s+disabled=\{!automationExecution\.available \|\| batchFiles\.length === 0\}\s+onClick=\{\(\) => \{ if \(!runningRef\.current\) void runBatch\(\); \}\}/);
    expect(source).not.toMatch(/(?<![-\w])disabled=\{[^}]*\brunning\b/);
  });

  it('keeps unavailable controls tied to their accessible explanation', () => {
    expect(source.match(/aria-describedby=\{!automationExecution\.available \? 'automation-execution-unavailable' : undefined\}/g)).toHaveLength(4);
    expect(source).toContain('id="automation-execution-unavailable"');
  });

  it('uses the safe AI Treatment replay report projection for direct commands and event reports', () => {
    expect(source).toContain('aiTreatmentPlanReplayReportMarkdown(detail.result, detail.provenance)');
    expect(source).toContain("title: detail.result.recipeName + ' AI Treatment Plan Replay'");
    expect(source).toContain("title: result.recipeName + ' AI Treatment Plan Replay'");
    expect(source).toContain("reportFileName(result.recipeId, 'ai-treatment-plan-replay')");
    expect(source).toContain('planFingerprint: command.artifact.planFingerprint');
    expect(source).toContain("aria-label={report.title + ' report'}");
    expect(source).toContain("'Copied ' + latestReport.title + ' report.'");
    expect(source).toContain("'Downloaded ' + latestReport.title + ' report.'");
    expect(source).not.toContain('Reviewed AI Treatment');
    expect(source).not.toContain('Ran reviewed AI treatment');
  });

  // IMP30 lane A: Agent Run moved out of this panel into its own full-height
  // workspace. The panel keeps the entry point — first, before the recipe
  // picker and the saved reports — so the surface is still findable from the
  // dock, and it opens the workspace without importing any agent code.
  //
  // `ecc55eda` made Ask the editing entry: the opener now calls `openAskEntry`
  // from `@/lib/shell/askEntryRouting`, which selects the Ask surface before
  // opening. That module is shell state whose only import is the same
  // `agentWorkspaceLayout` store, so the no-agent-code boundary below still
  // holds; the `data-agent-run-panel-opener` hook and its ordering are unchanged.
  it('opens Ask from the operator-facing panel surface before saved reports', () => {
    expect(source).not.toContain("await import('@/ui/automation/agentRun/AgentRunWorkspace')");
    expect(source).not.toContain('<AgentRunWorkspace');
    expect(source).toContain("import { openAskEntry } from '@/lib/shell/askEntryRouting';");
    expect(source).toContain('const agentRunAvailable = __AGENT_RUNS__;');
    const agentRun = source.indexOf('data-agent-run-panel-opener="true"');
    const recipe = source.indexOf('id="automation-recipe-select"');
    const latestReport = source.indexOf('{latestReport ? <AutomationLatestReport');
    expect(agentRun).toBeGreaterThan(0);
    expect(agentRun).toBeLessThan(recipe);
    expect(agentRun).toBeLessThan(latestReport);
  });

  it('does not pass generic editor command authority into Agent Run', () => {
    expect(source).not.toContain('runEditorCommandInSession={runAgentEditorCommandInSession}');
    expect(source).not.toContain('const runAgentEditorCommandInSession = useCallback');
  });
});
