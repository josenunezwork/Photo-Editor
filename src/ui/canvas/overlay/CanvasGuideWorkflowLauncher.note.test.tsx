// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { CanvasGuideWorkflowLauncher } from './CanvasGuideWorkflowLauncher';
import { GUIDE_WORKFLOW_LAUNCHER_COPY as COPY } from './guideWorkflowLauncherCopy';

afterEach(cleanup);

describe('CanvasGuideWorkflowLauncher refusal note', () => {
  it('says why Guides cannot open in one short line, and takes the line away when focus leaves', () => {
    render(<TooltipProvider><CanvasGuideWorkflowLauncher hasDocument editIsActive={() => true} /></TooltipProvider>);
    const launch = screen.getByRole('button', { name: COPY.launch });

    fireEvent.click(launch);

    // The note sits inside the one-row view bar: a sentence that wraps there widens the bar and moves it off centre.
    expect(COPY.unavailable.length).toBeLessThanOrEqual(32);
    expect(screen.getByRole('status').textContent).toBe(COPY.unavailable);

    fireEvent.blur(launch);

    expect(screen.queryByRole('status')).toBeNull();
  });
});
