import { useEffect, useMemo, useRef, useState, type Ref } from 'react';

import { CheckCircle2, CircleAlert, Hand, Sparkles } from 'lucide-react';

import {
  searchAgentCapabilitiesV1,
  type AgentCapabilityItem,
  type AgentCapabilityIntent,
} from '@/lib/automation/agent/agentCapabilityCatalog';
import {
  searchAgentCapabilityStartersV1,
  selectAgentCapabilityStarterV1,
  type AgentCapabilityStarterGroupV1,
  type AgentCapabilityStarterSelectionV1,
  type AgentCapabilityStarterV1,
} from '@/lib/automation/agent/agentCapabilityStarters';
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
}

export interface AgentCapabilityBrowserProps {
  readonly context?: AgentCapabilityBrowserContext;
  /** Receives a bounded draft or typed local handoff; it is never execution authority. */
  readonly onStarterSelection?: (selection: AgentCapabilityStarterSelectionV1) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}

const STARTER_GROUPS: readonly Readonly<{ readonly id: AgentCapabilityStarterGroupV1; readonly title: string; readonly description: string }>[] = Object.freeze([
  { id: 'available-now', title: 'Available Now', description: 'Starts with a bounded goal for the existing reviewed Agent Run.' },
  { id: 'needs-your-input', title: 'Needs Your Input', description: 'Opens a typed local handoff where you choose the target, settings, or review.' },
  { id: 'not-yet-automated', title: 'Not Yet Automated', description: 'Shows an intentional boundary, not a disabled promise.' },
]);

export function agentCapabilityStarterUnavailableReason(
  item: AgentCapabilityStarterV1,
  context: AgentCapabilityBrowserContext | undefined,
): string | null {
  if (item.requiredContext.includes('open-document') && context?.hasDocument === false) return 'Open or create a document before using this capability.';
  if (item.requiredContext.includes('active-layer') && context?.hasEditableLayer === false) return 'Select a compatible editable layer before using this capability.';
  // These are collected by the typed local handoff itself. They are not
  // preconditions for opening that handoff, and opening it grants nothing.
  if (item.group === 'available-now' && context?.isAgentRunReady === false) return 'Agent Run is not ready. Recheck the local connection and wait for the editor before using this capability.';
  return null;
}

interface CapabilityPresentation {
  readonly availabilityBadge: 'Ready in Agent Run' | 'Local Review Required' | 'Manual Only';
  readonly availabilityClassName: string;
  readonly authorityBadge: 'One Edit + Review' | 'Checked Locally' | 'Human Target + Review' | 'Human Gesture Required';
  readonly authorityClassName: string;
  readonly icon: typeof CheckCircle2;
}

const INTENT_LABELS: Readonly<Record<AgentCapabilityIntent, string>> = Object.freeze({
  inspect: 'Inspect and Plan',
  adjust: 'Adjustments and Effects',
  layers: 'Layers and Styles',
  selection: 'Selections',
  transform: 'Transforms',
  text: 'Text',
  retouch: 'Retouching',
  'canvas-and-output': 'Canvas and Output',
});

const INTENT_ORDER: readonly AgentCapabilityIntent[] = Object.freeze([
  'inspect',
  'adjust',
  'layers',
  'selection',
  'transform',
  'text',
  'retouch',
  'canvas-and-output',
]);

