// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ActiveLayerOpacityCandidateSession, ParameterCandidateApplyResult } from '@/automationRuntime/parameterCandidateCoordinator';
import type { ProposalStrengthVariantEntryV1 } from '@/automationRuntime/proposalPreviewCoordinator';

import { AgentCandidateContactSheet, AgentProposalVariantContactSheet } from './AgentCandidateContactSheet';

function session(overrides: Partial<ActiveLayerOpacityCandidateSession> = {}): ActiveLayerOpacityCandidateSession {
  const applySelected = vi.fn(async (index: number) => index === 1
    ? { code: 'applied' as const, opacity: 0.6, revisionAfter: 5 }
    : { code: 'selection-stale' as const });
  return {
    advisoryRanking: [1, 0],
    contactSheet: {
      kind: 'parameter-candidate-contact-sheet',
      operation: 'active-layer-opacity',
      parameter: 'opacity',
      previews: [
        { byteLength: 1, digest: 'one', height: 10, index: 0, mimeType: 'image/png', value: 0.4, width: 10 },
        { byteLength: 1, digest: 'two', height: 10, index: 1, mimeType: 'image/png', value: 0.6, width: 10 },
      ],
      totalByteLength: 2,
      version: 1,
    },
    previews: [
      { bytes: new Uint8Array([1]), mimeType: 'image/png' },
      { bytes: new Uint8Array([2]), mimeType: 'image/png' },
    ],
    targetLayerId: 'layer-1',
    applySelected,
    discard: vi.fn(),
    ...overrides,
  };
}

afterEach(cleanup);

describe('AgentCandidateContactSheet', () => {
  it('renders keyboard-selectable local candidates, keeps advice visibly non-authoritative, and applies only after a selection', async () => {
    const createObjectUrl = vi.fn(() => 'blob:preview');
    const revokeObjectUrl = vi.fn();
    Object.assign(URL, { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });
    const candidateSession = session();
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet session={candidateSession} />);

    expect((screen.getByRole('button', { name: 'Apply Selected' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/advisory only/i)).not.toBeNull();
    await user.click(screen.getByRole('radio', { name: /60% opacity/i }));
    await user.click(screen.getByRole('button', { name: 'Apply Selected' }));

    expect(candidateSession.applySelected).toHaveBeenCalledWith(1);
    expect(screen.getByRole('status').textContent).toMatch(/Applied 60% opacity/i);
    cleanup();
    expect(candidateSession.discard).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrl).toHaveBeenCalledTimes(2);
  });

  it('does not claim a mutation when applying a stale candidate fails', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:preview', revokeObjectURL: () => undefined });
    const candidateSession = session({ advisoryRanking: null, applySelected: async () => ({ code: 'selection-stale' }) });
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet session={candidateSession} />);
    await user.click(screen.getByRole('radio', { name: /40% opacity/i }));
    await user.click(screen.getByRole('button', { name: 'Apply Selected' }));
    expect(screen.getByRole('status').textContent).toMatch(/document changed/i);
  });

  it('offers an explicit discard path for a stale session', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:preview', revokeObjectURL: () => undefined });
    const onDiscard = vi.fn();
    let settle: ((result: ParameterCandidateApplyResult) => void) | null = null;
    const applySelected = vi.fn(() => new Promise<ParameterCandidateApplyResult>((resolve) => {
      settle = resolve;
    }));
    const candidateSession = session({ applySelected });
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet onDiscard={onDiscard} session={candidateSession} />);
    const selected = screen.getByRole('radio', { name: /40% opacity/i }) as HTMLInputElement;
    const alternate = screen.getByRole('radio', { name: /60% opacity/i }) as HTMLInputElement;
    await user.click(selected);
    await user.click(screen.getByRole('button', { name: 'Apply Selected' }));
    expect(selected.disabled).toBe(true);
    expect(alternate.disabled).toBe(true);
    await user.click(alternate);
    expect(selected.checked).toBe(true);
    expect(alternate.checked).toBe(false);
    expect(applySelected).toHaveBeenCalledOnce();
    expect(applySelected).toHaveBeenCalledWith(0);
    settle!({ code: 'document-changed' });
    await screen.findByRole('status');
    expect(selected.disabled).toBe(false);
    expect(alternate.disabled).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Discard Candidate Sheet' }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it('always exposes a non-mutating discard action before any candidate is selected', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:preview', revokeObjectURL: () => undefined });
    const onDiscard = vi.fn();
    const candidateSession = session();
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet onDiscard={onDiscard} session={candidateSession} />);
    const discard = screen.getByRole('button', { name: 'Discard Candidate Sheet' });
    expect((discard as HTMLButtonElement).disabled).toBe(false);
    await user.click(discard);
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(candidateSession.applySelected).not.toHaveBeenCalled();
  });
});

