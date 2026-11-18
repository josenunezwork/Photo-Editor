import { describe, expect, it } from 'vitest';

import { projectAutomationZoomCappedHeight } from './ProjectAutomationWorkspace';

describe('ProjectAutomationWorkspace view-model guards', () => {
  it('caps CSS-zoomed surfaces to their effective visual viewport', () => {
    expect(projectAutomationZoomCappedHeight({ offsetHeight: 900, rectHeight: 1800, viewportHeight: 900 })).toBe(450);
  });
});
