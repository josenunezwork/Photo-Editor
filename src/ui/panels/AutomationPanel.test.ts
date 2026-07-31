import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(import.meta.dirname, 'AutomationPanel.tsx'), 'utf8');

describe('AutomationPanel execution availability', () => {
  it('natively disables every execution entry point when coordination is unavailable', () => {
    expect(source).toMatch(/disabled=\{!automationExecution\.available \|\| !hasDocument \|\| running\}\s+onClick=\{\(\) => void runVariants\(\)\}/);
    expect(source).toMatch(/disabled=\{!automationExecution\.available \|\| !hasDocument \|\| running\}\s+onClick=\{\(\) => void runRecipe\(\)\}/);
    expect(source).toMatch(/disabled=\{!automationExecution\.available \|\| batchProjectDocumentCount === 0 \|\| running\}\s+onClick=\{\(\) => void runProjectBatch\(\)\}/);
    expect(source).toMatch(/disabled=\{!automationExecution\.available \|\| batchFiles\.length === 0 \|\| running\}\s+onClick=\{\(\) => void runBatch\(\)\}/);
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

  it('places Agent Run at the operator-facing panel surface before saved reports', () => {
    expect(source).toContain("await import('@/ui/automation/AgentRunWorkspace')");
    expect(source).toContain('const AgentRunWorkspace = __LOCAL_AGENT_RUNS__');
    const agentRun = source.indexOf('<AgentRunWorkspace executionAvailable={automationExecution.available} />');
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