function variantEntry(scalePercent: 50 | 100 | 150, opacityBps: number): ProposalStrengthVariantEntryV1 {
  const proposal = Object.freeze({ layer: 'layer-1', opacityBps });
  return Object.freeze({
    scalePercent,
    family: 'set-layer-properties' as const,
    fingerprint: `fingerprint-${scalePercent}`,
    exactValues: Object.freeze([
      Object.freeze({
        parameter: 'opacityBps',
        label: 'Opacity',
        value: opacityBps / 100,
        suffix: '%',
      }),
    ]),
    proposal,
    request: Object.freeze({
      family: 'set-layer-properties' as const,
      layerBinding: Object.freeze({ documentId: 'doc-1', revision: 4, handle: 'layer-1' }),
      proposal,
    }),
    committed: false as const,
    preview: Object.freeze({
      bytes: new Uint8Array([scalePercent]),
      byteLength: 1,
      height: 10,
      mimeType: 'image/png' as const,
      width: 10,
    }),
    sourceRevision: 4,
  });
}

describe('AgentProposalVariantContactSheet', () => {
  it('opens on Proposed, shows one exact hero preview, and hands back only the chosen concrete option', async () => {
    const variants = [variantEntry(50, 8_000), variantEntry(100, 6_000), variantEntry(150, 4_000)];
    const onSelectVariant = vi.fn();
    const user = userEvent.setup();
    render(<AgentProposalVariantContactSheet onSelectVariant={onSelectVariant} variants={variants} />);

    const proposed = screen.getByRole('radio', {
      name: 'Proposed, Opacity 60%',
    }) as HTMLInputElement;
    expect(proposed.checked).toBe(true);
    expect(screen.getByText(/approval stays separate/i)).not.toBeNull();
    // Only the selected option becomes a hero image; the three-up image wall
    // is gone and bounded bytes still render as a local data URL.
    expect(screen.getAllByRole('img')).toHaveLength(1);
    const preview = screen.getByRole('img', {
      name: 'Uncommitted local preview: Proposed, Opacity 60%',
    }) as HTMLImageElement;
    expect(preview.src.startsWith('data:image/png;base64,')).toBe(true);

    await user.click(screen.getByRole('radio', { name: 'Subtle, Opacity 80%' }));
    await user.click(
      screen.getByRole('button', { name: 'Use Subtle · Opacity 80%' }),
    );

    // Choosing yields the exact concrete variant object; nothing is applied.
    // The host stages the swap and announces it, so this sheet stays silent.
    expect(onSelectVariant).toHaveBeenCalledTimes(1);
    expect(onSelectVariant).toHaveBeenCalledWith(variants[0]);
  });

  it('renders plan-aware exact-value copy and offers an always-enabled return path', async () => {
    const onDiscard = vi.fn();
    const onSelectVariant = vi.fn();
    const user = userEvent.setup();
    render(<AgentProposalVariantContactSheet onDiscard={onDiscard} onSelectVariant={onSelectVariant} planRelation="matched" target={'Active layer “Portrait”'} variants={[variantEntry(100, 6_000), variantEntry(150, 4_000)]} />);

    expect(screen.getByText('Active layer “Portrait”')).not.toBeNull();
    expect(screen.getByText('This keeps the reviewed plan unchanged.')).not.toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Strong, Opacity 40%' }));
    expect(screen.getByText(/reviewed plan will end/i)).not.toBeNull();
    expect(
      screen.getByRole('region', { name: 'Selected option exact values' })
        .textContent,
    ).toMatch(/Opacity40%/);
    const discard = screen.getByRole('button', { name: 'Back to Proposal' }) as HTMLButtonElement;
    expect(discard.disabled).toBe(false);
    await user.click(discard);
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onSelectVariant).not.toHaveBeenCalled();
  });

  it('keeps departed-plan copy truthful across repeated comparisons', () => {
    render(
      <AgentProposalVariantContactSheet
        onSelectVariant={() => undefined}
        planRelation="departed"
        variants={[variantEntry(100, 6_000), variantEntry(150, 4_000)]}
      />,
    );

    expect(
      screen.getByText(
        'These values are outside the reviewed plan. Any approval ends that plan and uses ordinary one-at-a-time limits.',
      ),
    ).not.toBeNull();
    expect(
      screen.queryByText('This keeps the reviewed plan unchanged.'),
    ).toBeNull();
  });

  it('binds and moves initial focus to the Proposed radio instead of an unnamed wrapper', () => {
    const initialOptionRef = vi.fn();
    render(
      <AgentProposalVariantContactSheet
        initialOptionRef={initialOptionRef}
        onSelectVariant={() => undefined}
        variants={[variantEntry(50, 8_000), variantEntry(100, 6_000)]}
      />,
    );
    const proposed = screen.getByRole('radio', {
      name: 'Proposed, Opacity 60%',
    });
    expect(initialOptionRef).toHaveBeenCalledWith(proposed);
    expect(document.activeElement).toBe(proposed);
  });

  it('lets Escape dismiss from the autofocused Proposed radio', () => {
    const onDiscard = vi.fn();
    render(
      <AgentProposalVariantContactSheet
        onDiscard={onDiscard}
        onSelectVariant={() => undefined}
        variants={[variantEntry(50, 8_000), variantEntry(100, 6_000)]}
      />,
    );
    const proposed = screen.getByRole('radio', {
      name: 'Proposed, Opacity 60%',
    });

    fireEvent.keyDown(proposed, { key: 'Escape' });

    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it('uses native radio arrow keys to move the selected hero option', async () => {
    render(
      <AgentProposalVariantContactSheet
        onSelectVariant={() => undefined}
        variants={[
          variantEntry(50, 8_000),
          variantEntry(100, 6_000),
          variantEntry(150, 4_000),
        ]}
      />,
    );
    const proposed = screen.getByRole('radio', {
      name: 'Proposed, Opacity 60%',
    });
    proposed.focus();
    fireEvent.keyDown(proposed, { key: 'ArrowRight' });

    expect(
      (screen.getByRole('radio', {
        name: 'Strong, Opacity 40%',
      }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      screen.getByRole('img', {
        name: 'Uncommitted local preview: Strong, Opacity 40%',
      }),
    ).not.toBeNull();
  });
});

describe('contact sheet grids are container-driven', () => {
  // Both sheets are mounted inside the resizable Agent Run column (380–640px),
  // where the `sm:` viewport breakpoint is always true — the old
  // `sm:grid-cols-2 lg:grid-cols-3` meant a fixed two-up even at the column's
  // 380px minimum (~166px per thumbnail). The columns must come from the
  // sheet's own container width (`.cq-grid-thumbs` + `.cq-inline`,
  // src/index.css; breakpoints pinned in containerQueryLayout.test.ts).
  it("drives the opacity candidate rail from the sheet's own width", () => {
    Object.assign(URL, { createObjectURL: () => 'blob:preview', revokeObjectURL: () => undefined });
    render(<AgentCandidateContactSheet session={session()} />);
    const rail = screen.getByRole('radiogroup', { name: 'Opacity candidates' });
    expect(rail.className.split(' ')).toContain('cq-grid-thumbs');
    expect(rail.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols/);
    expect(
      (rail.closest('section') as HTMLElement).className.split(' '),
    ).toContain('cq-inline');
  });

  it("drives the compact option rail from the sheet's own width", () => {
    render(
      <AgentProposalVariantContactSheet
        onSelectVariant={() => undefined}
        variants={[variantEntry(100, 6_000)]}
      />,
    );
    const rail = screen.getByRole('group', { name: 'Edit options' }).querySelector(
      '.cq-grid-options',
    ) as HTMLElement;
    expect(rail.className.split(' ')).toContain('cq-grid-options');
    expect(rail.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols/);
    expect(
      (rail.closest('section') as HTMLElement).className.split(' '),
    ).toContain('cq-inline');
  });
});
