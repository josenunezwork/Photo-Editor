// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { AgentShiftSnapshotV1 } from '@/lib/automation/project/jobs/shiftWindow';

import { AgentShiftPanel } from './AgentShiftPanel';

afterEach(cleanup);

const openShift: AgentShiftSnapshotV1 = {
  id: 1,
  state: 'open',
  reason: null,
  openedAt: 1_000,
  endsAt: 8_000,
  maxItems: 10,
  maxConsecutiveFailures: 3,
  completed: 4,
  parked: 2,
  failed: 1,
  consecutiveFailures: 0,
};

function productionSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return productionSources(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
  });
}

describe('AgentShiftPanel', () => {
  it('renders nothing until a caller explicitly supplies a shift snapshot', () => {
    const { container } = render(<AgentShiftPanel />);
    expect(container.innerHTML).toBe('');
  });

  it('leads with the tab-open and sleeping-device limitation', () => {
    render(<AgentShiftPanel snapshot={openShift} />);
    expect(screen.getByText(/This tab must stay open\./).textContent).toBe(
      'This tab must stay open. GIMPshop Web runs the queue in this browser tab — it cannot run with the tab closed, and a sleeping device pauses the shift.',
    );
  });

  it('contains no unobserved cost or allowance language', () => {
    const { container } = render(<AgentShiftPanel snapshot={openShift} />);
    expect(container.textContent).not.toMatch(/token|price|quota|usd|\$|cost/i);
  });

  it('shows counts and phrases a scheduled start as a floor', () => {
    render(<AgentShiftPanel nextNotBeforeAt={7_000} snapshot={openShift} />);
    expect(screen.getByText('4 / 10')).not.toBeNull();
    expect(screen.getByText(/Next scheduled job starts no earlier than/)).not.toBeNull();
    expect(screen.queryByText(/starts at/i)).toBeNull();
  });

  it('ends only through the explicit operator action supplied by its caller', () => {
    const onEndShift = vi.fn();
    render(<AgentShiftPanel onEndShift={onEndShift} snapshot={openShift} />);
    fireEvent.click(screen.getByRole('button', { name: 'End Shift' }));
    expect(onEndShift).toHaveBeenCalledOnce();
  });
});

describe('AX20 interactive-authority import fence', () => {
  it('keeps every AX20 production surface outside interactive Agent Run authority', () => {
    const root = process.cwd();
    const agentShiftDirectory = join(root, 'src/ui/automation/agentShift');
    const productionFiles = [
      join(root, 'src/lib/automation/project/jobs/shiftWindow.ts'),
      join(root, 'src/automationRuntime/AutomationJobCoordinatorProvider.tsx'),
      join(root, 'src/ui/automation/jobs/AutomationJobsDialog.tsx'),
      ...productionSources(agentShiftDirectory),
    ];
    const forbidden = [
      'agentBrowserProviderConsent',
      'AgentRunWorkspace',
      ...[
        'workspace',
        'ghost',
        'hooks',
        'plan',
        'proposal',
        'provider',
        'repair',
        'reviewed',
        'run',
      ].map((directory) => `agentRun/${directory}/`),
    ];
    const violations = productionFiles.flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return forbidden
        .filter((specifier) => source.includes(specifier))
        .map((specifier) => `${file.slice(root.length + 1)}: ${specifier}`);
    });

    expect(
      violations,
      `Forbidden interactive authority import:\n${violations.join('\n')}`,
    ).toEqual([]);
  });
});
