import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import { countNoun } from '@/lib/shell/copyFormat';

import { CheckCircle2, CircleAlert, Hand, Sparkles } from 'lucide-react';

import {
  AGENT_CAPABILITY_CATALOG_SUMMARY_V1,
  searchAgentCapabilitiesV1,
  type AgentCapabilityAvailability,
  type AgentCapabilityItem,
  type AgentCapabilityIntent,
} from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import {
  AGENT_CAPABILITY_STARTERS_V1,
  searchAgentCapabilityStartersV1,
  selectAgentCapabilityStarterV1,
  type AgentCapabilityStarterGroupV1,
  type AgentCapabilityStarterSelectionV1,
  type AgentCapabilityStarterV1,
} from '@/lib/automation/agent/capability/agentCapabilityStarters';
import type { AgentOperationPolicyStateV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import { AGENT_TOOL_NAMES } from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_STEP_TOOL_CLASS_V1 } from '@/lib/automation/agent/capability/agentStepExplanation';
import { Dialog, SearchInput } from '@/ui/primitives';

export interface AgentCapabilityBrowserContext {
  /** Whether a document is available for an Agent Run. Omit while status is loading. */
  readonly hasDocument?: boolean;
  /** Whether the current layer supports a general observed-layer change. */
  readonly hasEditableLayer?: boolean;
  /** Whether the active layer is an unlocked raster suitable for raster-only actions. */
  readonly hasEditableRasterLayer?: boolean;
  /** Whether the active layer is the unlocked raster anchor required to add text. */
  readonly hasTextCreationAnchor?: boolean;
  /** Whether the document is the one-unlocked-raster topology required by whole-image actions. */
  readonly hasSingleRasterWholeImage?: boolean;
  /** Whether a document-wide selection is active. */
  readonly hasActiveSelection?: boolean;
  /** Whether the current Canvas renderer can make exact raster source and mask snapshots. */
  readonly canCaptureExactRasterSnapshots?: boolean;
  /** Whether the local Agent Run companion and canvas action boundary are ready. */
  readonly isAgentRunReady?: boolean;
  /** Whether discovery may replace the editable goal for the current run. */
  readonly canDraftGoal?: boolean;
}

export interface AgentCapabilityBrowserProps {
  readonly context?: AgentCapabilityBrowserContext;
  /**
   * ADR 0014 per-class review policy, already resolved by the host. Omitted
   * (or `allow`) renders no badge, because allow means no policy opinion.
   */
  readonly policyStates?: Readonly<Partial<Record<string, AgentOperationPolicyStateV1>>>;
  /** Receives a bounded draft or typed local handoff; it is never execution authority. */
  readonly onSelection: (selection: AgentCapabilityBrowserSelectionV1) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}

export interface AgentCapabilityExampleSelectionV1 {
  readonly capabilityId: string;
  readonly composerDraft: string;
  readonly authorityGranted: false;
  readonly executionRequested: false;
}

export type AgentCapabilityBrowserSelectionV1 =
  AgentCapabilityStarterSelectionV1 | AgentCapabilityExampleSelectionV1;

export type AgentCapabilityBrowserViewV1 = 'starters' | 'capabilities';
type CapabilityAvailabilityFilterV1 = AgentCapabilityAvailability | 'all';

const CAPABILITY_AVAILABILITY_FILTERS: readonly Readonly<{
  readonly id: CapabilityAvailabilityFilterV1;
  readonly label: string;
  readonly count: number;
}>[] = Object.freeze([
  {
    id: 'agent-run',
    label: 'Agent Run',
    count: AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun,
  },
  {
    id: 'reviewed-local',
    label: 'Local Review',
    count: AGENT_CAPABILITY_CATALOG_SUMMARY_V1.reviewedLocal,
  },
  {
    id: 'manual-only',
    label: 'Manual',
    count: AGENT_CAPABILITY_CATALOG_SUMMARY_V1.manualOnly,
  },
  {
    id: 'all',
    label: 'All',
    count: AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total,
  },
]);

