import { PROJECT_AUTOMATION_LOCAL_COPY } from './projectAutomationWorkspaceCopy';
import { describe, expect, it } from 'vitest';

import {
  PROJECT_AUTOMATION_INITIAL_DESCRIPTION,
  projectAutomationActivationFocusWorkspace,
  projectAutomationCloseBlocked,
  projectAutomationEntryCopy,
  projectAutomationWorkspaceSurface,
  projectAutomationZoomCappedHeight,
} from './ProjectAutomationWorkspace';

describe('ProjectAutomationWorkspace view-model guards', () => {
  it('keeps the entry screen planning-only and names local-region handoffs accurately', () => {
    expect(PROJECT_AUTOMATION_INITIAL_DESCRIPTION).toBe(PROJECT_AUTOMATION_LOCAL_COPY.description);
    expect(projectAutomationEntryCopy(true)).toMatchObject({ title: 'Local Region Review', closeLabel: 'Close Local Region Review' });
  });

  it('blocks close only while planning is active and retains inactive workspaces safely', () => {
    expect(projectAutomationCloseBlocked({ aiPlanning: true, canaryRunning: false, intentPlanning: false, running: false })).toBe(true);
    expect(projectAutomationCloseBlocked({ aiPlanning: false, approving: true, canaryRunning: false, intentPlanning: false, running: false })).toBe(true);
    expect(projectAutomationWorkspaceSurface('ai', 'intent')).toBe('retained-hidden');
    expect(projectAutomationActivationFocusWorkspace('ai', 'intent')).toBe('intent');
  });

  it('caps CSS-zoomed surfaces to their effective visual viewport', () => {
    expect(projectAutomationZoomCappedHeight({ offsetHeight: 900, rectHeight: 1800, viewportHeight: 900 })).toBe(450);
  });
});
