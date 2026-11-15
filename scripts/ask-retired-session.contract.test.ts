import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(resolve(path), 'utf8');

describe('Ask has one canvas session entry', () => {
  it('keeps the predecessor workspace out of the canvas gateway and production graph', () => {
    const canvas = source('src/ui/canvas/CanvasView.tsx');
    const actions = source('src/ui/canvas/CanvasActionsContext.tsx');
    expect(canvas).toContain('createCreativePartnerSession');
    expect(actions).toContain('createCreativePartnerSession');
    expect(canvas).not.toContain('createCreativeSession');
    expect(actions).not.toContain('createCreativeSession');
    expect(canvas).not.toContain('prepareAgentAutopilotOutputV1');
    expect(actions).not.toContain('prepareAgentAutopilotOutputV1');
    for (const path of [
      'src/ui/canvas/agent/creativeSessionCanvasHost.ts',
      'src/automationRuntime/creativeSessionCoordinator.ts',
      'src/ui/canvas/agent/agentAutopilotOutput.ts',
      'src/ui/canvas/agent/agentAutopilotOutputPublication.ts',
      'src/ui/automation/agentRun/creative/CreativeSessionExperience.tsx',
      'src/ui/automation/agentRun/creative/planner/CreativePlannerWorkspacePanel.tsx',
    ]) expect(existsSync(resolve(path)), path).toBe(false);
  });
});