const STARTER_GROUPS: readonly Readonly<{
  readonly id: AgentCapabilityStarterGroupV1;
  readonly title: string;
  readonly description: string;
}>[] = Object.freeze([
  {
    id: 'available-now',
    title: 'Start Here',
    description:
      'Draft a bounded goal or open a local comparison. Provider work still waits for connection, preview, and approval.',
  },
  {
    id: 'needs-your-input',
    title: 'Needs Your Input',
    description:
      'Opens a typed local handoff where you choose the target, settings, or review.',
  },
  {
    id: 'not-yet-automated',
    title: 'Not Yet Automated',
    description: 'Shows an intentional boundary, not a disabled promise.',
  },
]);

export function agentCapabilityStarterUnavailableReason(
  item: AgentCapabilityStarterV1,
  context: AgentCapabilityBrowserContext | undefined,
): string | null {
  if (
    item.requiredContext.includes('open-document') &&
    context?.hasDocument === false
  )
    return 'Open or create a document before using this capability.';
  if (
    context?.canDraftGoal === false &&
    (Boolean(item.goal) || (Boolean(item.route) && item.route !== 'jobs'))
  )
    return 'Finish or stop the current run before drafting a different goal.';
  if (
    item.requiredContext.includes('active-layer') &&
    context?.hasEditableLayer === false
  )
    return 'Select a compatible editable layer before using this capability.';
  // These are collected by the typed local handoff itself. They are not
  // preconditions for opening that handoff, and opening it grants nothing.
  return null;
}

interface CapabilityPresentation {
  readonly availabilityBadge:
    'Ready in Agent Run' | 'Local Review Required' | 'Manual Only';
  readonly availabilityClassName: string;
  readonly authorityBadge:
    | 'One Edit + Review'
    | 'Checked Locally'
    | 'Human Target + Review'
    | 'Human Gesture Required';
  readonly authorityClassName: string;
  readonly icon: typeof CheckCircle2;
}

export const INTENT_LABELS: Readonly<Record<AgentCapabilityIntent, string>> =
  Object.freeze({
    inspect: 'Inspect and Plan',
    adjust: 'Adjustments and Effects',
    layers: 'Layers and Styles',
    selection: 'Selections',
    transform: 'Transforms',
    text: 'Text',
    retouch: 'Retouching',
    'canvas-and-output': 'Canvas and Output',
  });

export const INTENT_ORDER: readonly AgentCapabilityIntent[] = Object.freeze([
  'inspect',
  'adjust',
  'layers',
  'selection',
  'transform',
  'text',
  'retouch',
  'canvas-and-output',
]);

export function agentCapabilityPresentation(
  item: AgentCapabilityItem,
): CapabilityPresentation {
  if (item.availability === 'agent-run') {
    return {
      availabilityBadge: 'Ready in Agent Run',
      // The badge wears the plain token: an opacity modifier on a bare
      // `var(--token)` colour emits no CSS (`check-ui-contract` rule 5).
      //
      // `text-accent-hover` is deliberate and is *not* the state-colour rule's
      // forbidden case: that rule bars `accent`/`danger` from label text
      // because they measure 4.09:1 and 4.00:1 on panel. `accent-hover` is a
      // separate, lighter token — 5.70:1 on `panel-raised`, over the 4.5:1
      // this 11px label needs. Do not "correct" it to `accent`.
      availabilityClassName:
        'border-accent-muted bg-panel-raised text-accent-hover',
      authorityBadge:
        item.authority === 'checked-local'
          ? 'Checked Locally'
          : 'One Edit + Review',
      authorityClassName:
        item.authority === 'checked-local'
          ? 'border-warn-border bg-warn-surface text-primary'
          : 'border-border bg-panel text-secondary',
      icon: CheckCircle2,
    };
  }
  if (item.availability === 'reviewed-local') {
    return {
      availabilityBadge: 'Local Review Required',
      availabilityClassName:
        'border-warn-border bg-warn-surface text-primary',
      authorityBadge:
        item.authority === 'human-gesture-required'
          ? 'Human Gesture Required'
          : 'Human Target + Review',
      authorityClassName: 'border-border bg-panel text-secondary',
      icon: Hand,
    };
  }
  return {
    availabilityBadge: 'Manual Only',
    availabilityClassName: 'border-border bg-input text-secondary',
    authorityBadge:
      item.authority === 'human-gesture-required'
        ? 'Human Gesture Required'
        : 'Human Target + Review',
    authorityClassName: 'border-border bg-panel text-secondary',
    icon: Hand,
  };
}

