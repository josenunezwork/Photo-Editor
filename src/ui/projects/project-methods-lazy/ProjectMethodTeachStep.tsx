/**
 * Agentic-only `view === 'teach-step'` flow inside `ProjectMethodsDialog`.
 *
 * Lets a person describe a new step for a saved look and label 6–8 project
 * photos split into tuning samples and unseen held-out test photos ($0, on-device), review the
 * actual connected engine recipient and spending limit, explicitly tick consent before sending,
 * watch turn-by-turn progress + browser-sandbox checks, and save ONLY a proven step to Version N+1.
 *
 * Standalone builds (`!__AGENTIC_PROVIDERS__`) render nothing and ship zero authoring transport.
 */
import { forwardRef, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Check,
  ChevronRight,
  ImageOff,
  Lock,
  ShieldCheck,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringSamplePreview,
  type ProjectCapabilityAuthoringSpend,
  type ProjectCapabilityAuthoringStatus,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { MAX_METHOD_CAPABILITIES, type GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import type { LibraryProject } from '@/lib/library/types';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import type { ObjectModelNeed } from '@/ui/projects/away/objectModelNeed';
import { AskStatusGlyph } from '@/ui/primitives/askStatusGlyphs';
import { AskMark } from '@/ui/primitives/AskMark';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { DIALOG_SECTION_LABEL_CLASS, DialogChoiceCards, DialogDetails } from '@/ui/primitives/dialogParts';
import { Select } from '@/ui/primitives/Select';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { ProjectEngineStatusLazy } from '@/ui/projects/ProjectEngineStatusLazy';
import { StepGlyph, type StepKind } from './ProjectMethodCapabilitySteps';
import { isProjectMethodFixGroup } from './projectMethodFixGroups';
import type { ProjectMethodSourceReader, SavedProjectMethod } from './projectMethodFlow';
import type { ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';
import {
  isSubscriptionCliRecipient,
  PROJECT_METHOD_TEACH_STEP_COPY as COPY,
  resolveTeachStepRecipient,
  teachStepRecipientLabel,
} from './projectMethodTeachStepCopy';
import {
  buildOptInSamplePreviews,
  defaultTeachStepKindForGroup,
  evaluateTeachStepSplit,
  prepareTeachStepExamples,
  readTeachStepReplacement,
  renderTeachStepMaskOverlay,
  runTeachStepAuthoring,
  saveProvenCapabilityToLook,
  type TeachStepAuthoringOutcome,
  type TeachStepClientPort,
  type TeachStepKind,
  type TeachStepPhotoExample,
  type TeachStepProgress,
  type TeachStepSplitDiagnostics,
} from './projectMethodTeachStepFlow';
import { ProjectMethodMaskLegend } from './ProjectMethodMaskLegend';
import { BUTTON, GHOST, PRIMARY } from './projectMethodsStyles';
import { downscaleRgba, RgbaView, type RgbaPixels } from './RgbaView';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';

const SPIN_WORKING = energyView('working');

/** `DialogChoiceCards` takes an icon component; this hands it the 16-grid step glyph the steps strip draws for the same kind. */
function stepKindIcon(kind: StepKind): LucideIcon {
  return forwardRef<SVGSVGElement, LucideProps>(function StepKindIcon() { return <StepGlyph kind={kind} />; });
}

const CAPABILITY_ICON: Readonly<Record<StepKind, LucideIcon>> = Object.freeze({
  verdict: stepKindIcon('verdict'),
  'exclusion-mask': stepKindIcon('exclusion-mask'),
  'subject-mask': stepKindIcon('subject-mask'),
  measurement: stepKindIcon('measurement'),
});

const STEP_KIND_ICON: Readonly<Record<TeachStepKind, LucideIcon>> = CAPABILITY_ICON;

function capabilityIcon(outputKind: GeneralImageMethodCapabilityBinding['outputKind']): LucideIcon {
  return CAPABILITY_ICON[outputKind];
}

// Closed plain-English verdict reasons (mirrors `CAPABILITY_VERDICT_REASONS` without pulling `capabilityProtocol` into top-level chunks).
const VERDICT_REASON_OPTIONS: readonly { readonly code: number; readonly label: string }[] = Object.freeze([
  { code: 1, label: 'Line diagram or dimension chart.' },
  { code: 2, label: 'Kit with several separate parts.' },
  { code: 3, label: 'Sheet of labels or repeated items.' },
  { code: 4, label: 'Full-room or installed scene.' },
  { code: 5, label: 'Promotional graphic or text banner.' },
  { code: 6, label: 'Cropped product missing an edge.' },
  { code: 7, label: 'Heavy watermark over the product.' },
  { code: 8, label: 'Low contrast against the background.' },
  { code: 9, label: 'Severe glare or reflection on the product.' },
  { code: 10, label: 'Blurry or low-detail source photo.' },
  { code: 11, label: 'Colour swatch or material grid.' },
  { code: 12, label: 'Packaging box instead of the bare product.' },
  { code: 13, label: 'Multiple products shown side by side.' },
  { code: 14, label: 'Placeholder or blank image.' },
  { code: 15, label: 'Needs manual review before applying the look.' },
]);

const NO_VERDICT_REASON = '__unset__';
const VERDICT_REASON_SELECT_OPTIONS = [
  { value: NO_VERDICT_REASON, label: COPY.verdictReasonPlaceholder },
  ...VERDICT_REASON_OPTIONS.map(option => ({
    value: String(option.code),
    label: option.label,
    title: option.label,
  })),
];

export interface ProjectMethodTeachStepProps {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly group?: ProjectMethodNeedCheckGroup;
  readonly editingStep?: GeneralImageMethodCapabilityBinding;
  readonly readyPhotoIds: readonly string[];
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  /** Hears when proving the step on the look's samples needed the look model; the host shows the question. */
  readonly modelNeed?: ObjectModelNeed;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  /** Optional injectable client for tests; production pairs with the local image worker. */
  readonly clientOverride?: TeachStepClientPort | null;
  /** Optional injectable capability status for tests. */
  readonly statusOverride?: ProjectCapabilityAuthoringStatus | null;
  /** Optional injectable PNG thumbnail encoder for tests. */
  readonly encodeThumbnailPng?: (rgba: Uint8Array, width: number, height: number) => Promise<string>;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly onChangeLookSettings?: () => void;
  readonly onSaved: (saved: { readonly name: string; readonly version: number; readonly nextVersion: GeneralImageMethodVersion }) => void;
  readonly onCancel: () => void;
}

const capabilityAuthoringCap = () => Math.min(
  PROJECT_CAPABILITY_AUTHORING.capMicros,
  generalImageSessionSetup.get()?.maxModelCostMicros ?? PROJECT_CAPABILITY_AUTHORING.capMicros,
);

async function createPairedCapabilityClient(): Promise<TeachStepClientPort | null> {
  if (!__AGENTIC_PROVIDERS__) return null;
  const setup = generalImageSessionSetup.get();
  const offer = generalImageSessionSetup.getOffer();
  const address = setup?.pairingAddress ?? (offer ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offer}` : null);
  if (!address) return null;
  const { createProjectCapabilityAuthoringClient } = await import('@/lib/automation/generalImage/client');
  return createProjectCapabilityAuthoringClient(address);
}

function ExampleThumbnail({
  example,
  source,
  kind,
  disabled,
  onBoxChange,
}: {
  readonly example: TeachStepPhotoExample;
  readonly source: LocalMethodSource | undefined;
  readonly kind: TeachStepKind;
  readonly disabled: boolean;
  readonly onBoxChange: (box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null) => void;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const previewPixels = useMemo<RgbaPixels | null>(() => {
    if (!source) return null;
    try {
      return downscaleRgba({ width: source.width, height: source.height, rgba: source.rgba }, 200);
    } catch {
      return null;
    }
  }, [source]);

  const canDrawBox = !disabled && kind !== 'verdict' && example.positive && Boolean(source);

  const pointerToSource = (clientX: number, clientY: number) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return {
      x: Math.round(nx * example.width),
      y: Math.round(ny * example.height),
    };
  };

  return (
    <div
      className={`relative flex h-24 w-full select-none items-center justify-center overflow-hidden rounded bg-inset shadow-[inset_0_0_0_1px_var(--hairline)] ${canDrawBox ? 'cursor-crosshair' : ''}`}
      onPointerDown={event => {
        if (!canDrawBox) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragOrigin.current = pointerToSource(event.clientX, event.clientY);
      }}
      onPointerMove={event => {
        if (!canDrawBox || !dragOrigin.current) return;
        const current = pointerToSource(event.clientX, event.clientY);
        const x = Math.min(dragOrigin.current.x, current.x);
        const y = Math.min(dragOrigin.current.y, current.y);
        const width = Math.max(4, Math.abs(current.x - dragOrigin.current.x));
        const height = Math.max(4, Math.abs(current.y - dragOrigin.current.y));
        onBoxChange({
          x,
          y,
          width: Math.min(width, example.width - x),
          height: Math.min(height, example.height - y),
        });
      }}
      onPointerUp={() => {
        dragOrigin.current = null;
      }}
      ref={frameRef}
    >
      {previewPixels ? (
        <RgbaView className="max-h-full max-w-full object-contain" label={example.title} pixels={previewPixels} />
      ) : (
        <span className="text-[11px] text-secondary">{example.title}</span>
      )}
      {kind !== 'verdict' && example.positive && example.box ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute border-2 border-ask-action bg-[color-mix(in_srgb,var(--ask-action)_25%,transparent)]"
          style={{
            left: `${(example.box.x / Math.max(1, example.width)) * 100}%`,
            top: `${(example.box.y / Math.max(1, example.height)) * 100}%`,
            width: `${(example.box.width / Math.max(1, example.width)) * 100}%`,
            height: `${(example.box.height / Math.max(1, example.height)) * 100}%`,
          }}
        />
      ) : null}
    </div>
  );
}

function ProjectMethodTeachStepBody({
  project,
  savedMethod,
  group,
  editingStep,
  readyPhotoIds,
  readSource,
  subjectEvidence,
  modelNeed,
  openCapabilitySandbox,
  clientOverride,
  statusOverride,
  encodeThumbnailPng,
  onBusyChange,
  onChangeLookSettings,
  onSaved,
  onCancel,
}: ProjectMethodTeachStepProps) {
  // Photos the person set aside in Review start as Hold examples whatever their check would default to.
  const fixGroup = isProjectMethodFixGroup(group) ? group : undefined;
  const initialDefaults = useMemo(() => {
    const defaults = defaultTeachStepKindForGroup(group?.kind ?? 'other-check', group?.capability?.outputKind);
    return fixGroup ? { ...defaults, defaultKind: 'verdict' as const } : defaults;
  }, [fixGroup, group?.capability?.outputKind, group?.kind]);
  const [kind, setKind] = useState<TeachStepKind>(() => {
    const output = editingStep?.outputKind;
    return output && output !== 'measurement' ? output : initialDefaults.defaultKind;
  });
  const [stepName, setStepName] = useState(() => {
    if (editingStep) return editingStep.name;
    if (!group) return '';
    if (group.kind === 'capability-held' && group.capability?.name) {
      return group.capability.name;
    }
    if (fixGroup) return `Hold ${group.title.toLowerCase()}`;
    return initialDefaults.defaultKind === 'exclusion-mask'
      ? 'Clean margin marks'
      : initialDefaults.defaultKind === 'subject-mask'
        ? 'Find product cutout'
        : `Hold ${group.title.toLowerCase()}`;
  });
  const [sentence, setSentence] = useState(() => {
    if (editingStep) return editingStep.sentence;
    if (!group) return '';
    if (fixGroup) return COPY.fixesStepSentence(group.capability?.name ?? group.title);
    if (initialDefaults.defaultKind === 'exclusion-mask') {
      return 'Clean unwanted marks or text on the plain background without touching the product.';
    }
    if (initialDefaults.defaultKind === 'subject-mask') {
      return 'Separate the product cleanly from the background.';
    }
    if (group.kind === 'capability-held' && group.capability?.name) {
      return `Hold photos like those in “${group.capability.name}” for manual review before applying the look.`;
    }
    return `Hold photos like the “${group.title}” group for manual review before applying the look.`;
  });

  const latestLook = savedMethod.versions.at(-1);
  const existingCapabilities = useMemo(
    () => (latestLook?.version.definition.schema === 'general-image-method-v6' ? (latestLook.version.definition.artifact.capabilities ?? []) : []),
    [latestLook],
  );
  const needsReplaceChoice = !editingStep && existingCapabilities.length >= MAX_METHOD_CAPABILITIES;
  const [replaceCapabilityId, setReplaceCapabilityId] = useState<string>(
    () => existingCapabilities[0]?.capabilityId ?? '',
  );

  // Example preparation ($0 on-device)
  const [loadingExamples, setLoadingExamples] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [examples, setExamples] = useState<readonly TeachStepPhotoExample[]>([]);
  const [sourcesById, setSourcesById] = useState<ReadonlyMap<string, LocalMethodSource>>(() => new Map());
  const [checkedSplit, setCheckedSplit] = useState<{
    readonly examples: readonly TeachStepPhotoExample[];
    readonly kind: TeachStepKind;
    readonly diagnostics: TeachStepSplitDiagnostics;
  } | null>(null);
  const diagnostics = checkedSplit?.examples === examples && checkedSplit.kind === kind ? checkedSplit.diagnostics : null;
  const [replacementFor, setReplacementFor] = useState<string | null>(null);
  const [replacementId, setReplacementId] = useState('');
  const [replacementFilter, setReplacementFilter] = useState('');
  const [replacementError, setReplacementError] = useState(false);
  const [readingReplacement, setReadingReplacement] = useState(false);
  const replacementAbort = useRef<AbortController | null>(null);
  const replacementChoicesName = useId();
  const replacementPickerId = `${replacementChoicesName}-picker`;
  const replacementPickerRef = useRef<HTMLDivElement>(null);
  const firstReplacementChoice = useRef<HTMLInputElement>(null);
  const replacementFocusId = useRef<string | null>(null);
  const replacementPhotos = useMemo(() => {
    const used = new Set(examples.map(example => example.documentRefId));
    return projectMethodPhotos(project).filter(photo => !used.has(photo.id));
  }, [examples, project]);

  const replacementExample = examples.find(example => example.documentRefId === replacementFor);
  const normalizedReplacementFilter = replacementFilter.trim().toLowerCase();
  const matchingReplacementPhotos = normalizedReplacementFilter
    ? replacementPhotos.filter(photo => photo.title.toLowerCase().includes(normalizedReplacementFilter))
    : replacementPhotos;

  // Engine connection & actual recipient discovery
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const capMicros = useSyncExternalStore(generalImageSessionSetup.subscribe, capabilityAuthoringCap);
  const engineCapMicros = generalImageSessionSetup.get()?.maxModelCostMicros ?? null;
  const [discoveredClient, setDiscoveredClient] = useState<TeachStepClientPort | null>(null);
  const [discoveredStatus, setDiscoveredStatus] = useState<ProjectCapabilityAuthoringStatus | null>(null);
  const [checkingEngine, setCheckingEngine] = useState(false);
  const [engineCheck, setEngineCheck] = useState(0);

  const effectiveClient = clientOverride !== undefined ? clientOverride : discoveredClient;
  const effectiveStatus = statusOverride !== undefined ? statusOverride : discoveredStatus;
  const actualRecipient = resolveTeachStepRecipient(effectiveStatus?.recipient, connection.worker);
  const recipientName = teachStepRecipientLabel(actualRecipient);
  const subscriptionCli = isSubscriptionCliRecipient(actualRecipient);
  const minReserveMicros = subscriptionCli ? 1_000 : PROJECT_CAPABILITY_AUTHORING.reserveMicros;
  const canReserve = capMicros >= minReserveMicros;
  const maxCallsWithinCap = Math.min(
    PROJECT_CAPABILITY_AUTHORING.calls,
    subscriptionCli ? PROJECT_CAPABILITY_AUTHORING.calls : Math.floor(capMicros / PROJECT_CAPABILITY_AUTHORING.reserveMicros),
  );

  // Consent & preview opt-in state (BOTH unchecked by default!)
  const [consentedRecipient, setConsentedRecipient] = useState<typeof actualRecipient>(null);
  const shareConfirmed = actualRecipient !== null && consentedRecipient === actualRecipient;
  const [previewRecipient, setPreviewRecipient] = useState<typeof actualRecipient>(null);
  const shareThumbnails = actualRecipient !== null && previewRecipient === actualRecipient;
  const [showSamplePreviews, setShowSamplePreviews] = useState(false);
  const [samplePreviews, setSamplePreviews] = useState<readonly ProjectCapabilityAuthoringSamplePreview[] | null>(null);

  // Authoring run, progress, outcomes, and save state
  const [progress, setProgress] = useState<TeachStepProgress | null>(null);
  const [liveSpend, setLiveSpend] = useState<ProjectCapabilityAuthoringSpend | null>(null);
  const [outcome, setOutcome] = useState<TeachStepAuthoringOutcome | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [provenMaskOverlays, setProvenMaskOverlays] = useState<ReadonlyMap<string, RgbaPixels>>(() => new Map());
  const [provenPreviewMode, setProvenPreviewMode] = useState<'original' | 'mask'>('mask');
  const activeAbort = useRef<AbortController | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => activeAbort.current?.abort(), []);
  useEffect(() => () => replacementAbort.current?.abort(), []);
  useEffect(() => {
    if (!replacementFor) return;
    replacementPickerRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    firstReplacementChoice.current?.focus({ preventScroll: true });
  }, [replacementFor]);
  useEffect(() => { titleRef.current?.focus(); }, []);

  useEffect(() => {
    onBusyChange?.(progress !== null || saving);
  }, [onBusyChange, progress, saving]);

  const exampleLabels = useMemo(() => {
    const heldPhotoIds = new Set(group?.rows.map(row => row.documentRefId));
    const recordedReasons = new Map<string, number>();
    for (const row of group?.rows ?? []) {
      const code = row.failure?.failedCapability?.reasonCode
        ?? row.failure?.capabilityVerdicts?.find(v => !v.pass)?.reasonCode;
      if (typeof code === 'number' && Number.isInteger(code) && code >= 1 && code <= 15) {
        recordedReasons.set(row.documentRefId, code);
      }
    }
    const distinctRecorded = new Set(recordedReasons.values());
    // When every held photo in a step-held group shares one recorded reason, carry it as the group fallback.
    const defaultVerdictReasonCode = initialDefaults.defaultVerdictReasonCode
      ?? (group?.kind === 'capability-held' && distinctRecorded.size === 1 ? [...distinctRecorded][0]! : null);
    return { heldPhotoIds, defaultVerdictReasonCode, groupKind: group?.kind, recordedVerdictReasonsByPhotoId: recordedReasons };
  }, [group, initialDefaults.defaultVerdictReasonCode]);

  // Load initial 6–8 examples on-device ($0)
  useEffect(() => {
    const controller = new AbortController();
    setLoadingExamples(true);
    setLoadError(null);
    void prepareTeachStepExamples({
      project,
      readyPhotoIds,
      labels: exampleLabels,
      readSource,
      signal: controller.signal,
    }).then(prepared => {
      if (controller.signal.aborted) return;
      setExamples(prepared.examples);
      setSourcesById(prepared.sourcesById);
      setLoadingExamples(false);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setLoadError(COPY.loadFailed);
        setLoadingExamples(false);
      }
    });
    return () => controller.abort();
  }, [exampleLabels, project, readSource, readyPhotoIds]);

  // Re-evaluate split distinctness & polarity live ($0) whenever examples or kind change
  useEffect(() => {
    let active = true;
    void evaluateTeachStepSplit(examples, kind, sourcesById).then(next => {
      if (active) setCheckedSplit({ examples, kind, diagnostics: next });
    });
    return () => { active = false; };
  }, [examples, kind, sourcesById]);

  // Probe local worker capability authoring readiness when no test override is supplied
  useEffect(() => {
    if (clientOverride !== undefined || statusOverride !== undefined) return;
    if (connection.phase !== 'connected') {
      setDiscoveredClient(null);
      setDiscoveredStatus(null);
      setCheckingEngine(false);
      return;
    }
    const controller = new AbortController();
    setCheckingEngine(true);
    void (async () => {
      try {
        const candidate = await createPairedCapabilityClient();
        if (!candidate) {
          if (!controller.signal.aborted) {
            setDiscoveredClient(null);
            setDiscoveredStatus(null);
          }
          return;
        }
        const status = await candidate.status(controller.signal);
        if (!controller.signal.aborted) {
          setDiscoveredClient(status?.ready ? candidate : null);
          setDiscoveredStatus(status);
        }
      } catch {
        if (!controller.signal.aborted) {
          setDiscoveredClient(null);
          setDiscoveredStatus(null);
        }
      } finally {
        if (!controller.signal.aborted) setCheckingEngine(false);
      }
    })();
    return () => controller.abort();
  }, [clientOverride, connection.phase, engineCheck, statusOverride]);

  // Build <= 256 px sample previews ONLY when the person explicitly ticks opt-in and asks to review
  const sampleExamples = useMemo(() => examples.filter(item => item.split === 'sample'), [examples]);
  const heldOutExamples = useMemo(() => examples.filter(item => item.split === 'heldOut'), [examples]);

  useEffect(() => {
    if (!shareThumbnails || !showSamplePreviews) {
      setSamplePreviews(null);
      return;
    }
    let active = true;
    void buildOptInSamplePreviews(sampleExamples, sourcesById, encodeThumbnailPng)
      .then(built => { if (active) setSamplePreviews(built); })
      .catch(() => { if (active) setSamplePreviews([]); });
    return () => { active = false; };
  }, [encodeThumbnailPng, sampleExamples, shareThumbnails, showSamplePreviews, sourcesById]);

  // Compute on-device mask previews when a mask step is proven ($0)
  useEffect(() => {
    if (outcome?.status !== 'proven' || kind === 'verdict') {
      setProvenMaskOverlays(new Map());
      return;
    }
    let active = true;
    void (async () => {
      try {
        const [{ buildMethodCapabilityBindingFromSaved }, { buildCapabilityDefinitionFromBinding }, sandboxMod] = await Promise.all([
          import('@/lib/automation/generalImage/methodRecipeProtocol'),
          import('@/lib/automation/generalImage/methodLocalRunner'),
          import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox'),
        ]);
        const openSandbox = openCapabilitySandbox ?? (def => sandboxMod.openBrowserCapabilitySandbox(def));
        const binding = await buildMethodCapabilityBindingFromSaved(outcome.saved, {
          capabilityId: outcome.capabilityId,
          name: outcome.name,
          sentence: outcome.sentence,
        });
        const def = await buildCapabilityDefinitionFromBinding(binding);
        if (!def) return;
        const session = await openSandbox(def);
        try {
          const overlays = new Map<string, RgbaPixels>();
          for (const example of examples.filter(e => e.positive).slice(0, 4)) {
            const source = sourcesById.get(example.documentRefId);
            if (!source) continue;
            const res = await session.executePhoto({ width: source.width, height: source.height, rgba: source.rgba });
            if (res.result.kind === 'exclusion-mask' || res.result.kind === 'subject-mask') {
              overlays.set(example.documentRefId, renderTeachStepMaskOverlay(source, res.result.mask));
            }
          }
          if (active) setProvenMaskOverlays(overlays);
        } finally {
          await session.close();
        }
      } catch {
        if (active) setProvenMaskOverlays(new Map());
      }
    })();
    return () => { active = false; };
  }, [examples, kind, openCapabilitySandbox, outcome, sourcesById]);

  const resetExampleSharing = () => {
    setConsentedRecipient(null);
    setPreviewRecipient(null);
    setShowSamplePreviews(false);
  };
  const updateExample = (example: TeachStepPhotoExample, updater: (current: TeachStepPhotoExample) => TeachStepPhotoExample) => {
    if (example.split === 'sample') setConsentedRecipient(null);
    setExamples(current => current.map(item => (item.documentRefId === example.documentRefId ? updater(item) : item)));
  };
  const closeReplacement = (focusId: string) => {
    replacementFocusId.current = focusId;
    setReplacementFor(null);
    setReplacementId('');
    setReplacementFilter('');
    setReplacementError(false);
  };
  const replaceExample = async (example: TeachStepPhotoExample) => {
    const ref = replacementPhotos.find(photo => photo.id === replacementId);
    if (!ref || replacementAbort.current) return;
    const controller = new AbortController();
    replacementAbort.current = controller;
    setReadingReplacement(true);
    setReplacementError(false);
    try {
      const replacement = await readTeachStepReplacement({
        project, ref, readSource, labels: exampleLabels, split: example.split, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setExamples(current => current.map(item => item === example ? replacement.example : item));
      setSourcesById(current => {
        const next = new Map(current);
        next.delete(example.documentRefId);
        next.set(ref.id, replacement.source);
        return next;
      });
      if (example.split === 'sample') resetExampleSharing();
      closeReplacement(ref.id);
    } catch {
      if (!controller.signal.aborted) setReplacementError(true);
    } finally {
      replacementAbort.current = null;
      if (!controller.signal.aborted) setReadingReplacement(false);
    }
  };

  const working = progress !== null || saving;
  const editingLocked = working || readingReplacement;
  const engineOverride = clientOverride !== undefined || statusOverride !== undefined;
  const engineReady = Boolean((engineOverride || connection.phase === 'connected')
    && effectiveClient && effectiveStatus?.ready && actualRecipient);
  const canSubmit = Boolean(
    !editingLocked
    && !loadingExamples
    && engineReady
    && canReserve
    && diagnostics?.ready
    && shareConfirmed
    && stepName.trim().length > 0
    && sentence.trim().length > 0
    && (!needsReplaceChoice || replaceCapabilityId.length > 0),
  );

  const startAuthoring = async () => {
    if (!canSubmit || !effectiveClient || !actualRecipient) return;
    const controller = new AbortController();
    activeAbort.current = controller;
    setOutcome(null);
    setSaveError(null);
    setLiveSpend(null);
    setProgress({ phase: 'writing', attempt: 1, maxAttempts: PROJECT_CAPABILITY_AUTHORING.calls });
    try {
      const result = await runTeachStepAuthoring({
        projectId: project.id,
        kind,
        capabilityId: editingStep?.capabilityId,
        name: stepName.trim(),
        sentence: sentence.trim(),
        examples,
        sourcesById,
        recipient: actualRecipient,
        capMicros,
        confirmed: shareConfirmed,
        shareThumbnails,
        client: effectiveClient,
        signal: controller.signal,
        openSandbox: openCapabilitySandbox,
        encodeThumbnailPng,
        onProgress: next => { if (!controller.signal.aborted) setProgress(next); },
        onSpendUpdate: next => { if (!controller.signal.aborted) setLiveSpend(next); },
      });
      if (!controller.signal.aborted) {
        setOutcome(result);
        setLiveSpend(result.spend);
      }
    } finally {
      if (activeAbort.current === controller) activeAbort.current = null;
      setProgress(null);
    }
  };

  const stopAuthoring = () => {
    activeAbort.current?.abort();
    activeAbort.current = null;
    setProgress(null);
    setOutcome({
      status: 'refused',
      refusal: 'aborted',
      spend: liveSpend ?? { calls: 0, actualMicros: 0, unsettledMicros: 0 },
      reason: COPY.stopped,
    });
  };

  const handleSaveProven = async () => {
    if (outcome?.status !== 'proven' || saving) return;
    setSaving(true);
    setSaveError(null);
    modelNeed?.clear();
    const needToken = modelNeed?.start();
    try {
      const savedRes = await saveProvenCapabilityToLook({
        project,
        savedMethod,
        saved: outcome.saved,
        capabilityId: outcome.capabilityId,
        name: outcome.name,
        sentence: outcome.sentence,
        verificationBundle: outcome.verificationBundle,
        replaceCapabilityId: editingStep?.capabilityId ?? (needsReplaceChoice ? replaceCapabilityId : undefined),
        readSource,
        subjectEvidence: modelNeed ? modelNeed.watch(subjectEvidence) : subjectEvidence,
        ...(modelNeed ? { signal: modelNeed.signal() } : {}),
        openCapabilitySandbox,
      });
      if (savedRes.status === 'saved') {
        // Review replaces this view, so the saving effect cannot release the dialog after handoff.
        onBusyChange?.(false);
        onSaved(savedRes);
      } else if (savedRes.status === 'quota') {
        setSaveError(COPY.saveQuotaFailed);
      } else {
        setSaveError(COPY.saveFailed);
      }
    } finally {
      setSaving(false);
      if (needToken !== undefined) modelNeed?.finish(needToken);
    }
  };

  const blockerText = diagnostics?.blocker === 'too-few-photos' ? COPY.readinessTooFewPhotos
    : diagnostics?.blocker === 'too-few-distinct-held-out' ? COPY.readinessTooFewDistinct(diagnostics.distinctHeldOut)
    : diagnostics?.blocker === 'missing-sample-polarity' ? COPY.readinessMissingSamplePolarity
    : diagnostics?.blocker === 'missing-held-out-positive' ? COPY.readinessMissingHeldOutPositive
    : diagnostics?.blocker === 'missing-held-out-negative' ? COPY.readinessMissingHeldOutNegative
    : diagnostics?.blocker === 'duplicate-photos' ? COPY.readinessDuplicatePhotos
    : diagnostics?.blocker === 'missing-boxes' ? COPY.readinessMissingBoxes(diagnostics.missingBoxes.length)
    : diagnostics?.blocker === 'missing-verdict-reasons' ? COPY.readinessMissingVerdictReasons(diagnostics.missingVerdictReasons.length)
    : null;
  const blockerSplit = diagnostics?.blocker === 'missing-sample-polarity' ? 'sample'
    : diagnostics?.blocker === 'too-few-distinct-held-out'
      || diagnostics?.blocker === 'missing-held-out-positive'
      || diagnostics?.blocker === 'missing-held-out-negative' ? 'heldOut'
    : null;
  const blockerNote = blockerText ? (
    <p
      className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[11px] text-primary shadow-[inset_0_0_0_1px_var(--warn-border)]"
      data-teach-step-blocker={diagnostics?.blocker ?? undefined}
      role="status"
    >
      <AskStatusGlyph state="look" className="mt-0.5 shrink-0 text-warn" />
      <span>{blockerText}</span>
    </p>
  ) : null;

  const heldOutHasIssue = Boolean(
    blockerSplit === 'heldOut'
    || replacementExample?.split === 'heldOut'
    || heldOutExamples.some(example =>
      diagnostics?.duplicatePhotoIds.has(example.documentRefId)
      || diagnostics?.heldOutLookAlikes.has(example.documentRefId)
      || diagnostics?.missingBoxes.includes(example.documentRefId)
      || diagnostics?.missingVerdictReasons.includes(example.documentRefId)),
  );
  const [heldOutOpen, setHeldOutOpen] = useState(false);
  useEffect(() => {
    if (heldOutHasIssue) setHeldOutOpen(true);
  }, [heldOutHasIssue]);

  const positiveLabel = kind === 'verdict' ? COPY.labelHold : kind === 'exclusion-mask' ? COPY.labelHasMark : COPY.labelHasProduct;
  const negativeLabel = kind === 'verdict' ? COPY.labelPass : kind === 'exclusion-mask' ? COPY.labelNoMark : COPY.labelNoProduct;
  const samplePositiveCount = sampleExamples.filter(example => example.positive).length;
  const heldOutPositiveCount = heldOutExamples.filter(example => example.positive).length;

  const progressText = progress?.phase === 'writing'
    ? COPY.writingCall(progress.attempt, progress.maxAttempts)
    : progress?.phase === 'checking-samples'
      ? COPY.checkingSamples(progress.count)
      : progress?.phase === 'checking-held-out'
        ? COPY.checkingHeldOut(progress.count)
        : null;

  const renderReplacementPicker = (example: TeachStepPhotoExample) => (
    <div className="grid min-w-0 gap-2 rounded-floating bg-elevated p-3 shadow-[inset_0_0_0_1px_var(--hairline)]"
      data-teach-step-replacement-picker="true" id={replacementPickerId} ref={replacementPickerRef}>
      <fieldset className="min-w-0" disabled={editingLocked}>
        <legend className="mb-2 text-[12px] font-medium text-primary">{COPY.replacementPhotoLabel}</legend>
        <input
          aria-label={COPY.filterReplacementPhotos}
          className="control-field focus-ring mb-1.5 h-8 w-full max-w-72 rounded bg-control-fill px-2.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
          onChange={event => {
            setReplacementFilter(event.currentTarget.value);
            setReplacementId('');
            setReplacementError(false);
          }}
          placeholder={COPY.filterReplacementPhotos}
          type="search"
          value={replacementFilter}
        />
        {matchingReplacementPhotos.length ? (
          <div className="grid max-h-52 grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-1.5 overflow-y-auto overscroll-contain p-1 pb-2">
            {matchingReplacementPhotos.map((photo, index) => (
              <label className="relative min-w-0" key={photo.id}>
                <input
                  checked={replacementId === photo.id}
                  className="peer sr-only"
                  name={replacementChoicesName}
                  onChange={() => { setReplacementId(photo.id); setReplacementError(false); }}
                  ref={index === 0 ? firstReplacementChoice : undefined}
                  type="radio"
                />
                <span className="grid h-full cursor-pointer content-start gap-1 rounded bg-control-fill p-1 text-[11px] text-primary shadow-[inset_0_0_0_1px_var(--hairline)] transition-colors duration-150 ease-pro hover:bg-control-fill-hover peer-checked:bg-accent-surface peer-checked:shadow-[inset_0_0_0_1.5px_var(--accent)] focus-ring-peer peer-disabled:cursor-default">
                  <LibraryThumbnailImage
                    alt=""
                    className="max-h-full max-w-full object-contain"
                    fallback={<ImageOff absoluteStrokeWidth aria-hidden="true" className="h-4 w-4 text-secondary" strokeWidth={1.5} />}
                    value={photo.thumbnail}
                    wrapperClassName="flex h-16 items-center justify-center overflow-hidden rounded bg-inset"
                  />
                  <span className="truncate" title={photo.title}>{photo.title}</span>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="px-1 py-2 text-[12px] text-secondary" role="status">
            {normalizedReplacementFilter ? COPY.noMatchingReplacementPhotos : COPY.noReplacementPhotos}
          </p>
        )}
      </fieldset>
      {readingReplacement || replacementError ? (
        <p className="text-[11px] text-primary" role="status">
          {readingReplacement ? COPY.replacingPhoto : COPY.replacePhotoFailed}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <button className={PRIMARY} disabled={editingLocked || !replacementId} onClick={() => void replaceExample(example)} type="button">
          {COPY.replaceInSplit(example.split)}
        </button>
        <button className={GHOST} disabled={editingLocked} onClick={() => closeReplacement(example.documentRefId)} type="button">
          {COPY.cancel}
        </button>
      </div>
    </div>
  );

  const renderExampleCard = (example: TeachStepPhotoExample) => {
    const source = sourcesById.get(example.documentRefId);
    const replacing = replacementFor === example.documentRefId;
    const issue = diagnostics?.duplicatePhotoIds.has(example.documentRefId) ? COPY.readinessDuplicatePhoto
      : diagnostics?.heldOutLookAlikes.has(example.documentRefId) ? COPY.readinessLookAlikePhoto
      : diagnostics?.missingBoxes.includes(example.documentRefId) || diagnostics?.missingVerdictReasons.includes(example.documentRefId)
        ? COPY.readinessLabelRequired
        : null;
    const positiveSelectedClass = kind === 'verdict'
      ? 'bg-warn-surface font-semibold text-primary shadow-[inset_0_0_0_1.5px_var(--warn)]'
      : 'bg-accent-surface font-semibold text-primary shadow-[inset_0_0_0_1.5px_var(--accent)]';
    const negativeSelectedClass = kind === 'verdict'
      ? 'bg-success-surface font-semibold text-primary shadow-[inset_0_0_0_1.5px_var(--success)]'
      : 'bg-elevated font-semibold text-primary shadow-[0_1px_2px_rgba(0,0,0,0.2),inset_0_0_0_1px_var(--hairline)]';
    return (
      <li
        className={`grid min-w-0 grid-cols-1 content-start gap-2 overflow-hidden rounded-floating bg-control-fill p-2.5 ${
          issue ? 'shadow-[inset_0_0_0_1.5px_var(--warn)]' : 'shadow-[inset_0_0_0_1px_var(--hairline)]'
        }`}
        data-teach-step-example={example.documentRefId}
        data-teach-step-split={example.split}
        key={example.documentRefId}
      >
        <span className="min-w-0 truncate text-[12px] font-medium text-primary" title={example.title}>{example.title}</span>
        <ExampleThumbnail
          disabled={editingLocked}
          example={example}
          kind={kind}
          onBoxChange={box => updateExample(example, item => ({ ...item, box }))}
          source={source}
        />
        <div
          className="control-segmented grid grid-cols-2 gap-0.5 rounded bg-elevated p-0.5 shadow-[inset_0_0_0_1px_var(--hairline)]"
          data-teach-step-polarity={example.positive ? 'positive' : 'negative'}
          role="group"
        >
          <button
            aria-pressed={example.positive}
            className={`btn btn-ghost focus-ring inline-flex min-h-7 min-w-0 items-center justify-center gap-1 rounded-[6px] px-2 text-[11px] transition-[color,background-color,box-shadow] duration-150 ease-pro ${
              example.positive ? positiveSelectedClass : 'font-medium text-secondary hover:bg-control-fill-hover hover:text-primary'
            }`}
            disabled={editingLocked}
            onClick={() => updateExample(example, item => ({
              ...item,
              positive: true,
              box: item.box ?? (kind !== 'verdict' ? {
                x: Math.round(item.width * 0.1),
                y: Math.round(item.height * 0.1),
                width: Math.max(8, Math.round(item.width * 0.25)),
                height: Math.max(8, Math.round(item.height * 0.2)),
              } : null),
            }))}
            type="button"
          >
            {example.positive ? (
              <Check aria-hidden="true" className={`h-3 w-3 shrink-0 ${kind === 'verdict' ? 'text-warn' : 'text-accent'}`} strokeWidth={1.5} absoluteStrokeWidth />
            ) : null}
            <span className="truncate">{positiveLabel}</span>
          </button>
          <button
            aria-pressed={!example.positive}
            className={`btn btn-ghost focus-ring inline-flex min-h-7 min-w-0 items-center justify-center gap-1 rounded-[6px] px-2 text-[11px] transition-[color,background-color,box-shadow] duration-150 ease-pro ${
              !example.positive ? negativeSelectedClass : 'font-medium text-secondary hover:bg-control-fill-hover hover:text-primary'
            }`}
            disabled={editingLocked}
            onClick={() => updateExample(example, item => ({ ...item, positive: false, box: null }))}
            type="button"
          >
            {!example.positive ? (
              <Check aria-hidden="true" className={`h-3 w-3 shrink-0 ${kind === 'verdict' ? 'text-success' : 'text-secondary'}`} strokeWidth={1.5} absoluteStrokeWidth />
            ) : null}
            <span className="truncate">{negativeLabel}</span>
          </button>
        </div>
        {kind === 'verdict' && example.positive ? (
          <div className="grid min-w-0 gap-1 text-[11px] text-secondary">
            <span>{COPY.verdictReasonLabel}</span>
            <Select
              className="w-full text-[11px] [&>span:first-child]:truncate"
              disabled={editingLocked}
              label={COPY.verdictReasonLabel}
              onChange={raw => {
                const code = raw === NO_VERDICT_REASON ? null : Number(raw);
                updateExample(example, item => ({
                  ...item,
                  verdictReasonCode: code !== null && Number.isInteger(code) ? code : null,
                }));
              }}
              options={VERDICT_REASON_SELECT_OPTIONS}
              value={example.verdictReasonCode ? String(example.verdictReasonCode) : NO_VERDICT_REASON}
            />
          </div>
        ) : null}
        {kind !== 'verdict' && example.positive ? (
          <div className="grid gap-1 text-[11px] text-secondary">
            {example.box ? (
              <div className="flex items-center justify-between gap-1">
                <span className="tabular-nums">{COPY.boxSummary(example.box.x, example.box.y, example.box.width, example.box.height)}</span>
                <button
                  className="focus-ring underline hover:text-primary"
                  disabled={editingLocked}
                  onClick={() => updateExample(example, item => ({ ...item, box: null }))}
                  type="button"
                >
                  {COPY.clearBox}
                </button>
              </div>
            ) : (
              <span>{COPY.drawBoxHint}</span>
            )}
          </div>
        ) : null}
        {issue ? <p className="text-[11px] font-medium text-primary">{issue}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-1 border-t border-hairline pt-1.5">
          <button
            aria-controls={replacing ? replacementPickerId : undefined}
            aria-expanded={replacing}
            aria-label={COPY.replacePhotoLabel(example.title)}
            className="btn btn-ghost focus-ring mo-press -ml-1.5 inline-flex h-6 shrink-0 items-center rounded px-1.5 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
            disabled={editingLocked || replacementPhotos.length === 0}
            onClick={() => {
              if (replacing) closeReplacement(example.documentRefId);
              else {
                setReplacementFor(example.documentRefId);
                setReplacementId('');
                setReplacementFilter('');
                setReplacementError(false);
              }
            }}
            ref={button => {
              if (button && !editingLocked && replacementFocusId.current === example.documentRefId) {
                replacementFocusId.current = null;
                button.focus();
              }
            }}
            title={replacementPhotos.length === 0 ? COPY.noReplacementPhotos : undefined}
            type="button"
          >
            {COPY.replacePhoto}
          </button>
          <button
            className="btn btn-ghost focus-ring mo-press -mr-1.5 inline-flex h-6 shrink-0 items-center rounded px-1.5 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
            disabled={editingLocked || replacing}
            onClick={() => {
              resetExampleSharing();
              updateExample(example, item => ({ ...item, split: item.split === 'sample' ? 'heldOut' : 'sample' }));
            }}
            type="button"
          >
            {example.split === 'sample' ? COPY.swapToHeldOut : COPY.swapToSample}
          </button>
        </div>
      </li>
    );
  };

  return (
    <section aria-labelledby="project-methods-teach-step-title" className="grid min-w-0 gap-3.5" data-project-method-teach-step="true">
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-ask-muted text-ask" data-dialog-icon-tile="ask">
              <AskMark size={16} />
            </span>
            <h3
              className="w-fit rounded text-[15px] font-semibold text-primary outline-none"
              id="project-methods-teach-step-title"
              ref={titleRef}
              tabIndex={-1}
            >
              {editingStep ? COPY.editTitle : COPY.title}
            </h3>
          </div>
          {!editingStep && !outcome && !progress && onChangeLookSettings ? (
            <button
              className={GHOST}
              data-teach-step-look-settings="true"
              disabled={editingLocked}
              onClick={onChangeLookSettings}
              type="button"
            >
              {COPY.changeLogoOrMargin}
            </button>
          ) : null}
        </div>
        {fixGroup && !editingStep ? (
          <p
            className="rounded-floating bg-accent-surface px-3 py-2 text-[12px] text-primary shadow-[inset_0_0_0_1px_var(--hairline)]"
            data-teach-step-from-fixes="true"
          >
            {COPY.fixesStartedNotice(fixGroup.rows.length)}
          </p>
        ) : null}
        {!outcome && !progress ? (
          <DialogDetails summary="How it works">
            <div className="grid gap-1.5 rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5 text-secondary shadow-[inset_0_0_0_1px_var(--hairline)]">
              <p>{editingStep ? COPY.editIntro : COPY.intro}</p>
              <p>{COPY.samplesHelp} {COPY.heldOutHelp}</p>
              {!editingStep ? <p>{COPY.letteringHelp}</p> : null}
            </div>
          </DialogDetails>
        ) : null}
      </div>

      {!outcome && !progress ? (
        <div
          className="grid gap-2 rounded-floating bg-control-fill px-3 py-2 shadow-[inset_0_0_0_1px_var(--hairline)]"
          data-project-method-teach-engine="true"
        >
          {engineReady ? (
            <div className="flex flex-wrap items-center gap-2">
              <AskStatusGlyph state="met" className="shrink-0 text-success" />
              <span className="text-[12px] font-medium text-primary">{COPY.engineCardTitle}</span>
              <span aria-hidden="true" className="text-muted">·</span>
              <p className="text-[12px] text-secondary" role="status">{COPY.engineReady}</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {checkingEngine ? (
                  <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={false} /></span>
                ) : engineOverride || connection.phase === 'connected' ? (
                  <AskStatusGlyph state="look" className="shrink-0 text-warn" />
                ) : (
                  <AskGlyph name="onDevice" size={14} className="text-muted" />
                )}
                <span className="text-[12px] font-medium text-primary">{COPY.engineCardTitle}</span>
                <span aria-hidden="true" className="text-muted">·</span>
                <span className="text-[12px] text-secondary">{COPY.engineRequired}</span>
              </div>
              {!engineOverride ? <ProjectEngineStatusLazy /> : null}
              {checkingEngine ? (
                <p className="text-[11px] text-secondary" role="status">{COPY.engineChecking}</p>
              ) : engineOverride || connection.phase === 'connected' ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-secondary" role="status">{COPY.engineUnavailable}</p>
                  {!engineOverride ? (
                    <button className={`${BUTTON} w-fit`} onClick={() => setEngineCheck(count => count + 1)} type="button">
                      {COPY.checkStepAuthoring}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {/* Progress banner during active authoring */}
      {progressText ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-floating bg-control-fill px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--hairline)]"
          data-project-method-teach-step-progress="true"
        >
          <p className="flex items-center gap-2 text-[12px] font-medium text-primary" role="status">
            <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={true} /></span>
            <span>{progressText}</span>
          </p>
          <button className={BUTTON} onClick={stopAuthoring} type="button">{COPY.stop}</button>
        </div>
      ) : null}

      {/* Stage 4a: Proven review */}
      {outcome?.status === 'proven' ? (
        <div className="grid gap-3 rounded-floating bg-control-fill p-3.5 shadow-[inset_0_0_0_1px_var(--hairline)]" data-project-method-teach-step-proven="true">
          <div className="grid gap-1">
            <h4 className="text-[13px] font-semibold text-primary">{COPY.provenTitle}</h4>
            <p className="text-[12px] tabular-nums text-secondary" role="status">
              {COPY.provenSummary(sampleExamples.length, heldOutExamples.length, outcome.spend)}
            </p>
          </div>
          {kind !== 'verdict' && provenMaskOverlays.size > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                aria-label={COPY.provenPreviewViewLabel}
                className="control-segmented inline-flex gap-0.5 rounded bg-elevated p-0.5 shadow-[inset_0_0_0_1px_var(--hairline)]"
                role="group"
              >
                <button
                  aria-pressed={provenPreviewMode === 'original'}
                  className={`focus-ring inline-flex h-6 items-center justify-center rounded-[6px] px-2.5 text-[12px] transition-[color,background-color,box-shadow] duration-150 ease-pro ${
                    provenPreviewMode === 'original'
                      ? 'bg-accent-surface font-medium text-primary shadow-[inset_0_0_0_1px_var(--accent)]'
                      : 'text-secondary hover:text-primary'
                  }`}
                  onClick={() => setProvenPreviewMode('original')}
                  type="button"
                >
                  {COPY.viewOriginal}
                </button>
                <button
                  aria-pressed={provenPreviewMode === 'mask'}
                  className={`focus-ring inline-flex h-6 items-center justify-center rounded-[6px] px-2.5 text-[12px] transition-[color,background-color,box-shadow] duration-150 ease-pro ${
                    provenPreviewMode === 'mask'
                      ? 'bg-accent-surface font-medium text-primary shadow-[inset_0_0_0_1px_var(--accent)]'
                      : 'text-secondary hover:text-primary'
                  }`}
                  onClick={() => setProvenPreviewMode('mask')}
                  type="button"
                >
                  {COPY.viewStepMask}
                </button>
              </div>
              {provenPreviewMode === 'mask' ? <ProjectMethodMaskLegend showOverlap={false} /> : null}
            </div>
          ) : null}
          <ul className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
            {examples.filter(e => e.positive).slice(0, 4).map(example => {
              const source = sourcesById.get(example.documentRefId);
              const overlay = provenMaskOverlays.get(example.documentRefId);
              const displayPixels = provenPreviewMode === 'mask' && overlay
                ? overlay
                : source ? downscaleRgba({ width: source.width, height: source.height, rgba: source.rgba }, 240) : null;
              return (
                <li className="grid gap-1 rounded-floating bg-elevated p-2 shadow-[inset_0_0_0_1px_var(--hairline)]" key={example.documentRefId}>
                  <span className="truncate text-[11px] font-medium text-primary" title={example.title}>{example.title}</span>
                  {displayPixels ? (
                    <div className="flex h-24 items-center justify-center overflow-hidden rounded bg-inset">
                      <RgbaView className="max-h-full max-w-full object-contain" label={example.title} pixels={displayPixels} />
                    </div>
                  ) : null}
                  {kind === 'verdict' ? (
                    <span className="text-[11px] text-secondary">
                      {COPY.verdictHeldBadge} · {VERDICT_REASON_OPTIONS.find(r => r.code === example.verdictReasonCode)?.label ?? ''}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {saving ? <p className="text-[12px] text-primary" role="status">{COPY.savingStep}</p> : null}
          {saveError ? <p className="text-[12px] text-primary" role="status">{saveError}</p> : null}
          {latestLook ? (
            <p className="text-[12px] text-secondary" id="project-method-teach-save-effect">
              {COPY.saveVersionEffect(latestLook.version.version + 1)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              aria-describedby={latestLook ? 'project-method-teach-save-effect' : undefined}
              aria-disabled={saving || undefined}
              className={PRIMARY}
              data-project-method-teach-step-save="true"
              onClick={() => { if (!saving) void handleSaveProven(); }}
              type="button"
            >
              {COPY.teachStepSaveToLook}
            </button>
            <button
              aria-disabled={saving || undefined}
              className={GHOST}
              onClick={() => { if (saving) return; setOutcome(null); onCancel(); }}
              type="button"
            >
              {COPY.discard}
            </button>
          </div>
        </div>
      ) : null}

      {/* Stage 4b: Not-proven or refused (NEVER offers Save Step to Look!) */}
      {outcome && outcome.status !== 'proven' ? (
        <div className="grid gap-2.5 rounded-floating bg-control-fill p-3.5 shadow-[inset_0_0_0_1px_var(--hairline)]" data-project-method-teach-step-unproven="true">
          <h4 className="text-[13px] font-semibold text-primary">{COPY.notProvenTitle}</h4>
          <p className="text-[12px] text-secondary" role="status">
            {outcome.status === 'not-proven'
              ? (outcome.heldOutPassed !== null && outcome.heldOutTotal !== null
                  ? COPY.notProvenHeldOut(
                      outcome.samplesPassed,
                      outcome.samplesTotal,
                      Math.max(1, outcome.heldOutTotal - outcome.heldOutPassed),
                      outcome.spend,
                    )
                  : COPY.notProvenSamples(outcome.attempts.length || 1, outcome.spend))
              : outcome.refusal === 'aborted'
                ? COPY.stopped
                : outcome.refusal === 'invalid-local'
                  ? outcome.reason
                  : COPY.refusalCopy[outcome.refusal]}
          </p>
          <div className="flex flex-wrap gap-2">
            <button className={BUTTON} onClick={() => setOutcome(null)} type="button">{COPY.adjustExamples}</button>
            <button className={GHOST} onClick={onCancel} type="button">{COPY.cancel}</button>
          </div>
        </div>
      ) : null}

      {/* Stages 1 & 2: Describe, label examples ($0), and explicit sharing/spend card */}
      {!outcome ? (
        <>
          <DialogChoiceCards
            choices={(['verdict', 'exclusion-mask', 'subject-mask'] as const).map(option => ({
              value: option,
              label: COPY.kindOptions[option],
              icon: STEP_KIND_ICON[option],
              disabled: working,
            }))}
            label={COPY.kindHeading}
            onChange={next => {
              setConsentedRecipient(null);
              setKind(next);
            }}
            value={kind}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-[12px] text-primary">
              <span className="font-medium">{COPY.stepNameLabel}</span>
              <input
                className="control-field focus-ring h-8 rounded bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:opacity-100"
                disabled={working}
                maxLength={60}
                onChange={event => { setConsentedRecipient(null); setStepName(event.currentTarget.value); }}
                placeholder={COPY.stepNamePlaceholder}
                value={stepName}
              />
            </label>
            <label className="grid gap-1 text-[12px] text-primary">
              <span className="font-medium">{COPY.sentenceLabel}</span>
              <input
                className="control-field focus-ring h-8 rounded bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:opacity-100"
                disabled={working}
                maxLength={160}
                onChange={event => { setConsentedRecipient(null); setSentence(event.currentTarget.value); }}
                placeholder={COPY.sentencePlaceholder}
                value={sentence}
              />
            </label>
          </div>

          {needsReplaceChoice ? (
            <DialogChoiceCards
              choices={existingCapabilities.map(cap => ({
                value: cap.capabilityId,
                label: cap.name,
                hint: cap.sentence,
                icon: capabilityIcon(cap.outputKind),
                disabled: working,
              }))}
              label={COPY.replaceStepHeading}
              onChange={setReplaceCapabilityId}
              value={replaceCapabilityId}
            />
          ) : null}

          {loadingExamples ? (
            <p className="text-[12px] text-secondary" role="status">{COPY.loadingExamples}</p>
          ) : loadError ? (
            <p className="text-[12px] text-primary" role="status">{loadError}</p>
          ) : (
            <div className="grid gap-3">
              <div className="grid gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className={`${DIALOG_SECTION_LABEL_CLASS} tabular-nums`}>{COPY.samplesHeading(sampleExamples.length)}</h4>
                  <span className="text-[11px] tabular-nums text-secondary">
                    {samplePositiveCount} {positiveLabel} · {sampleExamples.length - samplePositiveCount} {negativeLabel}
                  </span>
                </div>
                {blockerSplit === 'sample' ? blockerNote : null}
                <ul className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
                  {sampleExamples.map(renderExampleCard)}
                </ul>
                {replacementExample?.split === 'sample' ? renderReplacementPicker(replacementExample) : null}
              </div>

              <details
                className="group/unseen rounded-floating bg-control-fill shadow-[inset_0_0_0_1px_var(--hairline)]"
                data-teach-step-unseen-strip="true"
                open={heldOutOpen}
              >
                <summary
                  className="focus-ring flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-floating px-3 py-2 text-[12px] transition-colors duration-150 ease-pro hover:bg-control-fill-hover [&::-webkit-details-marker]:hidden"
                  onClick={event => {
                    event.preventDefault();
                    setHeldOutOpen(open => !open);
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ChevronRight
                      aria-hidden="true"
                      absoluteStrokeWidth
                      className="h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-pro group-open/unseen:rotate-90"
                      strokeWidth={1.5}
                    />
                    {heldOutHasIssue ? (
                      <AskStatusGlyph state="look" className="shrink-0 text-warn" />
                    ) : (
                      <ShieldCheck absoluteStrokeWidth aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.5} />
                    )}
                    <span className="font-medium tabular-nums text-primary">{COPY.heldOutHeading(heldOutExamples.length)}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-secondary">
                    <span>
                      {heldOutPositiveCount} {positiveLabel} · {heldOutExamples.length - heldOutPositiveCount} {negativeLabel}
                    </span>
                    {diagnostics?.ready ? (
                      <span className="text-muted" data-teach-step-readiness="ready">
                        · {COPY.readinessDistinctOk(diagnostics.distinctHeldOut)}
                      </span>
                    ) : null}
                  </span>
                </summary>
                {blockerSplit === 'heldOut' ? blockerNote : null}
                <div className="grid gap-2 border-t border-hairline px-3 pb-3 pt-2.5">
                  <ul className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
                    {heldOutExamples.map(renderExampleCard)}
                  </ul>
                  {replacementExample?.split === 'heldOut' ? renderReplacementPicker(replacementExample) : null}
                </div>
              </details>

              {diagnostics?.cornerLogoNudge ? (
                <p className="rounded-floating bg-control-fill px-3 py-2 text-[11px] text-primary shadow-[inset_0_0_0_1px_var(--hairline)]" data-teach-step-corner-logo-nudge="true" role="status">
                  {COPY.cornerLogoNudge}
                </p>
              ) : null}
              {blockerSplit === null ? blockerNote : null}
            </div>
          )}

          {/* Stage 2: Explicit sharing & spending choice card */}
          {engineReady ? (
            <div
              className="grid content-start gap-2.5 rounded-floating bg-control-fill p-3.5 shadow-[inset_0_0_0_1px_var(--hairline)]"
              data-project-method-teach-step-consent="true"
            >
              <p className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sharingCardTitle}</p>

              <div className="grid gap-1">
                <p className="text-[12px] text-secondary" data-teach-step-recipient={actualRecipient ?? undefined}>
                  {recipientName ? COPY.recipientDisclosure(recipientName) : COPY.recipientUnknown}
                </p>
                <p className="flex items-center gap-1.5 text-[12px] font-medium text-primary" data-teach-step-held-out-guarantee="true">
                  <Lock absoluteStrokeWidth aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.5} />
                  <span>{COPY.teachStepHeldOutNeverSent}</span>
                </p>
                <p className="text-[12px] tabular-nums text-primary" data-teach-step-spend-limit="true">
                  {subscriptionCli
                    ? COPY.spendingCapSubscription(capMicros, maxCallsWithinCap)
                    : COPY.spendingCapPaid(capMicros, engineCapMicros, maxCallsWithinCap)}
                </p>
                {!canReserve ? (
                  <p className="text-[12px] text-primary" role="status">{COPY.noBudget(minReserveMicros)}</p>
                ) : null}
              </div>

              {/* Explicit share confirmation checkbox (UNCHECKED by default) */}
              <Checkbox
                checked={shareConfirmed}
                data-teach-step-share-checkbox="true"
                disabled={working || !canReserve}
                label={recipientName ? COPY.shareConsentLabel(recipientName) : COPY.recipientUnknown}
                onChange={event => setConsentedRecipient(event.currentTarget.checked ? actualRecipient : null)}
              />

              {/* Opt-in sample previews checkbox (UNCHECKED by default — ADR 0161) */}
              <div className="grid gap-1.5">
                <Checkbox
                  checked={shareThumbnails}
                  data-teach-step-previews-checkbox="true"
                  disabled={working}
                  label={<span className="text-secondary">{COPY.teachStepShareSamplesLabel(sampleExamples.length)}</span>}
                  onChange={event => {
                    const checked = event.currentTarget.checked;
                    setPreviewRecipient(checked ? actualRecipient : null);
                    if (!checked) setShowSamplePreviews(false);
                  }}
                />
                {shareThumbnails ? (
                  <div className="grid gap-2 pl-6">
                    <button
                      className="focus-ring w-fit text-[11px] text-primary underline underline-offset-2"
                      disabled={working}
                      onClick={() => setShowSamplePreviews(open => !open)}
                      type="button"
                    >
                      {showSamplePreviews ? COPY.hideSamplePreviews : COPY.reviewSamplePreviews}
                    </button>
                    {showSamplePreviews && samplePreviews ? (
                      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-teach-step-sample-previews="true">
                        {samplePreviews.map(preview => {
                          const title = sampleExamples.find(item => item.documentRefId === preview.photoId)?.title ?? preview.photoId;
                          return (
                            <li className="grid min-w-0 gap-1 text-[11px] text-primary" key={preview.photoId}>
                              <img
                                alt={COPY.previewAlt(title, preview.width, preview.height)}
                                className="aspect-square w-full rounded bg-inset object-contain shadow-[inset_0_0_0_1px_var(--hairline)]"
                                src={preview.dataUrl}
                              />
                              <span className="truncate" title={title}>{title}</span>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  className={PRIMARY}
                  data-teach-step-submit="true"
                  disabled={!canSubmit}
                  onClick={() => void startAuthoring()}
                  type="button"
                >
                  {shareThumbnails ? COPY.teachStepConfirmWithPreviews : COPY.teachStepConfirm}
                </button>
                <button className={GHOST} disabled={working} onClick={onCancel} type="button">
                  {COPY.cancel}
                </button>
                {!shareConfirmed && diagnostics?.ready && canReserve ? (
                  <span className="text-[11px] text-secondary">{COPY.consentRequiredHint}</span>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** Teaching a step needs the local image engine, which only agentic builds can connect. */
export function ProjectMethodTeachStep(props: ProjectMethodTeachStepProps) {
  if (!__AGENTIC_PROVIDERS__) return null;
  return <ProjectMethodTeachStepBody {...props} />;
}

export default ProjectMethodTeachStep;
