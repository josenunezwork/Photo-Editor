// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_LOCAL_REVIEW_BACKUP_CHECKING_COPY,
  AGENT_LOCAL_REVIEW_BACKUP_LOCAL_ONLY_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

import { LocalRegionReviewCaptureControls } from './AgentRunDecisionPresentation';

describe('LocalRegionReviewCaptureControls backup authority', () => {
  it('shows checking and blocks capture while joined backup authority is unknown', () => {
    render(<LocalRegionReviewCaptureControls
      busy={false}
      cloudBackupAuthority="unknown"
      onCaptureSelected={vi.fn()}
      onCreateAndCapture={vi.fn()}
      onProjectChange={vi.fn()}
      projects={[{ id: 'project-1', name: 'Project' }]}
      reason={AGENT_LOCAL_REVIEW_BACKUP_CHECKING_COPY}
      selectedProjectId="project-1"
    />);

    expect(screen.getAllByText(AGENT_LOCAL_REVIEW_BACKUP_CHECKING_COPY)).toHaveLength(2);
    expect(screen.queryByText(AGENT_LOCAL_REVIEW_BACKUP_LOCAL_ONLY_COPY)).toBeNull();
    expect((screen.getByRole('button', {
      name: 'Capture & Open Local Review',
    }) as HTMLButtonElement).disabled).toBe(true);
  });
});