export function agentCapabilityUnavailableReason(
  item: AgentCapabilityItem,
  context: AgentCapabilityBrowserContext | undefined,
): string | null {
  if (context?.hasDocument === false && item.availability === 'agent-run') {
    return 'Open or create a document before using this Agent Run capability.';
  }
  if (item.availability !== 'agent-run') return null;
  if (context?.canDraftGoal === false) {
    return 'Finish or stop the current run before drafting a different goal.';
  }
  if (context?.isAgentRunReady === false) {
    return 'Agent Run needs its local connection before it can run this capability. You can still use the example to draft the goal.';
  }
  const requiresEditableLayer = new Set([
    'non-destructive-effects',
    'portable-looks',
    'layer-properties',
    'layer-stack',
    'layer-style-presets',
  ]);
  if (
    context?.hasEditableLayer === false &&
    requiresEditableLayer.has(item.id)
  ) {
    return 'Select a compatible editable layer before using this capability.';
  }
  if (context?.hasTextCreationAnchor === false && item.id === 'text-creation') {
    return 'Select an unlocked raster layer before adding text.';
  }
  if (
    context?.hasEditableRasterLayer === false &&
    item.id === 'layer-transform'
  ) {
    return 'Select a compatible editable raster layer before transforming it.';
  }
  if (
    item.id === 'photo-actions' &&
    context?.hasSingleRasterWholeImage === false
  ) {
    return 'Use a document with one active unlocked raster layer before applying a whole-image photo action.';
  }
  if (item.id === 'raster-layer-flip') {
    if (context?.hasEditableRasterLayer === false)
      return 'Select a compatible editable raster layer before flipping it.';
    if (context?.hasActiveSelection === true)
      return 'Clear the active selection before flipping a whole raster layer.';
    if (context?.canCaptureExactRasterSnapshots === false)
      return 'Wait for the current Canvas renderer to support exact raster snapshots before flipping this layer.';
  }
  return null;
}

/** Agent Run examples are bounded composer drafts. They are not previews or authority. */
export function agentCapabilityExampleGoal(item: AgentCapabilityItem): string {
  const examples: Readonly<Record<string, string>> = {
    'inspect-document':
      'Inspect the image, then suggest a reversible edit plan.',
    'non-destructive-effects':
      'Add a Brightness-Contrast effect to the active layer with brightness 0.08 and contrast 0.12.',
    'portable-looks': 'Apply the Vivid look to the active layer.',
    'photo-actions': 'Denoise the whole image.',
    'layer-properties': 'Set the active layer opacity to 80%.',
    'layer-stack': 'Rename the active layer to “Hero”.',
    'layer-style-presets':
      'Apply the Soft Shadow style preset to the active layer.',
    'selection-algebra': 'Invert the current selection.',
    'layer-transform': 'Center the active layer.',
    'raster-layer-flip': 'Flip the active raster layer horizontally.',
    'canvas-size':
      'Resize the canvas to 1600 × 900 pixels with a center anchor.',
    'text-creation': 'Add a text layer “Fresh” in white at font size 48.',
    'paint-and-fill':
      'Choose the area, then use the local brush or fill preview.',
    'healing-and-clone':
      'Choose the source and target areas, then review the local repair.',
    'liquify-and-content-aware':
      'Choose the subject or removal area, then review the local preview.',
    'palette-and-match-color':
      'Choose the source relationship, then review the local palette or match.',
    'crop-and-pixel-transform':
      'Choose the crop bounds, then review the exact local preview.',
    'masks-and-merge':
      'Use the Layers panel to add a mask or merge after reviewing the result.',
    'reviewed-bounded-export':
      'Choose the format, filename pattern, and exact export count in the local handoff.',
    'reviewed-cross-document-copy':
      'Choose a local source document, then review its embedded copy.',
    'open-save': 'Choose Open or Save, then use the browser picker yourself.',
  };
  return (
    examples[item.id] ??
    'Describe the bounded change you want, then review the local result.'
  );
}

