import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(import.meta.dirname, 'MenuBar.tsx'), 'utf8');

describe('Agent Run menu entry', () => {
  it('only exposes the direct command when the local Agent Run capability is compiled in', () => {
    expect(source).toContain("...(__LOCAL_AGENT_RUNS__ ? [agentRunItem()] : []),");
    expect(source).toContain("commandId: 'editor.window.agent-run'");
  });

  it('uses the accessible Agent Run name and routes through the focused Automation path', () => {
    expect(source).toContain("label: 'Agent Run…'");
    expect(source).toContain('const agentRunItem = (): DropdownItem => ({');
    const agentRunStart = source.indexOf('const agentRunItem = (): DropdownItem => ({');
    const agentRunEnd = source.indexOf('\n  });', agentRunStart);
    expect(source.slice(agentRunStart, agentRunEnd)).toContain('onSelect: () => openAutomationPanel(true)');
  });

  it('keeps Automation Panel as the secondary route in the Window panel list', () => {
    const panelsStart = source.indexOf("label: 'Panels',");
    const panelsEnd = source.indexOf("label: 'Focus Panel',", panelsStart);
    const panels = source.slice(panelsStart, panelsEnd);
    expect(panels.indexOf('agentRunItem()')).toBeLessThan(panels.indexOf('automationPanelItem()'));
  });
});
