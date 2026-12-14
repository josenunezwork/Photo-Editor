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
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ImageOff } from 'lucide-react';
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
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { ProjectEngineStatusLazy } from '@/ui/projects/ProjectEngineStatusLazy';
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
import { BUTTON, PRIMARY, SECTION, TOGGLE } from './projectMethodsStyles';
import { downscaleRgba, RgbaView, type RgbaPixels } from './RgbaView';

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

export interface ProjectMethodTeachStepProps {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly group?: ProjectMethodNeedCheckGroup;
  readonly editingStep?: GeneralImageMethodCapabilityBinding;
  readonly readyPhotoIds: readonly string[];
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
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
      className={`relative flex h-24 w-full select-none items-center justify-center overflow-hidden rounded border border-border bg-input ${canDrawBox ? 'cursor-crosshair' : ''}`}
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
          className="pointer-events-none absolute border-2 border-[#ff7a50] bg-[#ff7a50]/25"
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
        subjectEvidence,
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
    <p className="text-[11px] text-primary" data-teach-step-blocker={diagnostics?.blocker ?? undefined} role="status">
      {blockerText}
    </p>
  ) : null;

  const progressText = progress?.phase === 'writing'
    ? COPY.writingCall(progress.attempt, progress.maxAttempts)
    : progress?.phase === 'checking-samples'
      ? COPY.checkingSamples(progress.count)
      : progress?.phase === 'checking-held-out'
        ? COPY.checkingHeldOut(progress.count)
        : null;

  const renderReplacementPicker = (example: TeachStepPhotoExample) => (
    <div className="grid min-w-0 gap-2 rounded border border-border bg-panel-raised p-2.5"
      data-teach-step-replacement-picker="true" id={replacementPickerId} ref={replacementPickerRef}>
      <fieldset className="min-w-0" disabled={editingLocked}>
        <legend className="mb-2 text-[12px] font-medium text-primary">{COPY.replacementPhotoLabel}</legend>
        <input
          aria-label={COPY.filterReplacementPhotos}
          className="focus-ring mb-1 h-8 w-full max-w-72 rounded border border-border bg-input px-2 text-[12px] text-primary"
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
          <div className="grid max-h-52 grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-1.5 overflow-y-auto overscroll-contain p-1">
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
                <span className="grid h-full cursor-pointer content-start gap-1 rounded border border-border bg-panel p-1 text-[11px] text-primary hover:bg-hover peer-checked:border-accent peer-checked:bg-accent-surface peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:cursor-default">
                  <LibraryThumbnailImage
                    alt=""
                    className="max-h-full max-w-full object-contain"
                    fallback={<ImageOff aria-hidden="true" className="h-4 w-4 text-secondary" />}
                    value={photo.thumbnail}
                    wrapperClassName="flex h-16 items-center justify-center overflow-hidden rounded bg-input"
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
      <div className="flex flex-wrap gap-1">
        <button className={PRIMARY} disabled={editingLocked || !replacementId} onClick={() => void replaceExample(example)} type="button">
          {COPY.replaceInSplit(example.split)}
        </button>
        <button className={BUTTON} disabled={editingLocked} onClick={() => closeReplacement(example.documentRefId)} type="button">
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
    return (
      <li
        className="grid min-w-0 grid-cols-1 content-start gap-2 overflow-hidden rounded border border-border bg-panel-raised p-2.5"
        data-teach-step-example={example.documentRefId}
        data-teach-step-split={example.split}
        key={example.documentRefId}
      >
        <span className="min-w-0 truncate text-[11px] font-medium text-primary" title={example.title}>{example.title}</span>
        <ExampleThumbnail
          disabled={editingLocked}
          example={example}
          kind={kind}
          onBoxChange={box => updateExample(example, item => ({ ...item, box }))}
          source={source}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            aria-pressed={example.positive}
            className={TOGGLE}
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
            {kind === 'verdict' ? COPY.labelHold : kind === 'exclusion-mask' ? COPY.labelHasMark : COPY.labelHasProduct}
          </button>
          <button
            aria-pressed={!example.positive}
            className={TOGGLE}
            disabled={editingLocked}
            onClick={() => updateExample(example, item => ({ ...item, positive: false, box: null }))}
            type="button"
          >
            {kind === 'verdict' ? COPY.labelPass : kind === 'exclusion-mask' ? COPY.labelNoMark : COPY.labelNoProduct}
          </button>
        </div>
        {kind === 'verdict' && example.positive ? (
          <label className="grid min-w-0 gap-0.5 text-[11px] text-secondary">
            <span>{COPY.verdictReasonLabel}</span>
            <select
              className="focus-ring h-7 w-full min-w-0 rounded border border-border bg-input px-1.5 text-[11px] text-primary"
              disabled={editingLocked}
              onChange={event => {
                const raw = event.currentTarget.value;
                const code = raw ? Number(raw) : null;
                updateExample(example, item => ({ ...item, verdictReasonCode: code }));
              }}
              value={example.verdictReasonCode ?? ''}
            >
              <option value="">{COPY.verdictReasonPlaceholder}</option>
              {VERDICT_REASON_OPTIONS.map(option => (
                <option key={option.code} value={option.code}>{option.label}</option>
              ))}
            </select>
          </label>
        ) : null}
        {kind !== 'verdict' && example.positive ? (
          <div className="grid gap-1 text-[11px] text-secondary">
            {example.box ? (
              <div className="flex items-center justify-between gap-1">
                <span>{COPY.boxSummary(example.box.x, example.box.y, example.box.width, example.box.height)}</span>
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
        <div className="flex flex-wrap gap-1">
          <button
            aria-controls={replacing ? replacementPickerId : undefined}
            aria-expanded={replacing}
            aria-label={COPY.replacePhotoLabel(example.title)}
            className={`${BUTTON} px-2 text-[11px]`}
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
            className={`${BUTTON} px-2 text-[11px]`}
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
    <section aria-labelledby="project-methods-teach-step-title" className={SECTION} data-project-method-teach-step="true">
      <div className="grid gap-1">
        <h3 className="text-[13px] font-semibold text-primary" id="project-methods-teach-step-title" ref={titleRef} tabIndex={-1}>{editingStep ? COPY.editTitle : COPY.title}</h3>
        <p className="text-[12px] text-secondary">{editingStep ? COPY.editIntro : COPY.intro}</p>
        {fixGroup && !editingStep ? <p className="text-[12px] text-primary" data-teach-step-from-fixes="true">{COPY.fixesStartedNotice(fixGroup.rows.length)}</p> : null}
        {!editingStep && !outcome && !progress ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {onChangeLookSettings ? (
              <button className={BUTTON} data-teach-step-look-settings="true" disabled={editingLocked}
                onClick={onChangeLookSettings} type="button">{COPY.changeLogoOrMargin}</button>
            ) : null}
            <p className="text-[11px] text-secondary">{COPY.letteringHelp}</p>
          </div>
        ) : null}
      </div>
      {!outcome && !progress ? (
        <div className="grid gap-1.5 rounded border border-border bg-panel-raised p-3" data-project-method-teach-engine="true">
          <p className="text-[12px] font-semibold text-primary">{COPY.engineCardTitle}</p>
          {engineReady ? (
            <p className="text-[11px] text-secondary" role="status">{COPY.engineReady}</p>
          ) : (
            <>
              <p className="text-[11px] text-secondary">{COPY.engineRequired}</p>
              {!engineOverride ? <ProjectEngineStatusLazy /> : null}
              {checkingEngine ? (
                <p className="text-[11px] text-secondary" role="status">{COPY.engineChecking}</p>
              ) : engineOverride || connection.phase === 'connected' ? (
                <div className="grid gap-1.5">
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
          className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-panel-raised p-3"
          data-project-method-teach-step-progress="true"
        >
          <p className="text-[12px] font-medium text-primary" role="status">{progressText}</p>
          <button className={BUTTON} onClick={stopAuthoring} type="button">{COPY.stop}</button>
        </div>
      ) : null}

      {/* Stage 4a: Proven review */}
      {outcome?.status === 'proven' ? (
        <div className="grid gap-3 rounded border border-border bg-panel-raised p-3" data-project-method-teach-step-proven="true">
          <div className="grid gap-1">
            <h4 className="text-[13px] font-semibold text-primary">{COPY.provenTitle}</h4>
            <p className="text-[12px] text-secondary" role="status">
              {COPY.provenSummary(sampleExamples.length, heldOutExamples.length, outcome.spend)}
            </p>
          </div>
          {kind !== 'verdict' && provenMaskOverlays.size > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div aria-label={COPY.provenPreviewViewLabel} className="flex items-center gap-1" role="group">
                <button
                  aria-pressed={provenPreviewMode === 'original'}
                  className={TOGGLE}
                  onClick={() => setProvenPreviewMode('original')}
                  type="button"
                >
                  {COPY.viewOriginal}
                </button>
                <button
                  aria-pressed={provenPreviewMode === 'mask'}
                  className={TOGGLE}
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
                <li className="grid gap-1 rounded border border-border bg-panel p-2" key={example.documentRefId}>
                  <span className="truncate text-[11px] font-medium text-primary" title={example.title}>{example.title}</span>
                  {displayPixels ? (
                    <div className="flex h-24 items-center justify-center overflow-hidden rounded bg-input">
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
              className={`${PRIMARY} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
              data-project-method-teach-step-save="true"
              onClick={() => { if (!saving) void handleSaveProven(); }}
              type="button"
            >
              {COPY.teachStepSaveToLook}
            </button>
            <button
              aria-disabled={saving || undefined}
              className={`${BUTTON} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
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
        <div className="grid gap-2 rounded border border-border bg-panel-raised p-3" data-project-method-teach-step-unproven="true">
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
            <button className={BUTTON} onClick={onCancel} type="button">{COPY.cancel}</button>
          </div>
        </div>
      ) : null}

      {/* Stages 1 & 2: Describe, label examples ($0), and explicit sharing/spend card */}
      {!outcome ? (
        <>
          <fieldset className="grid gap-1.5">
            <legend className="text-[12px] font-medium text-primary">{COPY.kindHeading}</legend>
            <div className="flex flex-wrap gap-3 text-[12px] text-primary">
              {(['verdict', 'exclusion-mask', 'subject-mask'] as const).map(option => (
                <label className="flex cursor-pointer items-center gap-1.5" key={option}>
                  <input
                    checked={kind === option}
                    disabled={working}
                    name="teach-step-kind"
                    onChange={() => { setConsentedRecipient(null); setKind(option); }}
                    type="radio"
                  />
                  <span>{COPY.kindOptions[option]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-[12px] text-primary">
              <span className="font-medium">{COPY.stepNameLabel}</span>
              <input
                className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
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
                className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
                disabled={working}
                maxLength={160}
                onChange={event => { setConsentedRecipient(null); setSentence(event.currentTarget.value); }}
                placeholder={COPY.sentencePlaceholder}
                value={sentence}
              />
            </label>
          </div>

          {needsReplaceChoice ? (
            <fieldset className="grid gap-1 rounded border border-border bg-panel p-2.5 text-[12px] text-primary">
              <legend className="font-medium">{COPY.replaceStepHeading}</legend>
              {existingCapabilities.map(cap => (
                <label className="flex cursor-pointer items-center gap-1.5" key={cap.capabilityId}>
                  <input
                    checked={replaceCapabilityId === cap.capabilityId}
                    disabled={working}
                    name="teach-step-replace"
                    onChange={() => setReplaceCapabilityId(cap.capabilityId)}
                    type="radio"
                  />
                  <span>{cap.name}</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {loadingExamples ? (
            <p className="text-[12px] text-secondary" role="status">{COPY.loadingExamples}</p>
          ) : loadError ? (
            <p className="text-[12px] text-primary" role="status">{loadError}</p>
          ) : (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-[12px] font-semibold text-primary">{COPY.samplesHeading(sampleExamples.length)}</h4>
                  <span className="text-[11px] text-secondary">{COPY.samplesHelp}</span>
                </div>
                {blockerSplit === 'sample' ? blockerNote : null}
                <ul className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
                  {sampleExamples.map(renderExampleCard)}
                </ul>
                {replacementExample?.split === 'sample' ? renderReplacementPicker(replacementExample) : null}
              </div>
              <div className="grid gap-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-[12px] font-semibold text-primary">{COPY.heldOutHeading(heldOutExamples.length)}</h4>
                  <span className="text-[11px] text-secondary">{COPY.heldOutHelp}</span>
                </div>
                {blockerSplit === 'heldOut' ? blockerNote : null}
                <ul className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
                  {heldOutExamples.map(renderExampleCard)}
                </ul>
                {replacementExample?.split === 'heldOut' ? renderReplacementPicker(replacementExample) : null}
              </div>

              {diagnostics?.cornerLogoNudge ? (
                <p className="rounded border border-border bg-panel p-2 text-[11px] text-primary" data-teach-step-corner-logo-nudge="true" role="status">
                  {COPY.cornerLogoNudge}
                </p>
              ) : null}
              {blockerSplit === null ? blockerNote : null}
              {diagnostics?.ready ? (
                <p className="text-[11px] text-secondary" data-teach-step-readiness="ready">
                  {COPY.readinessDistinctOk(diagnostics.distinctHeldOut)}
                </p>
              ) : null}
            </div>
          )}

          {/* Stage 2: Explicit sharing & spending choice card */}
          {engineReady ? (
            <div
              className="grid content-start gap-2 rounded border border-border bg-panel-raised p-3"
              data-project-method-teach-step-consent="true"
            >
              <p className="text-[12px] font-semibold text-primary">{COPY.sharingCardTitle}</p>

              <p className="text-[11px] text-secondary" data-teach-step-recipient={actualRecipient ?? undefined}>
                {recipientName ? COPY.recipientDisclosure(recipientName) : COPY.recipientUnknown}
              </p>
              <p className="text-[11px] font-medium text-primary" data-teach-step-held-out-guarantee="true">
                {COPY.teachStepHeldOutNeverSent}
              </p>
              <p className="text-[11px] text-primary" data-teach-step-spend-limit="true">
                {subscriptionCli
                  ? COPY.spendingCapSubscription(capMicros, maxCallsWithinCap)
                  : COPY.spendingCapPaid(capMicros, engineCapMicros, maxCallsWithinCap)}
              </p>
              {!canReserve ? (
                <p className="text-[11px] text-primary" role="status">{COPY.noBudget(minReserveMicros)}</p>
                  ) : null}

              {/* Explicit share confirmation checkbox (UNCHECKED by default) */}
              <label className="flex cursor-pointer items-start gap-2 text-[12px] text-primary">
                <input
                  checked={shareConfirmed}
                  data-teach-step-share-checkbox="true"
                  disabled={working || !canReserve}
                  onChange={event => setConsentedRecipient(event.currentTarget.checked ? actualRecipient : null)}
                  type="checkbox"
                />
                <span>{recipientName ? COPY.shareConsentLabel(recipientName) : COPY.recipientUnknown}</span>
              </label>

              {/* Opt-in sample previews checkbox (UNCHECKED by default — ADR 0161) */}
              <div className="grid gap-1.5">
                <label className="flex cursor-pointer items-start gap-2 text-[12px] text-secondary">
                  <input
                    checked={shareThumbnails}
                    data-teach-step-previews-checkbox="true"
                    disabled={working}
                    onChange={event => {
                      const checked = event.currentTarget.checked;
                      setPreviewRecipient(checked ? actualRecipient : null);
                      if (!checked) setShowSamplePreviews(false);
                    }}
                    type="checkbox"
                  />
                  <span>{COPY.teachStepShareSamplesLabel(sampleExamples.length)}</span>
                </label>
                {shareThumbnails ? (
                  <div className="grid gap-2 pl-5">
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
                                className="aspect-square w-full rounded border border-border bg-input object-contain"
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
                <button className={BUTTON} disabled={working} onClick={onCancel} type="button">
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