/** A quoted display form of the composer draft. */
export function agentCapabilityExample(item: AgentCapabilityItem): string {
  return `“${agentCapabilityExampleGoal(item)}”`;
}

export function selectAgentCapabilityExampleV1(
  item: AgentCapabilityItem,
): AgentCapabilityExampleSelectionV1 | null {
  if (item.availability !== 'agent-run') return null;
  return Object.freeze({
    capabilityId: item.id,
    composerDraft: agentCapabilityExampleGoal(item),
    authorityGranted: false as const,
    executionRequested: false as const,
  });
}

function Badge({
  children,
  className,
}: {
  readonly children: string;
  readonly className: string;
}) {
  return (
    <span
      className={
        'inline-flex min-h-5 items-center rounded border px-2 text-[11px] font-medium leading-4 ' +
        className
      }
    >
      {children}
    </span>
  );
}

/**
 * ADR 0014 gallery label. `allow` (and an absent policy) deliberately renders
 * nothing: allow means *no policy opinion*, so a badge would overstate it.
 */
export function agentOperationPolicyBadgeV1(
  state: AgentOperationPolicyStateV1 | undefined,
): Readonly<{ label: string; className: string }> | null {
  if (state === 'block') {
    return Object.freeze({
      className: 'border-warn-border bg-warn-surface text-primary',
      label: 'Blocked by Your Policy',
    });
  }
  if (state === 'ask') {
    return Object.freeze({
      className: 'border-border bg-panel text-secondary',
      label: 'Always Ask',
    });
  }
  return null;
}

/**
 * A policy can tighten a class only when the Agent Run tool surface can
 * actually propose it. Keep the policy editor's generic badge unchanged, but
 * make the gallery honest when the catalog class has no backing tool.
 */
export function agentCapabilityPolicyBadgeV1(
  item: AgentCapabilityItem,
  state: AgentOperationPolicyStateV1 | undefined,
): Readonly<{ label: string; className: string; description?: string }> | null {
  const policyBadge = agentOperationPolicyBadgeV1(state);
  if (policyBadge === null || state !== 'block') return policyBadge;

  const isProposable = AGENT_TOOL_NAMES.some(
    (tool) => AGENT_STEP_TOOL_CLASS_V1[tool] === item.id,
  );
  if (isProposable) return policyBadge;

  return Object.freeze({
    className: 'border-border bg-input text-secondary',
    description:
      'This capability is not available to agents. Changing your policy will not enable it.',
    label: 'Not Available to Agents',
  });
}

