// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  AGENT_CAPABILITY_CATALOG_SUMMARY_V1,
  AGENT_CAPABILITY_CATALOG_V1,
  searchAgentCapabilitiesV1,
} from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { AGENT_CAPABILITY_STARTERS_V1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import { TooltipProvider } from '@/ui/primitives';

import {
  AgentCapabilityBrowserContents,
  AgentCapabilityBrowser,
  agentCapabilityExample,
  agentCapabilityExampleGoal,
  agentCapabilityPresentation,
  agentCapabilityPolicyBadgeV1,
  agentCapabilityStarterUnavailableReason,
  agentCapabilityUnavailableReason,
  selectAgentCapabilityExampleV1,
} from './AgentCapabilityBrowser';

describe('AgentCapabilityBrowser', () => {
  it('makes the catalog searchable with public capability wording', () => {
    expect(
      searchAgentCapabilitiesV1({ query: 'blur' }).map((item) => item.id),
    ).toContain('non-destructive-effects');
    expect(
      searchAgentCapabilitiesV1({ query: 'not-a-capability' }),
    ).toHaveLength(0);
  });

  it('derives the visible breadth summary from the frozen catalog', () => {
    expect(AGENT_CAPABILITY_CATALOG_SUMMARY_V1).toEqual({
      total: 24,
      agentRun: 14,
      reviewedLocal: 7,
      manualOnly: 3,
      intentCount: 8,
    });
    expect(Object.isFrozen(AGENT_CAPABILITY_CATALOG_SUMMARY_V1)).toBe(true);
    expect(AGENT_CAPABILITY_CATALOG_V1.find(item => item.id === 'text-content-update')).toMatchObject({
      intent: 'text', availability: 'agent-run', authority: 'agent-with-review',
    });
  });

  it('renders availability and authority as separate labels without implying provider control', () => {
    const callable = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'non-destructive-effects',
    )!;
    const checked = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'raster-layer-flip',
    )!;
    const reviewed = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'paint-and-fill',
    )!;
    const exportCapability = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'reviewed-bounded-export',
    )!;
    const mask = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'masks-and-merge',
    )!;
    const manual = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'open-save',
    )!;
    expect(agentCapabilityPresentation(callable)).toMatchObject({
      availabilityBadge: 'Ready in Agent Run',
      authorityBadge: 'One Edit + Review',
    });
    expect(agentCapabilityPresentation(checked)).toMatchObject({
      availabilityBadge: 'Ready in Agent Run',
      authorityBadge: 'Checked Locally',
    });
    expect(agentCapabilityPresentation(reviewed)).toMatchObject({
      availabilityBadge: 'Local Review Required',
      authorityBadge: 'Human Target + Review',
    });
    expect(agentCapabilityPresentation(exportCapability)).toMatchObject({
      availabilityBadge: 'Local Review Required',
      authorityBadge: 'Human Gesture Required',
    });
    expect(agentCapabilityPresentation(mask)).toMatchObject({
      availabilityBadge: 'Manual Only',
      authorityBadge: 'Human Target + Review',
    });
    expect(agentCapabilityPresentation(manual)).toMatchObject({
      availabilityBadge: 'Manual Only',
      authorityBadge: 'Human Gesture Required',
    });
  });

  it('distinguishes a policy block from a class no Agent Run tool can propose', () => {
    const proposable = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'non-destructive-effects',
    )!;
    const notProposable = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'paint-and-fill',
    )!;

    expect(agentCapabilityPolicyBadgeV1(proposable, 'block')).toMatchObject({
      label: 'Blocked by Your Policy',
    });
    expect(agentCapabilityPolicyBadgeV1(notProposable, 'block')).toEqual({
      className: 'border-border bg-input text-secondary',
      description:
        'This capability is not available to agents. Changing your policy will not enable it.',
      label: 'Not Available to Agents',
    });

    render(
      createElement(AgentCapabilityBrowserContents, {
        initialView: 'capabilities',
        onQueryChange: () => undefined,
        policyStates: { 'paint-and-fill': 'block' },
        query: 'paint',
      }),
    );
    const card = document.querySelector(
      '[data-agent-capability="paint-and-fill"]',
    ) as HTMLElement;
    expect(within(card).getByText('Not Available to Agents')).toBeTruthy();
    expect(
      within(card).getByText(
        'This capability is not available to agents. Changing your policy will not enable it.',
      ),
    ).toBeTruthy();
    cleanup();
  });

  it('explains unavailable Agent Run capabilities from the current editor context', () => {
    const effect = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'non-destructive-effects',
    )!;
    const canvasSize = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'canvas-size',
    )!;
    const text = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'text-creation',
    )!;
    const photo = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'photo-actions',
    )!;
    const flip = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'raster-layer-flip',
    )!;
    expect(
      agentCapabilityUnavailableReason(effect, { hasDocument: false }),
    ).toBe('Open or create a document before using this Agent Run capability.');
    expect(
      agentCapabilityUnavailableReason(effect, {
        hasDocument: true,
        hasEditableLayer: false,
      }),
    ).toBe('Select a compatible editable layer before using this capability.');
    expect(
      agentCapabilityUnavailableReason(effect, {
        hasDocument: true,
        hasEditableLayer: true,
      }),
    ).toBeNull();
    expect(
      agentCapabilityUnavailableReason(canvasSize, {
        hasDocument: true,
        hasEditableLayer: false,
      }),
    ).toBeNull();
    expect(
      agentCapabilityUnavailableReason(text, {
        hasDocument: true,
        hasTextCreationAnchor: true,
      }),
    ).toBeNull(); // unlocked raster
    for (const context of [
      { hasDocument: true, hasTextCreationAnchor: false }, // locked raster
      { hasDocument: true, hasTextCreationAnchor: false }, // text layer
      { hasDocument: true, hasTextCreationAnchor: false }, // group layer
      { hasDocument: false }, // no document
    ]) {
      expect(agentCapabilityUnavailableReason(text, context)).toBe(
        context.hasDocument === false
          ? 'Open or create a document before using this Agent Run capability.'
          : 'Select an unlocked raster layer before adding text.',
      );
    }
    expect(
      agentCapabilityUnavailableReason(photo, {
        hasDocument: true,
        hasSingleRasterWholeImage: false,
      }),
    ).toBe(
      'Use a document with one active unlocked raster layer before applying a whole-image photo action.',
    );
    expect(
      agentCapabilityUnavailableReason(flip, {
        hasDocument: true,
        hasEditableRasterLayer: true,
        hasActiveSelection: true,
      }),
    ).toBe('Clear the active selection before flipping a whole raster layer.');
    expect(
      agentCapabilityUnavailableReason(flip, {
        hasDocument: true,
        hasEditableRasterLayer: true,
        hasActiveSelection: false,
        canCaptureExactRasterSnapshots: false,
      }),
    ).toBe(
      'Wait for the current Canvas renderer to support exact raster snapshots before flipping this layer.',
    );
    expect(
      agentCapabilityUnavailableReason(effect, {
        hasDocument: true,
        hasEditableLayer: true,
        isAgentRunReady: false,
      }),
    ).toBe(
      'Agent Run needs its local connection before it can run this capability. You can still use the example to draft the goal.',
    );
    expect(
      agentCapabilityUnavailableReason(effect, {
        hasDocument: true,
        hasEditableLayer: true,
        canDraftGoal: false,
      }),
    ).toBe('Finish or stop the current run before drafting a different goal.');
  });

  it('uses capability-specific examples that satisfy bounded policy wording', () => {
    const byId = (id: string) =>
      AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === id)!;
    expect(agentCapabilityExample(byId('non-destructive-effects'))).toBe(
      '“Add a Brightness-Contrast effect to the active layer with brightness 0.08 and contrast 0.12.”',
    );
    expect(agentCapabilityExample(byId('portable-looks'))).toBe(
      '“Apply the Vivid look to the active layer.”',
    );
    expect(agentCapabilityExample(byId('photo-actions'))).toBe(
      '“Denoise the whole image.”',
    );
    expect(agentCapabilityExample(byId('layer-stack'))).toBe(
      '“Rename the active layer to “Hero”.”',
    );
    expect(agentCapabilityExample(byId('canvas-size'))).toBe(
      '“Resize the canvas to 1600 × 900 pixels with a center anchor.”',
    );
    expect(agentCapabilityExample(byId('text-creation'))).toBe(
      '“Add a text layer “Fresh” in white at font size 48.”',
    );
    expect(agentCapabilityExampleGoal(byId('text-creation'))).toBe(
      'Add a text layer “Fresh” in white at font size 48.',
    );
    expect(agentCapabilityExample(byId('open-save'))).toBe(
      '“Choose Open or Save, then use the browser picker yourself.”',
    );
  });

  it('turns a ready example into a composer-only selection with no authority', () => {
    const text = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'text-creation',
    )!;
    const local = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'paint-and-fill',
    )!;
    expect(selectAgentCapabilityExampleV1(text)).toEqual({
      capabilityId: 'text-creation',
      composerDraft: 'Add a text layer “Fresh” in white at font size 48.',
      authorityGranted: false,
      executionRequested: false,
    });
    expect(selectAgentCapabilityExampleV1(local)).toBeNull();
  });

  it('keeps only editor-state preflight reasons live; typed handoffs collect their human input after opening', () => {
    const region = {
      id: 'blur-approved-background',
      group: 'needs-your-input',
      title: 'Blur',
      description: '',
      authorityDisclosure: '',
      requiredContext: ['open-document', 'human-mask'],
      route: 'local-region-review',
      keywords: [],
    } as const;
    expect(
      agentCapabilityStarterUnavailableReason(region, { hasDocument: false }),
    ).toBe('Open or create a document before using this capability.');
    expect(
      agentCapabilityStarterUnavailableReason(region, { hasDocument: true }),
    ).toBeNull();
    expect(
      agentCapabilityStarterUnavailableReason(region, {
        hasDocument: true,
        canDraftGoal: false,
      }),
    ).toBe('Finish or stop the current run before drafting a different goal.');
    const goalStarter = {
      ...region,
      group: 'available-now',
      goal: 'Draft a goal.',
    } as const;
    expect(
      agentCapabilityStarterUnavailableReason(goalStarter, {
        hasDocument: true,
        canDraftGoal: false,
      }),
    ).toBe('Finish or stop the current run before drafting a different goal.');
    const opacity = AGENT_CAPABILITY_STARTERS_V1.find(
      (item) => item.id === 'compare-active-layer-opacity',
    )!;
    expect(
      agentCapabilityStarterUnavailableReason(opacity, {
        hasDocument: true,
        hasEditableLayer: false,
      }),
    ).toBe('Select a compatible editable layer before using this capability.');
    expect(
      agentCapabilityStarterUnavailableReason(opacity, {
        hasDocument: true,
        hasEditableLayer: true,
        isAgentRunReady: false,
      }),
    ).toBeNull();
  });

  it('emits a bounded starter selection without running a capability', async () => {
    const onSelection = vi.fn();
    const user = userEvent.setup();
    render(
      createElement(AgentCapabilityBrowserContents, {
        context: { hasDocument: true, isAgentRunReady: true },
        onQueryChange: () => undefined,
        onSelection,
        query: 'tone',
      }),
    );
    const card = screen.getByTestId(
      'agent-capability-starter-improve-tone-and-color',
    );
    const starter = AGENT_CAPABILITY_STARTERS_V1.find(
      (item) => item.id === 'improve-tone-and-color',
    )!;
    await user.click(
      within(card).getByRole('button', {
        name: `Use This Capability ${starter.title}`,
      }),
    );
    expect(onSelection).toHaveBeenCalledWith({
      starterId: 'improve-tone-and-color',
      composerDraft:
        'Improve tone and color while keeping the edit non-destructive.',
      authorityGranted: false,
      executionRequested: false,
    });
    cleanup();
  });

  it('keeps inert examples usable offline but blocks replacing a live run goal', async () => {
    const onSelection = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      createElement(AgentCapabilityBrowserContents, {
        context: {
          hasDocument: true,
          hasTextCreationAnchor: false,
          isAgentRunReady: false,
        },
        initialView: 'capabilities',
        onQueryChange: () => undefined,
        onSelection,
        query: 'text creation',
      }),
    );
    const unavailableCard = document.querySelector(
      '[data-agent-capability="text-creation"]',
    ) as HTMLElement;
    expect(
      within(unavailableCard).getByText('Run Needs Connection'),
    ).toBeTruthy();
    expect(
      within(unavailableCard).getByText(
        'Agent Run needs its local connection before it can run this capability. You can still use the example to draft the goal.',
      ),
    ).toBeTruthy();
    const capability = AGENT_CAPABILITY_CATALOG_V1.find(
      (item) => item.id === 'text-creation',
    )!;
    const exampleName = `Use Example ${capability.title}`;
    const useExample = within(unavailableCard).getByRole('button', {
      name: exampleName,
    }) as HTMLButtonElement;
    expect(useExample.disabled).toBe(false);
    await user.click(useExample);
    expect(onSelection).toHaveBeenLastCalledWith({
      capabilityId: 'text-creation',
      composerDraft: 'Add a text layer “Fresh” in white at font size 48.',
      authorityGranted: false,
      executionRequested: false,
    });

    rerender(
      createElement(AgentCapabilityBrowserContents, {
        context: {
          hasDocument: true,
          hasTextCreationAnchor: true,
          isAgentRunReady: true,
          canDraftGoal: false,
        },
        initialView: 'capabilities',
        onQueryChange: () => undefined,
        onSelection,
        query: 'text creation',
      }),
    );
    const disabled = within(
      document.querySelector(
        '[data-agent-capability="text-creation"]',
      ) as HTMLElement,
    ).getByRole('button', { name: exampleName }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    cleanup();
  });

  it('opens target and export handoffs so they can collect their required human input', async () => {
    const onSelection = vi.fn();
    const user = userEvent.setup();
    render(
      createElement(AgentCapabilityBrowserContents, {
        context: { hasDocument: true },
        onQueryChange: () => undefined,
        onSelection,
        query: '',
      }),
    );
    for (const [id, route] of [
      ['blur-approved-background', 'local-region-review'],
      ['place-embedded-document-copy', 'cross-document-copy'],
      ['export-reviewed-run', 'output-export'],
    ] as const) {
      const card = screen.getByTestId(`agent-capability-starter-${id}`);
      const starter = AGENT_CAPABILITY_STARTERS_V1.find(
        (item) => item.id === id,
      )!;
      const button = within(card).getByRole('button', {
        name: `Open Local Handoff ${starter.title}`,
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      await user.click(button);
      expect(onSelection).toHaveBeenLastCalledWith(
        expect.objectContaining({
          starterId: id,
          route,
          authorityGranted: false,
          executionRequested: false,
        }),
      );
    }
    cleanup();
  });

  it('keeps durable Jobs discovery available without an open document', () => {
    render(
      createElement(AgentCapabilityBrowserContents, {
        context: { hasDocument: false },
        onQueryChange: () => undefined,
        onSelection: () => undefined,
        query: 'jobs',
      }),
    );
    const jobs = screen.getByTestId(
      'agent-capability-starter-review-agent-jobs',
    );
    const starter = AGENT_CAPABILITY_STARTERS_V1.find(
      (item) => item.id === 'review-agent-jobs',
    )!;
    expect(
      (
        within(jobs).getByRole('button', {
          name: `Open Local Handoff ${starter.title}`,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      within(jobs).queryByText(
        'Open or create a document before using this capability.',
      ),
    ).toBeNull();
    cleanup();
  });

  it('closes the browser after emitting an enabled starter selection so the parent can focus its handoff', async () => {
    const onOpenChange = vi.fn();
    const onSelection = vi.fn();
    const user = userEvent.setup();
    render(
      createElement(
        TooltipProvider,
        null,
        createElement(AgentCapabilityBrowser, {
          context: { hasDocument: true, isAgentRunReady: true },
          onOpenChange,
          onSelection,
          open: true,
        }),
      ),
    );
    await user.click(
      screen.getAllByRole('button', { name: /^Use This Capability /u })[0]!,
    );
    expect(onSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        authorityGranted: false,
        executionRequested: false,
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSelection.mock.invocationCallOrder[0]).toBeLessThan(
      onOpenChange.mock.invocationCallOrder[0]!,
    );
    cleanup();
  });

  it('renders an accessible dialog body with search, grouped cards, and examples', () => {
    const starters = renderToStaticMarkup(
      createElement(AgentCapabilityBrowserContents, {
        context: { hasDocument: false },
        onQueryChange: () => undefined,
        query: '',
      }),
    );
    expect(starters).toContain('Search guided starters');
    expect(starters).toContain('Start Here');
    expect(starters).toContain('Needs Your Input');
    expect(starters).toContain('Not Yet Automated');
    expect(starters).toContain('Use This Capability');
    expect(starters).toContain('10 shown');
    expect(starters).toContain('10 results shown.');
    expect(starters).toContain('24 capability families');
    expect(starters).toContain('14 ready in Agent Run');
    expect(starters).toContain('10 guided starters');
    expect(starters).not.toContain(
      'data-agent-capability="non-destructive-effects"',
    );

    const capabilities = renderToStaticMarkup(
      createElement(AgentCapabilityBrowserContents, {
        context: { hasDocument: false },
        initialAvailabilityFilter: 'all',
        initialView: 'capabilities',
        onQueryChange: () => undefined,
        query: '',
      }),
    );
    expect(capabilities).toContain('Search agent capabilities');
    expect(capabilities).toContain('Unavailable in This Context');
    expect(capabilities).toContain('Checked Locally');
    expect(capabilities).toContain('Human Target + Review');
    expect(capabilities).toContain('Human Gesture Required');
    expect(capabilities).toContain(
      'Open or create a document before using this Agent Run capability.',
    );
    expect(capabilities).toContain('Example:');
    expect(capabilities).toContain('24 shown');
    expect(capabilities).toContain('24 results shown.');
    expect(capabilities).not.toContain(
      'There is no separate proposal-approval screen.',
    );
    expect(capabilities.match(/aria-live=/g) ?? []).toHaveLength(1);
    expect(capabilities).not.toContain('role="status"');
    expect(capabilities).toContain(
      'aria-describedby="agent-capability-non-destructive-effects-description agent-capability-non-destructive-effects-unavailable"',
    );
  });

  it('announces starter-only searches accurately', () => {
    const html = renderToStaticMarkup(
      createElement(AgentCapabilityBrowserContents, {
        onQueryChange: () => undefined,
        query: 'jobs',
      }),
    );
    expect(html).toContain('1 shown');
    expect(html).toContain('1 result shown.');
  });

  it('keeps unsafe authority and raw operation identifiers out of the surface', () => {
    const html = renderToStaticMarkup(
      createElement(AgentCapabilityBrowserContents, {
        initialAvailabilityFilter: 'all',
        initialView: 'capabilities',
        onQueryChange: () => undefined,
        query: '',
      }),
    );
    const visibleText = html.replace(/<[^>]+>/g, ' ');
    expect(visibleText).not.toMatch(
      /layer-[0-9]|\bpath\b|\bcoordinates?\b|\bseed\b/i,
    );
    expect(html).not.toContain('gimpshop.manage_effect');
  });
});