export function agentCapabilityPresentation(item: AgentCapabilityItem): CapabilityPresentation {
  if (item.availability === 'agent-run') {
    return {
      availabilityBadge: 'Ready in Agent Run',
      availabilityClassName: 'border-accent-muted bg-accent-muted/25 text-accent-hover',
      authorityBadge: item.authority === 'checked-local' ? 'Checked Locally' : 'One Edit + Review',
      authorityClassName: item.authority === 'checked-local' ? 'border-yellow-400/35 bg-yellow-400/10 text-yellow-100' : 'border-border bg-panel text-secondary',
      icon: CheckCircle2,
    };
  }
  if (item.availability === 'reviewed-local') {
    return {
      availabilityBadge: 'Local Review Required',
      availabilityClassName: 'border-yellow-400/35 bg-yellow-400/10 text-yellow-100',
      authorityBadge: 'Human Target + Review',
      authorityClassName: 'border-border bg-panel text-secondary',
      icon: Hand,
    };
  }
  return {
    availabilityBadge: 'Manual Only',
    availabilityClassName: 'border-border bg-input text-secondary',
    authorityBadge: 'Human Gesture Required',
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
  if (context?.isAgentRunReady === false) {
    return 'Agent Run is not ready. Recheck the local connection and wait for the editor before using this capability.';
  }
  const requiresEditableLayer = new Set([
    'non-destructive-effects', 'portable-looks', 'layer-properties', 'layer-stack', 'layer-style-presets',
  ]);
  if (context?.hasEditableLayer === false && requiresEditableLayer.has(item.id)) {
    return 'Select a compatible editable layer before using this capability.';
  }
  if (context?.hasTextCreationAnchor === false && item.id === 'text-creation') {
    return 'Select an unlocked raster layer before adding text.';
  }
  if (context?.hasEditableRasterLayer === false && item.id === 'layer-transform') {
    return 'Select a compatible editable raster layer before transforming it.';
  }
  if (item.id === 'photo-actions' && context?.hasSingleRasterWholeImage === false) {
    return 'Use a document with one active unlocked raster layer before applying a whole-image photo action.';
  }
  if (item.id === 'raster-layer-flip') {
    if (context?.hasEditableRasterLayer === false) return 'Select a compatible editable raster layer before flipping it.';
    if (context?.hasActiveSelection === true) return 'Clear the active selection before flipping a whole raster layer.';
    if (context?.canCaptureExactRasterSnapshots === false) return 'Wait for the current Canvas renderer to support exact raster snapshots before flipping this layer.';
  }
  return null;
}

/** Examples are executable goals or explicit local handoffs, never generic intent promises. */
export function agentCapabilityExample(item: AgentCapabilityItem): string {
  const examples: Readonly<Record<string, string>> = {
    'inspect-document': '“Inspect the image, then suggest a reversible edit plan.”',
    'non-destructive-effects': '“Add a Brightness-Contrast effect to the active layer with brightness 0.08 and contrast 0.12.”',
    'portable-looks': '“Apply the Vivid look to the active layer.”',
    'photo-actions': '“Denoise the whole image.”',
    'layer-properties': '“Set the active layer opacity to 80%.”',
    'layer-stack': '“Rename the active layer to “Hero”.”',
    'layer-style-presets': '“Apply the Soft Shadow style preset to the active layer.”',
    'selection-algebra': '“Invert the current selection.”',
    'layer-transform': '“Center the active layer.”',
    'raster-layer-flip': '“Flip the active raster layer horizontally.”',
    'canvas-size': '“Resize the canvas to 1600 × 900 pixels with a center anchor.”',
    'text-creation': '“Add a text layer “Fresh” in white at font size 48.”',
    'paint-and-fill': '“Choose the area, then use the local brush or fill preview.”',
    'healing-and-clone': '“Choose the source and target areas, then review the local repair.”',
    'liquify-and-content-aware': '“Choose the subject or removal area, then review the local preview.”',
    'palette-and-match-color': '“Choose the source relationship, then review the local palette or match.”',
    'crop-and-pixel-transform': '“Choose the crop bounds, then review the exact local preview.”',
    'masks-and-merge': '“Use the Layers panel to add a mask or merge after reviewing the result.”',
    'open-save-export': '“Choose Export, then select the format and destination in the browser picker.”',
  };
  return examples[item.id] ?? '“Describe the bounded change you want, then review the local result.”';
}

function Badge({ children, className }: { readonly children: string; readonly className: string }) {
  return <span className={'inline-flex min-h-5 items-center rounded border px-1.5 text-[10px] font-medium leading-4 ' + className}>{children}</span>;
}

function CapabilityCard({ context, item }: { readonly context: AgentCapabilityBrowserContext | undefined; readonly item: AgentCapabilityItem }) {
  const presentation = agentCapabilityPresentation(item);
  const unavailableReason = agentCapabilityUnavailableReason(item, context);
  const Icon = unavailableReason ? CircleAlert : presentation.icon;
  const descriptionId = 'agent-capability-' + item.id + '-description';
  const unavailableId = 'agent-capability-' + item.id + '-unavailable';

  return (
    <article aria-describedby={unavailableReason ? descriptionId + ' ' + unavailableId : descriptionId} className="rounded border border-border bg-input p-3" data-agent-capability={item.id}>
      <div className="flex items-start gap-2">
        <Icon aria-hidden="true" className={'mt-0.5 h-4 w-4 shrink-0 ' + (unavailableReason ? 'text-yellow-200' : item.availability === 'agent-run' ? 'text-accent-hover' : 'text-secondary')} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[12px] font-medium text-primary">{item.title}</h3>
            <Badge className={unavailableReason ? 'border-yellow-400/35 bg-yellow-400/10 text-yellow-100' : presentation.availabilityClassName}>{unavailableReason ? 'Unavailable in This Context' : presentation.availabilityBadge}</Badge>
            <Badge className={presentation.authorityClassName}>{presentation.authorityBadge}</Badge>
          </div>
          <p className="mt-1 text-[11px] leading-4 text-secondary" id={descriptionId}>{item.description}</p>
          {unavailableReason ? <p className="mt-2 rounded border border-yellow-400/35 bg-yellow-400/10 px-2 py-1 text-[11px] leading-4 text-yellow-100" id={unavailableId}>{unavailableReason}</p> : null}
          {item.operations && item.operations.length > 0 ? <p className="mt-2 text-[10px] leading-4 text-muted"><span className="font-medium text-secondary">Includes:</span> {item.operations.slice(0, 8).join(' · ')}{item.operations.length > 8 ? ' …' : ''}</p> : null}
          <p className="mt-2 text-[11px] leading-4 text-muted"><span className="font-medium text-secondary">Example:</span> {agentCapabilityExample(item)}</p>
        </div>
      </div>
    </article>
  );
}

function StarterCard({ context, item, onSelect }: { readonly context: AgentCapabilityBrowserContext | undefined; readonly item: AgentCapabilityStarterV1; readonly onSelect?: (selection: AgentCapabilityStarterSelectionV1) => void }) {
  const unavailableReason = agentCapabilityStarterUnavailableReason(item, context);
  const disabled = item.group === 'not-yet-automated' || unavailableReason !== null;
  const descriptionId = `agent-capability-starter-${item.id}-description`;
  const reasonId = `agent-capability-starter-${item.id}-reason`;
  const label = item.group === 'available-now' ? 'Use This Capability' : item.group === 'needs-your-input' ? 'Open Local Handoff' : 'Not Yet Automated';
  const select = () => {
    if (disabled) return;
    const selection = selectAgentCapabilityStarterV1(item.id);
    if (selection) onSelect?.(selection);
  };
  return <article aria-describedby={unavailableReason || item.notYetReason ? `${descriptionId} ${reasonId}` : descriptionId} className="rounded border border-border bg-input p-3" data-agent-capability-starter={item.id} data-testid={`agent-capability-starter-${item.id}`}>
    <div className="flex items-start gap-2">
      <Sparkles aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-hover" />
      <div className="min-w-0 flex-1">
        <h3 className="text-[12px] font-medium text-primary">{item.title}</h3>
        <p className="mt-1 text-[11px] leading-4 text-secondary" id={descriptionId}>{item.description}</p>
        <p className="mt-2 text-[11px] leading-4 text-muted">{item.authorityDisclosure}</p>
        {unavailableReason || item.notYetReason ? <p className="mt-2 rounded border border-yellow-400/35 bg-yellow-400/10 px-2 py-1 text-[11px] leading-4 text-yellow-100" id={reasonId}>{unavailableReason ?? item.notYetReason}</p> : null}
        <button aria-describedby={unavailableReason || item.notYetReason ? reasonId : undefined} className="focus-ring mt-3 inline-flex min-h-9 items-center rounded border border-border bg-panel px-3 text-[11px] font-medium text-primary transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55" disabled={disabled} onClick={select} type="button">{label}</button>
      </div>
    </div>
  </article>;
}

/** A display-only capability catalog. It exposes no document handles, paths, or spatial targets. */
export interface AgentCapabilityBrowserContentsProps {
  readonly context?: AgentCapabilityBrowserContext;
  readonly onStarterSelection?: (selection: AgentCapabilityStarterSelectionV1) => void;
  readonly onQueryChange: (query: string) => void;
  readonly query: string;
  readonly searchContainerRef?: Ref<HTMLDivElement>;
}

/** The dialog body is separately testable because Radix portals do not render server-side. */
export function AgentCapabilityBrowserContents({ context, onQueryChange, onStarterSelection, query, searchContainerRef }: AgentCapabilityBrowserContentsProps) {
  const results = useMemo(() => searchAgentCapabilitiesV1({ query }), [query]);
  const groups = useMemo(() => INTENT_ORDER.map((intent) => ({ intent, items: results.filter((item) => item.intent === intent) })).filter((group) => group.items.length > 0), [results]);
  const starterGroups = useMemo(() => STARTER_GROUPS.map((group) => ({ ...group, items: searchAgentCapabilityStartersV1({ group: group.id, query }) })).filter((group) => group.items.length > 0), [query]);
  const totalResults = results.length + starterGroups.reduce((total, group) => total + group.items.length, 0);

  return (
    <div className="flex min-h-0 flex-col gap-3">
        <section className="rounded border border-accent-muted bg-accent-muted/15 p-3 text-[11px] leading-4 text-secondary" aria-label="Agent Run boundary">
          <div className="flex gap-2"><Sparkles aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-hover" /><p><span className="font-medium text-primary">After preview-transfer consent and Run, review the proposal before approving the next bounded local edit, then review its result.</span> The model cannot choose file destinations, pixel targets, masks, or destructive operations for you.</p></div>
        </section>
        <div ref={searchContainerRef} tabIndex={-1}>
          <SearchInput
            countLabel={`${totalResults} shown`}
            label="Search agent capabilities"
            onChange={onQueryChange}
            onClear={() => onQueryChange('')}
            placeholder="Search effects, layers, selection, export…"
            value={query}
          />
        </div>
        <p aria-live="polite" className="sr-only">{totalResults} capabilities shown.</p>
        {groups.length > 0 || starterGroups.length > 0 ? <div className="max-h-[min(510px,calc(100dvh-290px))] space-y-4 overflow-y-auto pr-1" aria-label="Agent capabilities">
          {starterGroups.map((group) => <section aria-labelledby={`agent-capability-starter-group-${group.id}`} key={group.id}>
            <h2 className="text-[12px] font-medium text-primary" id={`agent-capability-starter-group-${group.id}`}>{group.title}</h2>
            <p className="mb-2 mt-1 text-[11px] leading-4 text-muted">{group.description}</p>
            <div className="space-y-2">{group.items.map((item) => <StarterCard context={context} item={item} key={item.id} onSelect={onStarterSelection} />)}</div>
          </section>)}
          {groups.map((group) => <section aria-labelledby={`agent-capability-group-${group.intent}`} key={group.intent}>
            <h2 className="mb-2 text-[12px] font-medium text-primary" id={`agent-capability-group-${group.intent}`}>{INTENT_LABELS[group.intent]}</h2>
            <div className="space-y-2">{group.items.map((item) => <CapabilityCard context={context} item={item} key={item.id} />)}</div>
          </section>)}
        </div> : <section className="flex min-h-36 flex-col items-center justify-center rounded border border-dashed border-border px-4 text-center">
          <CircleAlert aria-hidden="true" className="h-5 w-5 text-muted" />
          <h2 className="mt-2 text-[12px] font-medium text-primary">No Matching Capabilities</h2>
          <p className="mt-1 text-[11px] leading-4 text-secondary">Try a broader term such as “effects”, “layers”, or “selection”.</p>
        </section>}
    </div>
  );
}

export function AgentCapabilityBrowser({ context, onOpenChange, onStarterSelection, open }: AgentCapabilityBrowserProps) {
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const focusSearch = () => searchContainerRef.current?.querySelector('input')?.focus({ preventScroll: true });
    const frame = window.requestAnimationFrame(focusSearch);
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const handleStarterSelection = (selection: AgentCapabilityStarterSelectionV1) => {
    onStarterSelection?.(selection);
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
      <AgentCapabilityBrowserContents context={context} onQueryChange={setQuery} onStarterSelection={handleStarterSelection} query={query} searchContainerRef={searchContainerRef} />
    </Dialog>
  );
}