function CapabilityCard({
  context,
  item,
  onSelect,
  policyState,
}: {
  readonly context: AgentCapabilityBrowserContext | undefined;
  readonly item: AgentCapabilityItem;
  readonly onSelect?: (selection: AgentCapabilityExampleSelectionV1) => void;
  /** Pure prop; the card never reads the policy store. */
  readonly policyState?: AgentOperationPolicyStateV1;
}) {
  const labelId = useId();
  const policyBadge = agentCapabilityPolicyBadgeV1(item, policyState);
  const presentation = agentCapabilityPresentation(item);
  const unavailableReason = agentCapabilityUnavailableReason(item, context);
  const runNeedsConnection =
    item.availability === 'agent-run' &&
    context?.isAgentRunReady === false &&
    unavailableReason?.startsWith('Agent Run needs its local connection') ===
      true;
  const draftBlocked = context?.canDraftGoal === false || !onSelect;
  const Icon = unavailableReason ? CircleAlert : presentation.icon;
  const descriptionId = 'agent-capability-' + item.id + '-description';
  const unavailableId = 'agent-capability-' + item.id + '-unavailable';

  return (
    <article
      aria-describedby={
        unavailableReason ? descriptionId + ' ' + unavailableId : descriptionId
      }
      className="rounded border border-border bg-input p-3"
      data-agent-capability={item.id}
    >
      <div className="flex items-start gap-2">
        <Icon
          aria-hidden="true"
          className={
            'mt-0.5 h-4 w-4 shrink-0 ' +
            (unavailableReason
              ? 'text-warn'
              : item.availability === 'agent-run'
                ? 'text-accent-hover'
                : 'text-secondary')
          }
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3
              className="text-[13px] font-medium text-primary"
              id={`${labelId}-title`}
            >
              {item.title}
            </h3>
            <Badge
              className={
                unavailableReason
                  ? 'border-warn-border bg-warn-surface text-primary'
                  : presentation.availabilityClassName
              }
            >
              {unavailableReason
                ? runNeedsConnection
                  ? 'Run Needs Connection'
                  : 'Unavailable in This Context'
                : presentation.availabilityBadge}
            </Badge>
            <Badge className={presentation.authorityClassName}>
              {presentation.authorityBadge}
            </Badge>
            {policyBadge ? (
              <Badge className={policyBadge.className}>{policyBadge.label}</Badge>
            ) : null}
          </div>
          <p
            className="mt-1 text-[12px] leading-4 text-secondary"
            id={descriptionId}
          >
            {item.description}
          </p>
          {unavailableReason ? (
            <p
              className="mt-2 rounded border border-warn-border bg-warn-surface px-2 py-1 text-[12px] leading-4 text-primary"
              id={unavailableId}
            >
              {unavailableReason}
            </p>
          ) : null}
          {policyBadge?.description ? (
            <p className="mt-2 text-[12px] leading-4 text-muted">
              {policyBadge.description}
            </p>
          ) : null}
          {item.operations && item.operations.length > 0 ? (
            <p className="mt-2 text-[11px] leading-4 text-muted">
              <span className="font-medium text-secondary">Includes:</span>{' '}
              {item.operations.slice(0, 8).join(' · ')}
              {item.operations.length > 8 ? ' …' : ''}
            </p>
          ) : null}
          <p className="mt-2 text-[12px] leading-4 text-muted">
            <span className="font-medium text-secondary">Example:</span>{' '}
            {agentCapabilityExample(item)}
          </p>
          {item.availability === 'agent-run' ? (
            <button
              aria-describedby={
                unavailableReason ? unavailableId : descriptionId
              }
              aria-labelledby={`${labelId}-action ${labelId}-title`}
              className="focus-ring mt-3 inline-flex min-h-11 items-center rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"
              disabled={draftBlocked}
              onClick={() => {
                const selection = selectAgentCapabilityExampleV1(item);
                if (selection) onSelect?.(selection);
              }}
              type="button"
            >
              <span id={`${labelId}-action`}>Use Example</span>
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function StarterCard({
  context,
  item,
  onSelect,
}: {
  readonly context: AgentCapabilityBrowserContext | undefined;
  readonly item: AgentCapabilityStarterV1;
  readonly onSelect?: (selection: AgentCapabilityStarterSelectionV1) => void;
}) {
  const labelId = useId();
  const unavailableReason = agentCapabilityStarterUnavailableReason(
    item,
    context,
  );
  const disabled =
    item.group === 'not-yet-automated' || unavailableReason !== null;
  const descriptionId = `agent-capability-starter-${item.id}-description`;
  const reasonId = `agent-capability-starter-${item.id}-reason`;
  const label =
    item.group === 'available-now'
      ? 'Use This Capability'
      : item.group === 'needs-your-input'
        ? 'Open Local Handoff'
        : 'Not Yet Automated';
  const select = () => {
    if (disabled) return;
    const selection = selectAgentCapabilityStarterV1(item.id);
    if (selection) onSelect?.(selection);
  };
  return (
    <article
      aria-describedby={
        unavailableReason || item.notYetReason
          ? `${descriptionId} ${reasonId}`
          : descriptionId
      }
      className="rounded border border-border bg-input p-3"
      data-agent-capability-starter={item.id}
      data-testid={`agent-capability-starter-${item.id}`}
    >
      <div className="flex items-start gap-2">
        <Sparkles
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-accent-hover"
        />
        <div className="min-w-0 flex-1">
          <h3
            className="text-[13px] font-medium text-primary"
            id={`${labelId}-title`}
          >
            {item.title}
          </h3>
          <p
            className="mt-1 text-[12px] leading-4 text-secondary"
            id={descriptionId}
          >
            {item.description}
          </p>
          <p className="mt-2 text-[12px] leading-4 text-muted">
            {item.authorityDisclosure}
          </p>
          {unavailableReason || item.notYetReason ? (
            <p
              className="mt-2 rounded border border-warn-border bg-warn-surface px-2 py-1 text-[12px] leading-4 text-primary"
              id={reasonId}
            >
              {unavailableReason ?? item.notYetReason}
            </p>
          ) : null}
          <button
            aria-describedby={
              unavailableReason || item.notYetReason ? reasonId : undefined
            }
            aria-labelledby={`${labelId}-action ${labelId}-title`}
            className="focus-ring mt-3 inline-flex min-h-11 items-center rounded border border-border bg-panel px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"
            disabled={disabled}
            onClick={select}
            type="button"
          >
            <span id={`${labelId}-action`}>{label}</span>
          </button>
        </div>
      </div>
    </article>
  );
}

/** A display-only capability catalog. It exposes no document handles, paths, or spatial targets. */
export interface AgentCapabilityBrowserContentsProps {
  readonly context?: AgentCapabilityBrowserContext;
  readonly initialAvailabilityFilter?: CapabilityAvailabilityFilterV1;
  readonly initialView?: AgentCapabilityBrowserViewV1;
  readonly onSelection?: (selection: AgentCapabilityBrowserSelectionV1) => void;
  readonly onQueryChange: (query: string) => void;
  /** ADR 0014 per-class review policy, already resolved by the host. */
  readonly policyStates?: Readonly<Partial<Record<string, AgentOperationPolicyStateV1>>>;
  readonly query: string;
  readonly searchContainerRef?: Ref<HTMLDivElement>;
}

/** The dialog body is separately testable because Radix portals do not render server-side. */
export function AgentCapabilityBrowserContents({
  context,
  initialAvailabilityFilter = 'all',
  initialView = 'starters',
  onQueryChange,
  onSelection,
  policyStates,
  query,
  searchContainerRef,
}: AgentCapabilityBrowserContentsProps) {
  const [view, setView] = useState<AgentCapabilityBrowserViewV1>(initialView);
  const [availabilityFilter, setAvailabilityFilter] =
    useState<CapabilityAvailabilityFilterV1>(initialAvailabilityFilter);
  const results = useMemo(() => searchAgentCapabilitiesV1({ query }), [query]);
  const filteredResults = useMemo(
    () =>
      availabilityFilter === 'all'
        ? results
        : results.filter((item) => item.availability === availabilityFilter),
    [availabilityFilter, results],
  );
  const groups = useMemo(
    () =>
      INTENT_ORDER.map((intent) => ({
        intent,
        items: filteredResults.filter((item) => item.intent === intent),
      })).filter((group) => group.items.length > 0),
    [filteredResults],
  );
  const readyGroups = useMemo(
    () =>
      groups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (item) => item.availability === 'agent-run',
          ),
        }))
        .filter((group) => group.items.length > 0),
    [groups],
  );
  const localGroups = useMemo(
    () =>
      groups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (item) => item.availability !== 'agent-run',
          ),
        }))
        .filter((group) => group.items.length > 0),
    [groups],
  );
  const starterGroups = useMemo(
    () =>
      STARTER_GROUPS.map((group) => ({
        ...group,
        items: searchAgentCapabilityStartersV1({ group: group.id, query }),
      })).filter((group) => group.items.length > 0),
    [query],
  );
  const starterResultCount = starterGroups.reduce(
    (total, group) => total + group.items.length,
    0,
  );
  const totalResults =
    view === 'starters' ? starterResultCount : filteredResults.length;

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <section
        // Same fix: the tinted `bg-accent-muted` never emitted a rule.
        className="rounded border border-accent-muted bg-panel-raised p-3 text-[12px] leading-4 text-secondary"
        aria-label="Agent Run boundary"
      >
        <div className="flex gap-2">
          <Sparkles
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-accent-hover"
          />
          <p>
            <span className="font-medium text-primary">
              After preview-transfer consent and Run, review the proposal before
              approving the next bounded local edit, then review its result.
            </span>{' '}
            The model cannot choose file destinations, pixel targets, masks, or
            destructive operations for you.
          </p>
        </div>
      </section>
      {/*
        IMP30: the controls stay put while the catalog scrolls. This dialog is
        how a person finds out what the agent can do at all — every capability
        family across 8 intent groups — and before this the search field, the
        view switch, and the availability filters all scrolled away as soon as
        you started reading, so refining a query meant scrolling back to the
        top. The dialog body is the scroll container (`DIALOG_BODY_CLASS`),
        which pads itself by 16, so `-mx-4` lets this block span that padding
        horizontally and `-top-4` pins it flush with the scrollport instead of
        16 below it — without that, cards scrolled visibly through the strip
        between the dialog header and the pinned controls. `pt-7`/`-mt-7` are
        that same 16 plus the parent's `gap-3`, paid as padding so the painted
        background covers the strip; the *visible* spacing above the tabs stays
        12 in both the resting and the pinned state.
      */}
      <div className="sticky -top-4 z-10 -mx-4 -mt-7 grid gap-3 border-b border-border bg-panel px-4 pb-3 pt-7">
      <div
        aria-label="Capability browser view"
        className="grid grid-cols-2 gap-1 rounded border border-border bg-input p-1"
        role="group"
      >
        <button
          aria-pressed={view === 'starters'}
          className="focus-ring min-h-11 rounded px-2 text-[13px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:bg-active aria-pressed:text-primary motion-reduce:transition-none"
          onClick={() => setView('starters')}
          type="button"
        >
          Guided Starters ({AGENT_CAPABILITY_STARTERS_V1.length})
        </button>
        <button
          aria-pressed={view === 'capabilities'}
          className="focus-ring min-h-11 rounded px-2 text-[13px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:bg-active aria-pressed:text-primary motion-reduce:transition-none"
          onClick={() => setView('capabilities')}
          type="button"
        >
          All Capabilities ({AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total})
        </button>
      </div>
      <div ref={searchContainerRef} tabIndex={-1}>
        <SearchInput
          className="h-11"
          countLabel={`${totalResults} shown`}
          label={
            view === 'starters'
              ? 'Search guided starters'
              : 'Search agent capabilities'
          }
          onChange={onQueryChange}
          onClear={() => onQueryChange('')}
          placeholder={
            view === 'starters'
              ? 'Search goals, handoffs, jobs…'
              : 'Search effects, layers, selection, export…'
          }
          value={query}
        />
      </div>
      {view === 'capabilities' ? (
        <div
          aria-label="Capability availability"
          className="flex flex-wrap gap-1"
          role="group"
        >
          {CAPABILITY_AVAILABILITY_FILTERS.map((filter) => (
            <button
              aria-pressed={availabilityFilter === filter.id}
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:border-accent-muted aria-pressed:bg-active aria-pressed:text-primary motion-reduce:transition-none"
              key={filter.id}
              onClick={() => setAvailabilityFilter(filter.id)}
              type="button"
            >
              {filter.label} ({filter.count})
            </button>
          ))}
        </div>
      ) : null}
      </div>
      <p aria-live="polite" className="sr-only">
        {totalResults} {totalResults === 1 ? 'result' : 'results'} shown.
      </p>
      <section
        aria-label="Capability coverage"
        className="flex flex-wrap gap-x-3 gap-y-1 rounded border border-border bg-panel px-3 py-2 text-[11px] leading-4 text-secondary"
      >
        <span className="font-medium text-primary">
          {countNoun(AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total, 'capability family', 'capability families')}
        </span>
        <span>
          {AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready in Agent Run
        </span>
        <span>
          {AGENT_CAPABILITY_CATALOG_SUMMARY_V1.reviewedLocal} local review
        </span>
        <span>
          {AGENT_CAPABILITY_CATALOG_SUMMARY_V1.manualOnly} manual boundaries
        </span>
        <span>{AGENT_CAPABILITY_STARTERS_V1.length} guided starters</span>
      </section>
      {totalResults > 0 ? (
        <div
          className="space-y-4 pr-1"
          aria-label={
            view === 'starters' ? 'Guided starters' : 'Agent capabilities'
          }
          role="group"
        >
          {view === 'capabilities' && readyGroups.length > 0 ? (
            <section aria-labelledby="agent-capability-ready-heading">
              <h2
                className="text-[13px] font-medium text-primary"
                id="agent-capability-ready-heading"
              >
                Ready in Agent Run
              </h2>
              <p className="mb-2 mt-1 text-[12px] leading-4 text-muted">
                Use an example to fill the goal. Nothing is sent or changed
                until you prepare and approve the run.
              </p>
              <div className="space-y-3">
                {readyGroups.map((group) => (
                  <section
                    aria-labelledby={`agent-capability-ready-group-${group.intent}`}
                    key={group.intent}
                  >
                    <p
                      className="mb-2 text-[13px] font-medium text-primary"
                      id={`agent-capability-ready-group-${group.intent}`}
                    >
                      {INTENT_LABELS[group.intent]}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {group.items.map((item) => (
                        <CapabilityCard
                          context={context}
                          item={item}
                          key={item.id}
                          onSelect={onSelection}
                          policyState={policyStates?.[item.id]}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </section>
          ) : null}
          {view === 'starters'
            ? starterGroups.map((group) => (
                <section
                  aria-labelledby={`agent-capability-starter-group-${group.id}`}
                  key={group.id}
                >
                  <h2
                    className="text-[13px] font-medium text-primary"
                    id={`agent-capability-starter-group-${group.id}`}
                  >
                    {group.title}
                  </h2>
                  <p className="mb-2 mt-1 text-[12px] leading-4 text-muted">
                    {group.description}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {group.items.map((item) => (
                      <StarterCard
                        context={context}
                        item={item}
                        key={item.id}
                        onSelect={onSelection}
                      />
                    ))}
                  </div>
                </section>
              ))
            : null}
          {view === 'capabilities'
            ? localGroups.map((group) => (
                <section
                  aria-labelledby={`agent-capability-group-${group.intent}`}
                  key={group.intent}
                >
                  <h2
                    className="mb-2 text-[13px] font-medium text-primary"
                    id={`agent-capability-group-${group.intent}`}
                  >
                    {INTENT_LABELS[group.intent]}
                  </h2>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {group.items.map((item) => (
                      <CapabilityCard
                        context={context}
                        item={item}
                        key={item.id}
                        policyState={policyStates?.[item.id]}
                      />
                    ))}
                  </div>
                </section>
              ))
            : null}
        </div>
      ) : (
        <section className="flex min-h-36 flex-col items-center justify-center rounded border border-dashed border-border px-4 text-center">
          <CircleAlert aria-hidden="true" className="h-5 w-5 text-muted" />
          <h2 className="mt-2 text-[13px] font-medium text-primary">
            {view === 'starters'
              ? 'No Matching Guided Starters'
              : 'No Matching Capabilities'}
          </h2>
          <p className="mt-1 text-[12px] leading-4 text-secondary">
            Try a broader search or switch between Guided Starters and All
            Capabilities.
          </p>
        </section>
      )}
    </div>
  );
}

export function AgentCapabilityBrowser({
  context,
  onOpenChange,
  onSelection,
  open,
  policyStates,
}: AgentCapabilityBrowserProps) {
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const focusSearch = () =>
      searchContainerRef.current
        ?.querySelector('input')
        ?.focus({ preventScroll: true });
    const frame = window.requestAnimationFrame(focusSearch);
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const handleSelection = (selection: AgentCapabilityBrowserSelectionV1) => {
    onSelection(selection);
    // The parent owns focus restoration to its newly revealed goal or handoff.
    // Closing here prevents the dialog from obscuring that destination.
    onOpenChange(false);
  };

  return (
    <Dialog
      description="Browse the bounded editing capabilities available to Agent Run and the local handoffs that remain under your control."
      initialFocusRef={searchContainerRef}
      onOpenChange={onOpenChange}
      open={open}
      surfaceClassName="max-h-[min(760px,calc(100dvh-32px))] overflow-hidden"
      surfaceWidthClass="w-[min(760px,calc(100vw-32px))]"
      title="Browse Agent Capabilities"
    >
      <AgentCapabilityBrowserContents
        context={context}
        onQueryChange={setQuery}
        onSelection={handleSelection}
        policyStates={policyStates}
        query={query}
        searchContainerRef={searchContainerRef}
      />
    </Dialog>
  );
}
