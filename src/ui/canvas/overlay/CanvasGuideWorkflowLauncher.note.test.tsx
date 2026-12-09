// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { CanvasGuideWorkflowLauncher } from './CanvasGuideWorkflowLauncher';
import { GUIDE_WORKFLOW_LAUNCHER_COPY as COPY } from './guideWorkflowLauncherCopy';

afterEach(cleanup);

describe('canvas bottom row tooltips', () => {
  it('open below the row, so none covers Keep and Discard on the Ask draft bar above it', () => {
    for (const file of ['CanvasViewBar.tsx', 'CanvasGuideWorkflowLauncher.tsx']) {
      const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/overlay', file), 'utf8');
      expect(source, file).toContain('side="bottom"');
      expect(source, file).not.toContain('side="top"');
    }
  });
});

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
