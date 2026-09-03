// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type AgentTrustPolicyChangeV1,
  type AgentTrustMilestoneEvidenceV1,
} from '@/lib/automation/agent/trust/agentTrustPolicy';
import { AGENT_CAPABILITY_CATALOG_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import { digestAgentProcedureReviewPlanV3 } from '@/lib/automation/procedure/agentProcedureExecutionContractV3';

import { AgentTrustDial } from './AgentTrustDial';
import {
  AGENT_TRUST_DIAL_ALLOWLIST_CLASS_COPY_V1,
  AGENT_TRUST_DIAL_DISCLOSED_OPERATION_CLASSES_V1,
  agentTrustDialAllowLabelV1,
  isAgentTrustDialDisclosedOperationClassV1,
} from './AgentTrustDial.copy';
import { AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY } from '@/ui/automation/agentRun/workspace/copy';

afterEach(cleanup);

function changeHandler() {
  return vi.fn<(change: AgentTrustPolicyChangeV1) => void>();
}

async function verifiedMilestoneEvidence(): Promise<AgentTrustMilestoneEvidenceV1> {
  const digest = (character: string) => character.repeat(64);
  const reviewPlan = {
    version: 'agent-procedure-review-plan-v3' as const,
    sourceDigest: digest('a'),
    executionDigest: digest('b'),
    bindingDigest: digest('c'),
    profileId: 'procedure-m' as const,
    reviewPolicy: 'human-approved-checked-local-milestones' as const,
    maxUncheckedMutations: 4,
    checkedLocalInvariantKinds: ['opacity'] as const,
    invariantKinds: ['revision-pair'] as const,
    milestones: [{ nodeId: 'tone', label: 'Review tone', maxUncheckedMutations: 4 }] as const,
    humanApproved: false as const,
  };
  return {
    audit: {
      sourceDigest: reviewPlan.sourceDigest,
      executionDigest: reviewPlan.executionDigest,
      worstCaseMutations: 4,
      worstCaseReviews: 2,
      reviewPolicy: 'human-approved-checked-local-milestones',
      execution: 'local-only',
      providerContacted: false,
      durability: 'in-tab-only',
    },
    reviewPlan: { ...reviewPlan, planDigest: await digestAgentProcedureReviewPlanV3(reviewPlan) },
  };
}

describe('AgentTrustDial', () => {
  it('defaults to keyboard-labelled Interactive S and honestly disables unavailable tiers', async () => {
    const user = userEvent.setup();
    render(<AgentTrustDial onTrustPolicyChange={changeHandler()} />);

    const everyChange = screen.getByRole('radio', { name: /Review Every Change/i }) as HTMLInputElement;
    const milestones = screen.getByRole('radio', { name: /Review At Milestones/i }) as HTMLInputElement;
    const destructiveOnly = screen.getByRole('radio', { name: /Review Destructive Only/i }) as HTMLInputElement;
    expect(everyChange.checked).toBe(true);
    expect(milestones.disabled).toBe(true);
    expect(destructiveOnly.disabled).toBe(true);
    await waitFor(() => expect(screen.getByText(/exact locally compiled Procedure M schedule/i)).toBeTruthy());
    expect(screen.getByText(/does not grant a destructive-only automation tier/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Set Up Procedure M…' })).toBeTruthy();
    expect(everyChange.getAttribute('aria-describedby')).toContain('every-detail');
    await user.tab();
    expect(document.activeElement).toBe(everyChange);
  });

  it('enables milestone review only after verified local Procedure M evidence', async () => {
    const onTrustPolicyChange = changeHandler();
    const user = userEvent.setup();
    render(<AgentTrustDial milestoneEvidence={await verifiedMilestoneEvidence()} onTrustPolicyChange={onTrustPolicyChange} />);

    const milestones = screen.getByRole('radio', { name: /Review At Milestones/i }) as HTMLInputElement;
    await waitFor(() => expect(milestones.disabled).toBe(false));
    await user.click(milestones);
    await waitFor(() => expect(milestones.checked).toBe(true));
    expect(onTrustPolicyChange).toHaveBeenCalledWith(expect.objectContaining({
      requested: 'review-at-milestones',
      availability: expect.objectContaining({ available: true }),
      authorityGranted: false,
    }));
  });

  it('notifies the host to invalidate review material before it presents a selected policy', async () => {
    const onTrustPolicyChange = changeHandler();
    const user = userEvent.setup();
    render(<AgentTrustDial onTrustPolicyChange={onTrustPolicyChange} />);

    await user.click(screen.getByRole('button', { name: 'Set Up Procedure M…' }));
    await waitFor(() => expect(onTrustPolicyChange).toHaveBeenCalledTimes(1));
    expect(onTrustPolicyChange).toHaveBeenCalledWith(expect.objectContaining({
      previous: 'review-every-change',
      requested: 'review-at-milestones',
      authorityGranted: false,
      invalidates: { preview: true, consent: true, unconsumedGrants: true },
    }));
    expect(screen.getAllByText(/Review at milestones needs an exact locally compiled Procedure M schedule/i)).toHaveLength(2);
  });

  it('routes an unavailable milestone request to Procedure setup and never creates authority', async () => {
    const onTrustPolicyChange = changeHandler();
    const onOpenProcedureSetup = vi.fn();
    const user = userEvent.setup();
    render(<AgentTrustDial onOpenProcedureSetup={onOpenProcedureSetup} onTrustPolicyChange={onTrustPolicyChange} />);

    await user.click(screen.getByRole('button', { name: 'Set Up Procedure M…' }));
    await waitFor(() => expect(onOpenProcedureSetup).toHaveBeenCalledTimes(1));
    expect(onTrustPolicyChange.mock.calls[0]?.[0].authorityGranted).toBe(false);
    expect((screen.getByRole('radio', { name: /Review Every Change/i }) as HTMLInputElement).checked).toBe(true);
  });

  it('freezes the dial while an execution lease is active', async () => {
    render(<AgentTrustDial hasActiveLease onTrustPolicyChange={changeHandler()} />);

    expect((screen.getByRole('radio', { name: /Review Every Change/i }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/active execution lease cannot be changed/i);
  });
});

describe('AgentTrustDial session operation allowlist', () => {
  const clock = { nowMs: () => 5_000 };

  function milestonesRadio(): HTMLInputElement {
    return screen.getByRole('radio', { name: /Review At Milestones/i }) as HTMLInputElement;
  }

  function everyChangeRadio(): HTMLInputElement {
    return screen.getByRole('radio', { name: /Review Every Change/i }) as HTMLInputElement;
  }

  async function grantNonDestructiveEffects(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /Allow Non-Destructive Effects until milestone review/i }));
    await user.click(screen.getByRole('button', { name: /Confirm allow Non-Destructive Effects/i }));
  }

  it('hides allowlist management without a document and run scope', () => {
    render(<AgentTrustDial onTrustPolicyChange={changeHandler()} />);

    expect(screen.getByText(/Session allowlist grants become available when a document and run are active/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Allow .* until milestone review/i })).toBeNull();
  });

  it('unlocks Review At Milestones only after a deliberate confirmed grant', async () => {
    const onTrustPolicyChange = changeHandler();
    const onAllowlistChange = vi.fn();
    const user = userEvent.setup();
    render(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        onAllowlistChange={onAllowlistChange}
        onTrustPolicyChange={onTrustPolicyChange}
        runId="run-1"
      />,
    );

    await waitFor(() => expect(milestonesRadio().disabled).toBe(true));
    expect(screen.getByText(/Does not cover pixel edits, selections, transforms/i)).toBeTruthy();
    expect(screen.getByText(/Does not cover creating, deleting, reordering/i)).toBeTruthy();

    // Arming the confirm step grants nothing by itself.
    await user.click(screen.getByRole('button', { name: /Allow Non-Destructive Effects until milestone review/i }));
    expect(milestonesRadio().disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Revoke Non-Destructive Effects grant/i })).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/Confirm Allow/));

    // The grant copy must disclose the one thing deferral actually changes about the verdict
    // badge: it stops being advisory. Under review-every-change it "never keeps or reverts an
    // edit by itself"; while review is deferred, a missed expectation is undone AUTOMATICALLY.
    // A person granting the deferral is entitled to that fact at the moment of granting — and
    // this sentence is precisely the kind a later copy-tightening pass would trim, so it is
    // pinned here rather than trusted to survive on merit.
    expect(
      screen.getByText(/While review is deferred, an edit that misses its stated expectation is undone automatically/i),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Confirm allow Non-Destructive Effects/i }));
    await waitFor(() => expect(milestonesRadio().disabled).toBe(false));
    expect(screen.getByRole('button', { name: /Revoke Non-Destructive Effects grant/i })).toBeTruthy();
    expect(screen.getAllByText(/Expires with this document and run, or after 30 minutes/i).length).toBeGreaterThan(0);

    await user.click(milestonesRadio());
    await waitFor(() => expect(milestonesRadio().checked).toBe(true));
    expect(onTrustPolicyChange).toHaveBeenCalledWith(expect.objectContaining({
      requested: 'review-at-milestones',
      availability: expect.objectContaining({
        available: true,
        policy: expect.objectContaining({ profileId: 'interactive-s', mode: 'review-at-milestones' }),
      }),
      authorityGranted: false,
    }));

    // Destructive-only stays honestly unavailable regardless of grants.
    expect((screen.getByRole('radio', { name: /Review Destructive Only/i }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/does not grant a destructive-only automation tier/i)).toBeTruthy();

    const lastState = onAllowlistChange.mock.lastCall?.[0];
    expect(lastState).toMatchObject({
      documentId: 'doc-1',
      runId: 'run-1',
      durability: 'in-memory-session-only',
      authorityGranted: false,
    });
    expect(lastState.grants).toHaveLength(1);
  });

  it('cancels the confirm step with Escape, grants nothing, and returns focus', async () => {
    const user = userEvent.setup();
    render(
      <AgentTrustDial clock={clock} documentId="doc-1" onTrustPolicyChange={changeHandler()} runId="run-1" />,
    );

    const grantButton = screen.getByRole('button', { name: /Allow Layer Properties until milestone review/i });
    await user.click(grantButton);
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/Confirm Allow/));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('button', { name: /Confirm allow Layer Properties/i })).toBeNull();
    expect(document.activeElement).toBe(grantButton);
    await waitFor(() => expect(milestonesRadio().disabled).toBe(true));
  });

  it('falls back to Review Every Change when the last grant is revoked', async () => {
    const onTrustPolicyChange = changeHandler();
    const user = userEvent.setup();
    render(
      <AgentTrustDial clock={clock} documentId="doc-1" onTrustPolicyChange={onTrustPolicyChange} runId="run-1" />,
    );

    await grantNonDestructiveEffects(user);
    await waitFor(() => expect(milestonesRadio().disabled).toBe(false));
    await user.click(milestonesRadio());
    await waitFor(() => expect(milestonesRadio().checked).toBe(true));
    onTrustPolicyChange.mockClear();

    await user.click(screen.getByRole('button', { name: /Revoke Non-Destructive Effects grant/i }));

    await waitFor(() => expect(everyChangeRadio().checked).toBe(true));
    await waitFor(() => expect(milestonesRadio().disabled).toBe(true));
    expect(onTrustPolicyChange).toHaveBeenCalledWith(expect.objectContaining({
      previous: 'review-at-milestones',
      requested: 'review-every-change',
      authorityGranted: false,
      invalidates: { preview: true, consent: true, unconsumedGrants: true },
    }));
    expect(screen.queryByRole('button', { name: /Revoke Non-Destructive Effects grant/i })).toBeNull();
  });

  it('revokes every grant at once with Revoke All Grants', async () => {
    const user = userEvent.setup();
    render(
      <AgentTrustDial clock={clock} documentId="doc-1" onTrustPolicyChange={changeHandler()} runId="run-1" />,
    );

    await grantNonDestructiveEffects(user);
    await user.click(screen.getByRole('button', { name: /Allow Layer Properties until milestone review/i }));
    await user.click(screen.getByRole('button', { name: /Confirm allow Layer Properties/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Revoke Layer Properties grant/i })).toBeTruthy());

    await user.click(screen.getByRole('button', { name: 'Revoke All Grants' }));

    expect(screen.queryByRole('button', { name: /Revoke .* grant/i })).toBeNull();
    await waitFor(() => expect(milestonesRadio().disabled).toBe(true));
    expect(screen.getByText(/Every session allowlist grant was revoked/i)).toBeTruthy();
  });

  it('expires every grant and falls back when the document switches', async () => {
    const onTrustPolicyChange = changeHandler();
    const user = userEvent.setup();
    const { rerender } = render(
      <AgentTrustDial clock={clock} documentId="doc-1" onTrustPolicyChange={onTrustPolicyChange} runId="run-1" />,
    );

    await grantNonDestructiveEffects(user);
    await waitFor(() => expect(milestonesRadio().disabled).toBe(false));
    await user.click(milestonesRadio());
    await waitFor(() => expect(milestonesRadio().checked).toBe(true));
    onTrustPolicyChange.mockClear();

    rerender(
      <AgentTrustDial clock={clock} documentId="doc-2" onTrustPolicyChange={onTrustPolicyChange} runId="run-1" />,
    );

    await waitFor(() => expect(everyChangeRadio().checked).toBe(true));
    await waitFor(() => expect(milestonesRadio().disabled).toBe(true));
    expect(screen.queryByRole('button', { name: /Revoke Non-Destructive Effects grant/i })).toBeNull();
    expect(onTrustPolicyChange).toHaveBeenCalledWith(expect.objectContaining({
      previous: 'review-at-milestones',
      requested: 'review-every-change',
      authorityGranted: false,
    }));
  });

  it('freezes allowlist management while an execution lease is active', () => {
    render(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        hasActiveLease
        onTrustPolicyChange={changeHandler()}
        runId="run-1"
      />,
    );

    const grantButton = screen.getByRole('button', { name: /Allow Non-Destructive Effects until milestone review/i }) as HTMLButtonElement;
    expect(grantButton.disabled).toBe(true);
  });

  it('discloses every ADR 0021 allowlistable class instead of silently omitting grants', () => {
    render(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        onTrustPolicyChange={changeHandler()}
        runId="run-1"
      />,
    );

    expect(
      [...AGENT_TRUST_DIAL_DISCLOSED_OPERATION_CLASSES_V1].sort(),
    ).toEqual([...AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1].sort());
    expect(
      screen.getAllByRole('button', {
        name: /until milestone review/i,
      }),
    ).toHaveLength(AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.length);
    for (const operationClass of AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1) {
      const capability = AGENT_CAPABILITY_CATALOG_V1.find(
        (candidate) => candidate.id === operationClass,
      );
      if (
        !capability ||
        !isAgentTrustDialDisclosedOperationClassV1(operationClass)
      ) {
        throw new Error(`missing trust-dial disclosure for ${operationClass}`);
      }
      const copy = AGENT_TRUST_DIAL_ALLOWLIST_CLASS_COPY_V1[operationClass];
      expect(copy.label).toBe(capability.title);
      const row = screen.getByText(copy.label).closest('li');
      if (!row) throw new Error(`missing trust-dial row for ${operationClass}`);
      expect(row.textContent).toContain(copy.covers);
      expect(row.textContent).toContain(copy.doesNotCover);
      expect(
        within(row).getByRole('button', {
          name: agentTrustDialAllowLabelV1(copy.label),
        }),
      ).toBeTruthy();
    }
  });

  it('refuses every grant gesture when the saved operation policy can override deferral', () => {
    const onAllowlistChange = vi.fn();
    render(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        onAllowlistChange={onAllowlistChange}
        onTrustPolicyChange={changeHandler()}
        operationPolicyGrantGuard={AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY}
        runId="run-1"
      />,
    );

    expect(
      screen.getByText(AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY),
    ).toBeTruthy();
    const grantButtons = screen.getAllByRole('button', {
      name: /Allow .* until milestone review/i,
    }) as HTMLButtonElement[];
    expect(grantButtons.length).toBeGreaterThan(0);
    expect(grantButtons.every((button) => button.disabled)).toBe(true);
    expect(onAllowlistChange.mock.lastCall?.[0].grants).toEqual([]);
  });

  it('cancels an armed grant before a newly tightened operation policy can be bypassed', async () => {
    const user = userEvent.setup();
    const onAllowlistChange = vi.fn();
    const { rerender } = render(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        onAllowlistChange={onAllowlistChange}
        onTrustPolicyChange={changeHandler()}
        runId="run-1"
      />,
    );
    await user.click(
      screen.getByRole('button', {
        name: /Allow Non-Destructive Effects until milestone review/i,
      }),
    );
    expect(
      screen.getByRole('button', {
        name: /Confirm allow Non-Destructive Effects/i,
      }),
    ).toBeTruthy();

    rerender(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        onAllowlistChange={onAllowlistChange}
        onTrustPolicyChange={changeHandler()}
        operationPolicyGrantGuard={AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY}
        runId="run-1"
      />,
    );

    await waitFor(() =>
      expect(
        screen.queryByRole('button', {
          name: /Confirm allow Non-Destructive Effects/i,
        }),
      ).toBeNull(),
    );
    expect(onAllowlistChange.mock.lastCall?.[0].grants).toEqual([]);
  });

  it('revokes a live grant when a newly tightened operation policy can override deferral', async () => {
    const user = userEvent.setup();
    const onAllowlistChange = vi.fn();
    const { rerender } = render(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        onAllowlistChange={onAllowlistChange}
        onTrustPolicyChange={changeHandler()}
        runId="run-1"
      />,
    );
    await grantNonDestructiveEffects(user);
    expect(onAllowlistChange.mock.lastCall?.[0].grants).toHaveLength(1);

    rerender(
      <AgentTrustDial
        clock={clock}
        documentId="doc-1"
        onAllowlistChange={onAllowlistChange}
        onTrustPolicyChange={changeHandler()}
        operationPolicyGrantGuard={AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY}
        runId="run-1"
      />,
    );

    await waitFor(() =>
      expect(onAllowlistChange.mock.lastCall?.[0].grants).toEqual([]),
    );
    expect(
      screen.queryByRole('button', {
        name: /Revoke Non-Destructive Effects grant/i,
      }),
    ).toBeNull();
  });
});
