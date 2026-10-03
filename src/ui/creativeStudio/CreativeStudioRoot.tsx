import { ArrowLeft, Check, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from 'react';

import {
  offerCreativeStudioSelectionToAgentRunV1,
  type CreativeStudioAgentRunHandoffResultV1,
} from '@/automationRuntime/creativeStudioAgentRunHandoff';
import type { CreativeStudioReviewPresentationV1, CreativeStudioSelectedIntentV1 } from '@/automationRuntime/creativeStudioArtifactController';
import { denseList } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { BrandPolicyV1, StudioDigest, StudioReferenceRoleV1 } from '@/lib/automation/studio/contracts';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives';

import { studioExitCopy, studioStageCopy } from './creativeStudioCopy';

type Stage = 'brief' | 'references' | 'directions' | 'refine' | 'deliver';
type Reference = Readonly<{
  id: string;
  name: string;
  type: 'image/png' | 'image/jpeg' | 'image/webp';
  url: string;
  digest: StudioDigest;
  role: StudioReferenceRoleV1;
  summary: string;
  width: number;
  height: number;
  byteLength: number;
}>;
type ReferenceFailure = 'unsupported-type' | 'signature-mismatch' | 'decode-failed' | 'too-large' | 'dimensions' | 'read-failed';
type ReferenceValidation = Readonly<Omit<Reference, 'id' | 'role'> & { ok: true }> | Readonly<{ ok: false; reason: ReferenceFailure }>;
type GenerationState = 'idle' | 'generating' | 'ready' | 'approving' | 'approved' | 'publishing' | 'error';

const MAX_REFERENCE_BYTES = 8 * 1024 * 1024;
const MAX_REFERENCE_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_REFERENCE_EDGE = 2_048;
const MAX_REFERENCES = 24;

const stages: ReadonlyArray<Readonly<{ id: Stage; label: string }>> = [
  { id: 'brief', label: 'Brief' }, { id: 'references', label: 'References' }, { id: 'directions', label: 'Directions' }, { id: 'refine', label: 'Review & Approve' }, { id: 'deliver', label: 'Delivery' },
];
const referenceRoles: ReadonlyArray<Readonly<{ id: StudioReferenceRoleV1; label: string }>> = [
  { id: 'mood', label: 'Mood' }, { id: 'composition', label: 'Composition' }, { id: 'typography', label: 'Typography' }, { id: 'palette', label: 'Palette' }, { id: 'image-treatment', label: 'Image Treatment' }, { id: 'avoid', label: 'Avoid' },
];

const fingerprint = (objective: string, audience: string, deliverable: string, supportingCopy: string, references: readonly Reference[], brandPolicy: BrandPolicyV1 | null): string => JSON.stringify([
  objective, audience, deliverable, supportingCopy,
  references.map((item) => [item.digest, item.role, item.summary, item.width, item.height]),
  brandPolicy === null ? null : [brandPolicy.allowedColors, brandPolicy.allowedFontFamilies],
]);

/** What the Brief stage makes of the two optional brand fields. */
interface StudioBrandDraftV1 {
  readonly policy: BrandPolicyV1 | null;
  readonly error: string | null;
}

/**
 * Build a brand policy from what the operator typed, or refuse with a reason.
 *
 * The Brief used to hard-code `brandPolicy: null`, so every candidate resolved
 * its brand tokens through the shipped system fallback and no operator could
 * express a brand at all. That also left the evidence pack's font check with
 * nothing to measure against.
 *
 * Two rules here are refusals rather than repairs, which is this program's
 * standing discipline:
 *
 * - A colour that is not six-digit hex is REPORTED, not dropped. Silently
 *   discarding "#12345" would hand back a brand the operator did not describe.
 * - A brand must carry at least two colours. The V1 grammar addresses them as
 *   `brand-primary` and `brand-secondary` and reads them positionally, so a
 *   one-colour brand leaves the second slot unresolvable and candidate
 *   preparation fails. Saying so up front beats a generation that dies later.
 */
export function buildStudioBrandPolicy(colorsRaw: string, fontRaw: string): StudioBrandDraftV1 {
  const colors = colorsRaw.split(',').map((value) => value.trim().toLowerCase()).filter((value) => value.length > 0);
  const font = fontRaw.trim();
  if (colors.length === 0 && font.length === 0) return { policy: null, error: null };

  const malformed = colors.filter((value) => !/^#[0-9a-f]{6}$/u.test(value));
  if (malformed.length > 0) {
    return { policy: null, error: `Brand colours must be six-digit hex, like #1a2b3c. Not recognised: ${malformed.join(', ')}` };
  }
  if (colors.length < 2) {
    return { policy: null, error: 'A brand needs at least two colours: the layouts address a primary and a secondary.' };
  }
  if (colors.length > 8) return { policy: null, error: 'A brand carries at most eight colours.' };
  if (font.length > 256) return { policy: null, error: 'A font family name is at most 256 characters.' };

  return {
    policy: {
      version: 'creative-studio-v1', kind: 'brand-policy',
      summary: 'Brand supplied in the Brief',
      allowedColors: colors,
      allowedFontFamilies: font.length > 0 ? [font] : [],
      rules: [],
    },
    error: null,
  };
}

function focusableDescendants(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(isActuallyVisibleFocusable);
}

function isActuallyVisibleFocusable(element: HTMLElement): boolean {
  if (element.closest('[aria-hidden=true], [inert], [hidden]')) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
}

function reviewFailureCopy(code: string): string {
  if (code === 'studio-render-recovery-required') return 'Creative Studio could not verify temporary preview cleanup. No document changes were made. Wait for a new canvas generation or reload GIMPshop Web before generating previews again.';
  if (code === 'source-unavailable') return 'Open or create a document before generating local previews.';
  if (code === 'source-stale') return 'The document changed while these previews were being prepared. Generate them again.';
  if (code === 'invalid-input') return 'Review the brief and reference details before generating local previews.';
  return 'Local previews could not be prepared. No document changes were made. Try again.';
}

function publicationFailureCopy(code: string, intentRetained: boolean): string {
  if (code === 'cancelled') return 'Creation was cancelled before it started. This exact approval is still ready.';
  if (code === 'execution-gate-unavailable') return 'Cross-tab coordination is unavailable. This approval is still ready; try again after browser coordination is restored.';
  if (code === 'tab-capacity-exceeded') return intentRetained
    ? 'Close an inactive document tab without switching, then try again. This exact approval remains ready only while the source tab stays active and unchanged.'
    : 'Tab capacity changed after preparation, so this approval expired. Save and close a tab, then generate and approve fresh previews.';
  if (code === 'memory-capacity-exceeded') return 'This approval was consumed before the live-session memory limit was reached. Save and close a document, then generate and approve fresh previews.';
  if (code === 'source-stale') return 'The source document changed. Generate and approve fresh local previews before creating a document.';
  if (code === 'recovery-required') return 'Creative Studio could not verify a safe publication rollback. Editing remains blocked until GIMPshop Web is reloaded.';
  return 'The editable document could not be created. No Studio result was saved or uploaded; generate and approve fresh previews before trying again.';
}

/**
 * Delivery-stage copy for the Agent Run *draft* offer. Every branch says what
 * did or did not happen; none of them implies that anything started running.
 */
function agentRunDraftCopy(result: CreativeStudioAgentRunHandoffResultV1): string {
  if (result.code === 'draft-published') return 'Agent Run opened with this direction drafted as its goal. Nothing has started — read the goal there and start it yourself.';
  if (result.code === 'draft-published-open-failed') return 'This direction is waiting in the Agent Run goal box, but Agent Run could not be opened. Open it to read the goal. Nothing has started.';
  if (result.code === 'brief-queued') return `Agent Run is busy, so this direction is waiting in its brief inbox as position ${result.position}. It starts nothing; open Agent Run when you are ready.`;
  if (result.code === 'resume-required') return 'Agent Run already holds an unsent goal or a live run. Finish or clear it there, then offer this direction again.';
  if (result.code === 'source-stale') return 'The document changed. Generate and approve fresh local previews before drafting an Agent Run goal.';
  if (result.code === 'evidence-missing') return 'This approval could no longer be verified, so nothing was drafted. Generate and approve fresh local previews.';
  return 'Creative Studio will not forward this brief as a goal: it contains a file name, path, identifier, or similar detail. Nothing was drafted.';
}

/**
 * Local review workspace with one explicit human-only editable-document publication gesture.
 *
 * `agentRunsEnabled` defaults to the `__AGENT_RUNS__` build flag. An Agent-disabled
 * build (`GIMPSHOP_AGENT_RUNS=0`) keeps the whole Studio — CP3 §12 forbids deleting
 * a Studio workflow behind an Agent-gated host — but drops the Delivery stage's
 * Agent Run draft offer and the paragraph that explains it, because there is no
 * Agent Run workspace for that goal to be read in. The prop exists so both flag
 * values are testable; production passes nothing and takes the define.
 */
export function CreativeStudioRoot({ active, agentRunsEnabled = __AGENT_RUNS__, focusRequest, onClose, onPause, onPublished }: { active: boolean; agentRunsEnabled?: boolean; focusRequest: number; onClose: () => void; onPause?: () => void; onPublished?: () => void }) {
  const actions = useCanvasActions();
  const [stage, setStage] = useState<Stage>('brief');
  const [objective, setObjective] = useState('');
  const [audience, setAudience] = useState('');
  const [deliverable, setDeliverable] = useState('');
  const [supportingCopy, setSupportingCopy] = useState('');
  const [brandColors, setBrandColors] = useState('');
  const [brandFont, setBrandFont] = useState('');
  const [references, setReferences] = useState<Reference[]>([]);
  const [artifactReview, setArtifactReview] = useState<CreativeStudioReviewPresentationV1 | null>(null);
  const [selectedCandidateDigest, setSelectedCandidateDigest] = useState<StudioDigest | null>(null);
  const [presentedPreviews, setPresentedPreviews] = useState<ReadonlySet<StudioDigest>>(new Set());
  const [presentedEvidence, setPresentedEvidence] = useState<ReadonlySet<StudioDigest>>(new Set());
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [approvedCandidateDigest, setApprovedCandidateDigest] = useState<StudioDigest | null>(null);
  const [publicationRetainedFailure, setPublicationRetainedFailure] = useState(false);
  const [publicationCancelRequested, setPublicationCancelRequested] = useState(false);
  const [agentRunDraftPending, setAgentRunDraftPending] = useState(false);
  const [generationState, setGenerationState] = useState<GenerationState>('idle');
  const [recoveryBlockedGeneration, setRecoveryBlockedGeneration] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [review, setReview] = useState<Reference | null>(null);
  const [exitConfirmationOpen, setExitConfirmationOpen] = useState(false);
  const [referenceAdmissionPending, setReferenceAdmissionPending] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const reviewTriggerRef = useRef<HTMLElement | null>(null);
  const priorReferences = useRef<Reference[]>([]);
  const artifactReviewRef = useRef<CreativeStudioReviewPresentationV1 | null>(null);
  const generatedFingerprintRef = useRef<string | null>(null);
  const selectedIntentRef = useRef<CreativeStudioSelectedIntentV1 | null>(null);
  const publicationInFlightRef = useRef(false);
  const publicationAbortRef = useRef<AbortController | null>(null);
  const preserveReviewOnHideRef = useRef(false);
  const cancelPublicationRef = useRef<HTMLButtonElement>(null);
  const createPublicationRef = useRef<HTMLButtonElement>(null);
  const publicationStatusRef = useRef<HTMLParagraphElement>(null);
  const keepReviewingRef = useRef<HTMLButtonElement>(null);
  const generationRunRef = useRef(0);
  const draftRunRef = useRef(0);
  const activeRef = useRef(active);
  const abortRef = useRef<AbortController | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  activeRef.current = active;
  const selectedCandidate = artifactReview?.candidates.find((candidate) => candidate.candidateDigest === selectedCandidateDigest) ?? null;
  const approved = approvedCandidateDigest !== null && approvedCandidateDigest === selectedCandidateDigest;
  const brand = buildStudioBrandPolicy(brandColors, brandFont);
  const inputFingerprint = fingerprint(objective, audience, deliverable, supportingCopy, references, brand.policy);
  const briefReady = [objective, audience, deliverable, supportingCopy].every((value) => value.trim().length > 0)
    && brand.error === null;
  const canContinue = stage === 'brief' ? briefReady
    : stage === 'references' ? !referenceAdmissionPending && briefReady
    : stage === 'directions' ? selectedCandidate !== null && presentedPreviews.has(selectedCandidate.candidateDigest)
      : stage === 'refine' ? approved
        : true;

  const stageBlocker = (target: Stage): string | null => {
    if (target === 'brief' || target === 'references') return null;
    if (!briefReady) return brand.error ?? studioStageCopy.completeBrief;
    if (referenceAdmissionPending) return studioStageCopy.waitForReferences;
    if (target === 'directions') return null;
    if (!artifactReview) return studioStageCopy.generatePreviews;
    if (target === 'refine' && (!selectedCandidate || !presentedPreviews.has(selectedCandidate.candidateDigest))) return studioStageCopy.selectPreview;
    if (target === 'deliver' && !approved) return studioStageCopy.approvePreview;
    return null;
  };
  const stageBlockerDescriptionId = (target: Stage, blocker: string | null): string | undefined => {
    if (!blocker) return undefined;
    if (!briefReady) return briefBlockerDescriptionId;
    if (referenceAdmissionPending && stage === 'references') return 'creative-studio-reference-admission-status';
    return `creative-studio-stage-blocker-${target}`;
  };

  const retireReview = useCallback((message: string | null = null): void => {
    draftRunRef.current += 1;
    const current = artifactReviewRef.current;
    artifactReviewRef.current = null;
    generatedFingerprintRef.current = null;
    setArtifactReview(null);
    setSelectedCandidateDigest(null);
    setPresentedPreviews(new Set());
    setPresentedEvidence(new Set());
    setEvidenceOpen(false);
    setApprovedCandidateDigest(null);
    selectedIntentRef.current = null;
    publicationInFlightRef.current = false;
    publicationAbortRef.current?.abort();
    publicationAbortRef.current = null;
    preserveReviewOnHideRef.current = false;
    setPublicationRetainedFailure(false);
    setPublicationCancelRequested(false);
    setAgentRunDraftPending(false);
    if (message) { setGenerationState('error'); setStatus(message); }
    else { setGenerationState('idle'); setStatus(null); }
    if (current && actions) void actions.releaseCreativeStudioReview(current.handle);
  }, [actions]);

  const cancelCurrentReview = useCallback((message: string | null = null): void => {
    generationRunRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    retireReview(message);
  }, [retireReview]);

  useEffect(() => { if (active) titleRef.current?.focus({ preventScroll: true }); }, [active, focusRequest, stage]);
  useEffect(() => {
    if (recoveryBlockedGeneration !== null && actions?.creativeStudioRendererGeneration !== recoveryBlockedGeneration) setRecoveryBlockedGeneration(null);
  }, [actions?.creativeStudioRendererGeneration, recoveryBlockedGeneration]);
  // Defence in depth, deliberately kept after the root fix.
  //
  // The root cause lives in the opener: a surface that unmounts *after* this
  // workspace restores focus to a trigger inside the chrome this workspace just
  // made `inert`; the restore falls through to the viewport and focus collapses
  // to <body>, stranding keyboard and screen-reader users outside every surface.
  // The Window menu's own item now opts out of that restore via the Dropdown
  // primitive's `managesFocusOnClose` (see `src/ui/primitives/Dropdown.tsx`).
  //
  // This net stays because the opener is not always that menu: `openCreativeStudio`
  // is callable from the chrome button, the panel dock, the command palette, and
  // automation, and every Radix primitive with focus restoration (Dialog, Popover,
  // Select) can reproduce the same shape. Reclaiming focus lost to nothing, from
  // an element outside this workspace, is cheap, is a no-op whenever the opener
  // behaves, and does not depend on future callers remembering the flag.
  useEffect(() => {
    if (!active) return undefined;
    const reclaimLostFocus = (event: FocusEvent): void => {
      if (event.relatedTarget !== null) return;
      const root = sectionRef.current;
      if (!root) return;
      const from = event.target;
      if (from instanceof Node && root.contains(from)) return;
      titleRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('focusout', reclaimLostFocus, true);
    return () => document.removeEventListener('focusout', reclaimLostFocus, true);
  }, [active]);
  useEffect(() => {
    const live = new Set(references.map((item) => item.id));
    for (const reference of priorReferences.current) if (!live.has(reference.id)) URL.revokeObjectURL(reference.url);
    priorReferences.current = references;
  }, [references]);
  useEffect(() => {
    if (artifactReviewRef.current && generatedFingerprintRef.current !== inputFingerprint) {
      cancelCurrentReview('The brief or reference details changed. Generate fresh local previews before approval.');
    }
  }, [cancelCurrentReview, inputFingerprint]);
  useEffect(() => {
    if (active) { preserveReviewOnHideRef.current = false; return; }
    if (preserveReviewOnHideRef.current) return;
    if (artifactReviewRef.current || abortRef.current) cancelCurrentReview();
  }, [active, cancelCurrentReview]);
  useEffect(() => {
    if (generationState !== 'publishing' || publicationCancelRequested) return;
    cancelPublicationRef.current?.focus({ preventScroll: true });
  }, [generationState, publicationCancelRequested]);
  useEffect(() => () => {
    abortRef.current?.abort();
    publicationAbortRef.current?.abort();
    const current = artifactReviewRef.current;
    if (current) void actionsRef.current?.releaseCreativeStudioReview(current.handle);
    for (const reference of priorReferences.current) URL.revokeObjectURL(reference.url);
  }, []);

  const generatePreviews = async (): Promise<void> => {
    if (!actions || !briefReady || recoveryBlockedGeneration === actions.creativeStudioRendererGeneration) { setGenerationState('error'); setStatus(reviewFailureCopy('source-unavailable')); return; }
    generationRunRef.current += 1;
    const run = generationRunRef.current;
    const rendererGeneration = actions.creativeStudioRendererGeneration;
    abortRef.current?.abort();
    retireReview();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerationState('generating');
    setStatus('Generating three local previews…');
    const result = await actions.createCreativeStudioReview({
      brief: {
        version: 'creative-studio-v1', kind: 'creative-studio-brief',
        objective: objective.trim(), audience: audience.trim(), deliverable: deliverable.trim(),
        hierarchy: [supportingCopy.trim()], requiredCopy: [supportingCopy.trim()], constraints: [], acceptanceCriteria: [],
      },
      brandPolicy: brand.policy,
      references: {
        version: 'creative-studio-v1', kind: 'reference-board',
        references: references.map(({ digest, role, summary, width, height }) => ({ digest, role, summary, width, height })),
      },
      signal: controller.signal,
    });
    if (run !== generationRunRef.current || controller.signal.aborted || !active) {
      if (result.code === 'review-ready') void actions.releaseCreativeStudioReview(result.review.handle);
      return;
    }
    abortRef.current = null;
    if (result.code !== 'review-ready') {
      if (result.code === 'studio-render-recovery-required') setRecoveryBlockedGeneration(rendererGeneration);
      setGenerationState('error'); setStatus(reviewFailureCopy(result.code)); return;
    }
    artifactReviewRef.current = result.review;
    generatedFingerprintRef.current = inputFingerprint;
    setArtifactReview(result.review);
    setGenerationState('ready');
    setStatus('Three local previews are ready. Select one exact direction to review.');
  };

  const observePreview = async (candidateDigest: StudioDigest, image: HTMLImageElement): Promise<void> => {
    const current = artifactReviewRef.current;
    if (!actions || !current) return;
    const accepted = await actions.markCreativeStudioPreviewPresented(current.handle, candidateDigest, {
      currentSrc: image.currentSrc,
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
    });
    if (artifactReviewRef.current !== current) return;
    if (!accepted) { cancelCurrentReview('A local preview no longer matches its source. Generate the previews again.'); return; }
    setPresentedPreviews((existing) => new Set(existing).add(candidateDigest));
  };

  const toggleEvidence = async (): Promise<void> => {
    const current = artifactReviewRef.current;
    if (!actions || !current || !selectedCandidate) return;
    if (evidenceOpen) { setEvidenceOpen(false); return; }
    setEvidenceOpen(true);
    if (presentedEvidence.has(selectedCandidate.candidateDigest)) return;
    const accepted = await actions.markCreativeStudioEvidencePresented(current.handle, selectedCandidate.candidateDigest, selectedCandidate.evidence.digest);
    if (artifactReviewRef.current !== current) return;
    if (!accepted) { cancelCurrentReview('The verification record is stale. Generate the previews again.'); return; }
    setPresentedEvidence((existing) => new Set(existing).add(selectedCandidate.candidateDigest));
  };

  const approveSelected = async (): Promise<void> => {
    const current = artifactReviewRef.current;
    if (!actions || !current || !selectedCandidate
      || !presentedPreviews.has(selectedCandidate.candidateDigest)
      || !presentedEvidence.has(selectedCandidate.candidateDigest)) return;
    setGenerationState('approving');
    const result = await actions.approveCreativeStudioReview(current.handle, selectedCandidate.candidateDigest, 'Selected after reviewing the exact local preview and verification details');
    if (artifactReviewRef.current !== current) return;
    if (result.code !== 'selected') { cancelCurrentReview(result.code === 'source-stale' ? reviewFailureCopy('source-stale') : 'This preview could not be approved. Generate it again.'); return; }
    setApprovedCandidateDigest(selectedCandidate.candidateDigest);
    selectedIntentRef.current = result.intent;
    setPublicationRetainedFailure(false);
    setGenerationState('approved');
    setStatus('This exact local preview and its verification record are approved. Creating an editable document remains a separate action.');
  };

  const createEditableDocument = async (): Promise<void> => {
    const intent = selectedIntentRef.current;
    if (!actions || !intent || publicationInFlightRef.current || agentRunDraftPending) return;
    publicationInFlightRef.current = true;
    const publicationAbort = new AbortController();
    publicationAbortRef.current = publicationAbort;
    setPublicationRetainedFailure(false);
    setPublicationCancelRequested(false);
    setGenerationState('publishing');
    setStatus('Creating one new local, unsaved editable document…');
    const result = await actions.publishCreativeStudioSelection(intent, { signal: publicationAbort.signal });
    publicationInFlightRef.current = false;
    publicationAbortRef.current = null;
    if (result.code === 'published') {
      selectedIntentRef.current = null;
      artifactReviewRef.current = null;
      generatedFingerprintRef.current = null;
      setArtifactReview(null);
      setSelectedCandidateDigest(null);
      setApprovedCandidateDigest(null);
      setGenerationState('idle');
      setStatus(null);
      actions.showToast('Creative Studio created a new local, unsaved editable document.', 'success');
      (onPublished ?? onClose)();
      return;
    }
    if (!result.intentRetained) {
      retireReview(publicationFailureCopy(result.code, false));
      window.requestAnimationFrame(() => publicationStatusRef.current?.focus({ preventScroll: true }));
      return;
    }
    setGenerationState('approved');
    setPublicationRetainedFailure(true);
    setPublicationCancelRequested(false);
    setStatus(publicationFailureCopy(result.code, true));
    window.requestAnimationFrame(() => createPublicationRef.current?.focus({ preventScroll: true }));
  };

  const cancelPublicationWait = (): void => {
    if (!publicationInFlightRef.current || publicationCancelRequested) return;
    setPublicationCancelRequested(true);
    setStatus('Cancelling if creation has not started…');
    publicationAbortRef.current?.abort();
  };

  /**
   * Drafts the approved direction as an Agent Run goal. This starts nothing:
   * the handoff writes one goal-composer draft and asks the workspace for
   * focus, and the approval is deliberately not spent — Create Editable
   * Document remains the only gesture that changes a document.
   */
  const draftAgentRunGoal = async (): Promise<void> => {
    const intent = selectedIntentRef.current;
    const review = artifactReviewRef.current;
    if (!intent || !review || agentRunDraftPending || publicationInFlightRef.current) return;
    const draftRun = ++draftRunRef.current;
    setAgentRunDraftPending(true);
    setStatus('Preparing an Agent Run goal draft…');
    let result: CreativeStudioAgentRunHandoffResultV1;
    try { result = await offerCreativeStudioSelectionToAgentRunV1(intent); }
    catch { result = Object.freeze({ code: 'invalid-input' as const }); }
    if (draftRun !== draftRunRef.current || !activeRef.current || artifactReviewRef.current !== review || selectedIntentRef.current !== intent) return;
    setAgentRunDraftPending(false);
    setStatus(agentRunDraftCopy(result));
    if (result.code === 'draft-published') {
      // Creative Studio covers the whole shell and makes the Agent Run column
      // inert, so a drafted goal is unreadable until this workspace yields.
      // This is the shipped "Back to Canvas, Keep Approval" path: the review
      // and the approval both survive, and reopening the Studio resumes here.
      preserveReviewOnHideRef.current = true;
      (onPause ?? onClose)();
      return;
    }
    window.requestAnimationFrame(() => publicationStatusRef.current?.focus({ preventScroll: true }));
  };

  const pauseWithApproval = (): void => {
    if (!publicationRetainedFailure || publicationInFlightRef.current || agentRunDraftPending) return;
    preserveReviewOnHideRef.current = true;
    (onPause ?? onClose)();
  };

  const move = (delta: number): void => {
    const next = stages[stages.findIndex((item) => item.id === stage) + delta]?.id;
    if (next && (delta < 0 || canContinue)) setStage(next);
  };
  const containTab = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Tab' || !active) return;
    const root = sectionRef.current;
    if (!root) return;
    const focusable = focusableDescendants(root);
    const first = focusable[0]; const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus({ preventScroll: true }); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus({ preventScroll: true }); }
  };
  const finishClose = (): void => {
    cancelCurrentReview();
    onClose();
  };
  const requestClose = (): void => {
    if (publicationInFlightRef.current || agentRunDraftPending) return;
    if (artifactReviewRef.current) { setExitConfirmationOpen(true); return; }
    finishClose();
  };
  const discardReviewAndClose = (): void => {
    setExitConfirmationOpen(false);
    finishClose();
  };

  /*
   * Both Brand fields are labelled Optional, yet a malformed or one-colour
   * brand draft clears `briefReady` and disables Continue and the later-stage
   * rail. Describing that state with "Complete all four required Brief fields"
   * names four fields the user has already filled in. `brand.error` is the
   * sentence the code already computed; point at it whenever it exists, and
   * fall back to the four-field requirement only when that is what is missing.
   * R6-H item 9: both paragraphs now live in the always-rendered shell below,
   * not in the Brief body, so this id resolves from every stage. It used to
   * return undefined the moment the user left Brief — which left three greyed
   * rail items describing nothing at all.
   */
  const briefBlockerDescriptionId = brand.error !== null ? 'creative-studio-brand-error'
    : 'creative-studio-brief-requirements';

  let body: ReactNode;
  if (stage === 'brief') body = <div className="grid gap-4 sm:grid-cols-2">
    <label className="block text-[13px] text-secondary sm:col-span-2">What should this image communicate? <span className="text-muted">Required</span><textarea aria-required="true" className="focus-ring mt-2 min-h-32 w-full rounded border border-control bg-input p-3 text-primary" maxLength={512} onChange={(event) => setObjective(event.target.value)} placeholder="Describe the audience, feeling, and non-negotiables" required value={objective} /></label>
    <label className="text-[13px] text-secondary">Audience <span className="text-muted">Required</span><input aria-required="true" className="focus-ring mt-2 min-h-11 w-full rounded border border-control bg-input px-3 text-primary" maxLength={256} onChange={(event) => setAudience(event.target.value)} placeholder="Who should this reach?" required value={audience} /></label>
    <label className="text-[13px] text-secondary">Deliverable <span className="text-muted">Required</span><input aria-required="true" className="focus-ring mt-2 min-h-11 w-full rounded border border-control bg-input px-3 text-primary" maxLength={256} onChange={(event) => setDeliverable(event.target.value)} placeholder="What should be created?" required value={deliverable} /></label>
    <label className="text-[13px] text-secondary sm:col-span-2">Supporting Copy <span className="text-muted">Required</span><input aria-required="true" className="focus-ring mt-2 min-h-11 w-full rounded border border-control bg-input px-3 text-primary" maxLength={256} onChange={(event) => setSupportingCopy(event.target.value)} placeholder="Exact supporting copy for the design" required value={supportingCopy} /></label>
    <label className="text-[13px] text-secondary">Brand Colours <span className="text-muted">Optional</span><input aria-describedby="creative-studio-brand-help" className="focus-ring mt-2 min-h-11 w-full rounded border border-control bg-input px-3 text-primary" maxLength={256} onChange={(event) => setBrandColors(event.target.value)} placeholder="#1a2b3c, #f0f0f2" value={brandColors} /></label>
    <label className="text-[13px] text-secondary">Brand Font Family <span className="text-muted">Optional</span><input aria-describedby="creative-studio-brand-help" className="focus-ring mt-2 min-h-11 w-full rounded border border-control bg-input px-3 text-primary" maxLength={256} onChange={(event) => setBrandFont(event.target.value)} placeholder="Sofia Pro, sans-serif" value={brandFont} /></label>
    <p className="text-[12px] text-secondary sm:col-span-2" id="creative-studio-brand-help">Leave both blank to use the reviewed system palette and type. A brand needs at least two colours, because the layouts address a primary and a secondary. Everything stays on this device.</p>
  </div>;
  else if (stage === 'references') body = <References onAdmissionChange={setReferenceAdmissionPending} references={references} setReferences={setReferences} onReview={(reference, trigger) => { reviewTriggerRef.current = trigger; setReview(reference); }} />;
  else if (stage === 'directions') body = <section aria-busy={generationState === 'generating'}>
    {!artifactReview ? <><p className="text-[13px] text-secondary">Generate three deterministic previews from the current document. Rendering and verification stay on this device.</p><button className="focus-ring mt-4 min-h-11 rounded border border-action-border bg-action px-4 text-[13px] font-medium text-white disabled:opacity-50" disabled={!briefReady || generationState === 'generating' || recoveryBlockedGeneration === actions?.creativeStudioRendererGeneration} onClick={() => void generatePreviews()} type="button">{generationState === 'generating' ? 'Generating Three Local Previews…' : 'Generate Three Local Previews'}</button></> : <fieldset><legend className="mb-3 text-[13px] text-secondary">Choose one exact local preview to review and approve</legend><div className="grid gap-3 lg:grid-cols-3">{artifactReview.candidates.map((candidate) => <label className="focus-within:ring-2 focus-within:ring-accent overflow-hidden rounded border border-border bg-panel-raised" key={candidate.candidateDigest}><img alt={`Local candidate preview: ${candidate.label}`} className="aspect-square w-full bg-canvas object-contain" onError={() => cancelCurrentReview('A local preview could not be displayed. Generate the previews again.')} onLoad={(event) => void observePreview(candidate.candidateDigest, event.currentTarget)} src={candidate.preview.objectUrl} /><span className="block p-4"><input aria-describedby={`creative-direction-rationale-${candidate.candidateDigest}`} aria-label={candidate.label} checked={selectedCandidateDigest === candidate.candidateDigest} className="mr-2" disabled={approvedCandidateDigest !== null} name="creative-direction" onChange={() => { setSelectedCandidateDigest(candidate.candidateDigest); setEvidenceOpen(false); }} type="radio" value={candidate.candidateDigest} /><span className="font-medium text-primary">{candidate.label}</span><span className="mt-2 block text-[12px] text-secondary" id={`creative-direction-rationale-${candidate.candidateDigest}`}>{candidate.rationale}</span></span></label>)}</div></fieldset>}
    {status ? <p className="mt-3 text-[12px] text-secondary" role="status">{status}</p> : null}
  </section>;
  else if (stage === 'refine') body = <section>
    {selectedCandidate ? <><p className="text-[13px] text-secondary">Direction: <strong className="text-primary">{selectedCandidate.label}</strong></p><img alt={`Selected local candidate: ${selectedCandidate.label}`} className="mt-4 max-h-80 w-full rounded border border-border bg-canvas object-contain" src={selectedCandidate.preview.objectUrl} /><button aria-controls="creative-studio-verification-details" aria-expanded={evidenceOpen} className="focus-ring mt-4 min-h-11 rounded border border-control bg-input px-4 text-[13px] text-primary" onClick={() => void toggleEvidence()} type="button">{evidenceOpen ? 'Hide Verification Details' : 'Show Verification Details'}</button>{evidenceOpen ? <EvidenceDetails candidate={selectedCandidate} /> : null}<button className="focus-ring mt-4 min-h-11 rounded border border-action-border bg-action px-4 text-[13px] font-medium text-white disabled:opacity-50" disabled={approved || generationState === 'approving' || !presentedPreviews.has(selectedCandidate.candidateDigest) || !presentedEvidence.has(selectedCandidate.candidateDigest)} onClick={() => void approveSelected()} type="button">{approved ? 'Exact Direction Approved' : generationState === 'approving' ? 'Approving Exact Direction…' : 'Approve Exact Direction'}</button></> : <p className="text-[13px] text-secondary">Select a rendered direction before reviewing and approving it.</p>}
    {status ? <p className="mt-3 text-[12px] text-secondary" role="status">{status}</p> : null}
  </section>;
  else body = <section><p className="text-[13px] text-secondary">{approved ? 'This exact local direction is approved. Creating it is a separate, explicit action.' : 'Approve one exact local preview before reviewing delivery.'}</p><button className="focus-ring mt-4 min-h-11 rounded border border-action-border bg-action px-4 text-[13px] font-medium text-white disabled:opacity-50" disabled={!approved || selectedIntentRef.current === null || generationState === 'publishing' || agentRunDraftPending} onClick={() => void createEditableDocument()} ref={createPublicationRef} type="button">{generationState === 'publishing' ? 'Creating Editable Document…' : 'Create Editable Document'}</button>{generationState === 'publishing' ? <button className="focus-ring mt-3 min-h-11 rounded border border-control bg-input px-4 text-[13px] text-primary disabled:opacity-50" disabled={publicationCancelRequested} onClick={cancelPublicationWait} ref={cancelPublicationRef} type="button">{publicationCancelRequested ? 'Cancelling Wait…' : 'Cancel Waiting'}</button> : null}{publicationRetainedFailure ? <button className="focus-ring mt-3 min-h-11 rounded border border-control bg-input px-4 text-[13px] text-primary disabled:opacity-50" disabled={agentRunDraftPending} onClick={pauseWithApproval} type="button">Back to Canvas, Keep Approval</button> : null}<p className="mt-3 text-[12px] text-secondary">Creates exactly one new local, unsaved editable tab and leaves the source tab unchanged. Nothing is stored, synced, uploaded, or marked recoverable.</p>{agentRunsEnabled ? <><button className="focus-ring mt-4 min-h-11 rounded border border-control bg-input px-4 text-[13px] text-primary disabled:opacity-50" disabled={!approved || selectedIntentRef.current === null || agentRunDraftPending || generationState === 'publishing'} onClick={() => void draftAgentRunGoal()} type="button">{agentRunDraftPending ? 'Drafting Agent Run Goal…' : 'Draft This Direction as an Agent Run Goal'}</button><p className="mt-3 text-[12px] text-secondary">Writes this direction into the Agent Run goal box and opens Agent Run. It starts nothing, uploads nothing, and does not use up this approval — you decide there whether to run anything.</p></> : null}{status ? <p className="mt-3 text-[12px] text-secondary" ref={publicationStatusRef} role="status" tabIndex={-1}>{status}</p> : null}</section>;

  return <section aria-hidden={!active} aria-label="Creative Studio" className={active ? 'fixed inset-0 z-[60] flex min-h-0 flex-col bg-app' : 'hidden'} data-creative-studio-root="true" onKeyDown={containTab} ref={sectionRef}>
    <header className="flex min-h-11 shrink-0 items-center border-b border-strong bg-panel px-2 sm:hidden"><button aria-label="Back to canvas" className="focus-ring min-h-11 min-w-11 rounded text-secondary hover:bg-hover disabled:opacity-50" disabled={generationState === 'publishing' || agentRunDraftPending} onClick={requestClose} type="button"><ArrowLeft className="mx-auto h-4 w-4" /></button><span className="flex-1 text-center text-[13px] font-semibold text-primary">Creative Studio</span><button aria-label="Close Creative Studio" className="focus-ring min-h-11 min-w-11 rounded text-secondary hover:bg-hover disabled:opacity-50" disabled={generationState === 'publishing' || agentRunDraftPending} onClick={requestClose} type="button"><X className="mx-auto h-4 w-4" /></button></header>
    <nav aria-label="Creative Studio stages" className="flex shrink-0 overflow-x-auto border-b border-strong bg-panel px-2 sm:hidden">{stages.map((item) => { const blocker = stageBlocker(item.id); const disabled = generationState === 'publishing' || agentRunDraftPending || blocker !== null; return <button aria-current={stage === item.id ? 'step' : undefined} aria-describedby={disabled ? stageBlockerDescriptionId(item.id, blocker) : undefined} className={(stage === item.id ? 'border-accent text-primary ' : 'border-transparent text-secondary ') + 'focus-ring min-h-11 shrink-0 border-b-2 px-3 text-[12px] disabled:opacity-50'} disabled={disabled} key={item.id} onClick={() => setStage(item.id)} type="button">{item.label}</button>; })}</nav>
    <div className="flex min-h-0 flex-1"><aside className="hidden w-52 shrink-0 flex-col border-r border-strong bg-panel p-3 sm:flex"><div className="mb-5 flex items-center justify-between"><span className="text-[13px] font-semibold text-primary">Creative Studio</span><button aria-label="Close Creative Studio" className="focus-ring min-h-11 min-w-11 rounded hover:bg-hover disabled:opacity-50" disabled={generationState === 'publishing' || agentRunDraftPending} onClick={requestClose} type="button"><X className="mx-auto h-4 w-4" /></button></div><nav aria-label="Creative Studio stages">{stages.map((item) => { const blocker = stageBlocker(item.id); const disabled = generationState === 'publishing' || agentRunDraftPending || blocker !== null; return <button aria-current={stage === item.id ? 'step' : undefined} aria-describedby={disabled ? stageBlockerDescriptionId(item.id, blocker) : undefined} className={(stage === item.id ? 'bg-active text-primary ' : 'text-secondary ') + 'focus-ring mb-1 min-h-11 w-full rounded px-3 text-left text-[13px] disabled:opacity-50'} disabled={disabled} key={item.id} onClick={() => setStage(item.id)} type="button">{item.label}</button>; })}</nav><button className="focus-ring mt-auto min-h-11 rounded px-3 text-left text-[13px] text-secondary hover:bg-hover disabled:opacity-50" disabled={generationState === 'publishing' || agentRunDraftPending} onClick={requestClose} type="button"><ArrowLeft className="mr-2 inline h-4 w-4" />Back to canvas</button></aside><main className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-creative-studio-scroll-owner="true"><div className="mx-auto max-w-5xl p-4 sm:p-8"><h1 aria-live="polite" className="text-xl font-semibold text-primary" ref={titleRef} tabIndex={-1}>{stages.find((item) => item.id === stage)?.label}</h1><p className="mt-2 text-[13px] text-secondary">A local review workspace. It changes the editor only after Create Editable Document; it never uploads.</p>{brand.error !== null ? <p className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary sm:col-span-2" id="creative-studio-brand-error" role="alert">{brand.error}</p> : !briefReady ? <p className="text-[12px] text-secondary sm:col-span-2" id="creative-studio-brief-requirements">{studioStageCopy.completeBrief}</p> : null}{!briefReady || (referenceAdmissionPending && stage === 'references') ? null : stages.map((item) => { const blocker = stageBlocker(item.id); return blocker ? <p className="sr-only" id={`creative-studio-stage-blocker-${item.id}`} key={item.id}>{blocker}</p> : null; })}<div className="mt-6">{body}</div><footer className="mt-8 flex justify-between border-t border-border pt-4"><button className="focus-ring min-h-11 rounded px-4 text-[13px] text-secondary hover:bg-hover" disabled={stage === 'brief' || generationState === 'publishing' || agentRunDraftPending} onClick={() => move(-1)} type="button">Back</button><button aria-describedby={referenceAdmissionPending && stage === 'references' ? 'creative-studio-reference-admission-status' : !briefReady ? briefBlockerDescriptionId : undefined} className="focus-ring min-h-11 rounded border border-action-border bg-action px-4 text-[13px] font-medium text-white disabled:opacity-50" disabled={!canContinue || stage === 'deliver' || generationState === 'publishing' || agentRunDraftPending} onClick={() => move(1)} type="button">Continue</button></footer></div></main></div>
    <ReferenceDialog reference={review} onOpenChange={(open) => { if (!open) { setReview(null); window.requestAnimationFrame(() => reviewTriggerRef.current?.focus({ preventScroll: true })); } }} />
    <Dialog initialFocusRef={keepReviewingRef} onOpenChange={(open) => setExitConfirmationOpen(open)} open={exitConfirmationOpen} overlayClassName="!z-[70]" surfaceClassName="!z-[71]" title={studioExitCopy.title}><p className="text-[13px] text-secondary">{approved ? studioExitCopy.approvalBody : studioExitCopy.previewBody}</p><div className="mt-5 flex flex-wrap justify-end gap-3"><button className="focus-ring min-h-11 rounded border border-control px-4 text-[13px] text-primary" onClick={() => setExitConfirmationOpen(false)} ref={keepReviewingRef} type="button">{studioExitCopy.keepReviewing}</button><button className="focus-ring min-h-11 rounded border border-danger-action bg-danger-action px-4 text-[13px] font-medium text-white hover:bg-danger-action-hover" onClick={discardReviewAndClose} type="button">{approved ? studioExitCopy.discardApproval : studioExitCopy.discardPreviews}</button></div></Dialog>
  </section>;
}

/**
 * Evidence collections arrive as prototype-less dense arrays: `studio/evidence.ts`
 * calls `Object.setPrototypeOf(_, null)` on them as a prototype-pollution defence,
 * so `value.map(...)` is `undefined` and rendering them directly crashed the whole
 * editor into the error boundary. `denseList` copies through the array-like path
 * instead of weakening the evidence record's prototype.
 */
function EvidenceDetails({ candidate }: { candidate: CreativeStudioReviewPresentationV1['candidates'][number] }) {
  const labels: Readonly<Record<string, string>> = { text: 'Text', contrast: 'Contrast', palette: 'Palette', font: 'Font', 'safe-area': 'Safe Area' };
  const statuses: Readonly<Record<string, string>> = { pass: 'Passed', fail: 'Needs Review', warn: 'Warning', unmeasurable: 'Needs Manual Review' };
  return <section aria-label="Verification Details" className="mt-3 rounded border border-accent bg-panel-raised p-3 text-[12px] text-secondary" id="creative-studio-verification-details"><p className="font-medium text-primary">Local verification record</p><p className="mt-1">Bound to source revision {candidate.evidence.sourceRevision}. These records describe the checked captures; they are not additional preview images.</p><ul className="mt-3 space-y-1">{denseList(candidate.evidence.images).map((image) => <li key={`${image.role}-${image.cropOrdinal ?? 'base'}`}><span className="text-primary">{image.role === 'diff' ? 'Difference capture' : `${image.role[0]!.toUpperCase()}${image.role.slice(1)} capture`}</span>: {image.width} × {image.height}, {image.byteLength.toLocaleString()} bytes</li>)}</ul><ul className="mt-3 grid gap-2 sm:grid-cols-2">{denseList(candidate.evidence.qa.classes).map((item) => <li className="rounded border border-border bg-panel p-2" key={item.id}><span className="text-primary">{labels[item.id] ?? item.id}</span><span className="block">{statuses[item.status] ?? item.status}</span></li>)}</ul><p className="mt-3">Read-only and local. This record does not publish, upload, or modify the document.</p></section>;
}

async function validateReference(file: File): Promise<ReferenceValidation> {
  const allowedTypes = new Set<Reference['type']>(['image/png', 'image/jpeg', 'image/webp']);
  if (!allowedTypes.has(file.type as Reference['type'])) return { ok: false, reason: 'unsupported-type' };
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_REFERENCE_BYTES) return { ok: false, reason: 'too-large' };
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await readReferenceBytes(file)); } catch { return { ok: false, reason: 'read-failed' }; }
  const png = bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10;
  const jpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  const signatureMatches = (file.type === 'image/png' && png) || (file.type === 'image/jpeg' && jpeg) || (file.type === 'image/webp' && webp);
  if (!signatureMatches) return { ok: false, reason: 'signature-mismatch' };
  const url = URL.createObjectURL(file);
  try {
    const dimensions = await new Promise<Readonly<{ width: number; height: number }>>((resolve, reject) => { const image = new Image(); image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight }); image.onerror = () => reject(new Error('decode-failed')); image.src = url; });
    if (!Number.isSafeInteger(dimensions.width) || !Number.isSafeInteger(dimensions.height) || dimensions.width < 1 || dimensions.height < 1 || dimensions.width > MAX_REFERENCE_EDGE || dimensions.height > MAX_REFERENCE_EDGE) { URL.revokeObjectURL(url); return { ok: false, reason: 'dimensions' }; }
    return { ok: true, name: file.name, summary: sanitizeReferenceSummary(file.name), type: file.type as Reference['type'], url, digest: await sha256Bytes(bytes, { domain: 'creative-studio-reference-v1' }), width: dimensions.width, height: dimensions.height, byteLength: bytes.byteLength };
  } catch { URL.revokeObjectURL(url); return { ok: false, reason: 'decode-failed' }; }
}

function sanitizeReferenceSummary(name: string): string {
  const leaf = name.replace(/\\/gu, '/').split('/').pop()?.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim() ?? '';
  return (leaf || 'Local reference').slice(0, 256);
}

function readReferenceBytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('reference-read-failed'));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });
}

function referenceFeedback(name: string, reason: ReferenceFailure | 'duplicate' | 'count-limit' | 'total-limit' | 'busy'): string {
  if (reason === 'unsupported-type') return `“${name}” was not added because only PNG, JPEG, and WebP references are supported.`;
  if (reason === 'signature-mismatch') return `“${name}” was not added because its file signature does not match its declared image type.`;
  if (reason === 'decode-failed') return `“${name}” was not added because the browser could not decode it as an image.`;
  if (reason === 'too-large') return `“${name}” was not added because each local reference must be 8 MB or smaller.`;
  if (reason === 'dimensions') return `“${name}” was not added because each edge must be 2,048 pixels or smaller.`;
  if (reason === 'duplicate') return `“${name}” was not added because the same local image is already referenced.`;
  if (reason === 'count-limit') return `“${name}” was not added because a Brief can contain at most 24 local references.`;
  if (reason === 'total-limit') return `“${name}” was not added because local references can use at most 32 MB in total.`;
  if (reason === 'busy') return `“${name}” was not checked because another local reference selection is still being verified.`;
  return `“${name}” was not added because its bytes could not be read.`;
}

function References({ references, setReferences, onAdmissionChange, onReview }: { references: Reference[]; setReferences: Dispatch<SetStateAction<Reference[]>>; onAdmissionChange: (pending: boolean) => void; onReview: (reference: Reference, trigger: HTMLElement) => void }) {
  const [feedback, setFeedback] = useState<string[]>([]);
  const [admitting, setAdmitting] = useState(false);
  const admissionActiveRef = useRef(false);
  const queuedBusyFeedbackRef = useRef<string[]>([]);
  const referencesRef = useRef(references);
  const addInputRef = useRef<HTMLInputElement>(null);
  const reviewButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => { referencesRef.current = references; }, [references]);
  const updateReferences = useCallback((update: (current: Reference[]) => Reference[]): void => {
    setReferences((current) => {
      const next = update(current);
      referencesRef.current = next;
      return next;
    });
  }, [setReferences]);
  const add = async (files: File[]): Promise<void> => {
    if (files.length === 0) return;
    if (admissionActiveRef.current) {
      const messages = files.map((file) => referenceFeedback(file.name, 'busy'));
      queuedBusyFeedbackRef.current.push(...messages);
      setFeedback((current) => [...current, ...messages]);
      return;
    }
    admissionActiveRef.current = true;
    setAdmitting(true);
    onAdmissionChange(true);
    const validated: Array<Readonly<{ file: File; result: Extract<ReferenceValidation, { ok: true }> }>> = [];
    const messages: string[] = [];
    try {
      for (const file of files) {
        const result = await validateReference(file);
        if (!result.ok) { messages.push(referenceFeedback(file.name, result.reason)); continue; }
        validated.push({ file, result });
      }
      const latest = referencesRef.current;
      const next = [...latest];
      const digests = new Set(latest.map((item) => item.digest));
      let totalBytes = latest.reduce((sum, item) => sum + item.byteLength, 0);
      for (const { file, result } of validated) {
        if (next.length >= MAX_REFERENCES) { URL.revokeObjectURL(result.url); messages.push(referenceFeedback(file.name, 'count-limit')); continue; }
        if (digests.has(result.digest)) { URL.revokeObjectURL(result.url); messages.push(referenceFeedback(file.name, 'duplicate')); continue; }
        if (totalBytes + result.byteLength > MAX_REFERENCE_TOTAL_BYTES) { URL.revokeObjectURL(result.url); messages.push(referenceFeedback(file.name, 'total-limit')); continue; }
        digests.add(result.digest);
        totalBytes += result.byteLength;
        next.push({ id: crypto.randomUUID(), role: 'mood', name: result.name, summary: result.summary, type: result.type, url: result.url, digest: result.digest, width: result.width, height: result.height, byteLength: result.byteLength });
      }
      if (next.length !== latest.length) updateReferences(() => next);
      setFeedback([...messages, ...queuedBusyFeedbackRef.current]);
      queuedBusyFeedbackRef.current = [];
    } finally {
      admissionActiveRef.current = false;
      setAdmitting(false);
      onAdmissionChange(false);
    }
  };
  const removeReference = (reference: Reference, index: number): void => {
    const focusId = references[index + 1]?.id ?? references[index - 1]?.id ?? null;
    updateReferences((current) => current.filter((item) => item.id !== reference.id));
    window.requestAnimationFrame(() => (focusId ? reviewButtonRefs.current.get(focusId) : addInputRef.current)?.focus({ preventScroll: true }));
  };
  const moveReference = (index: number, delta: -1 | 1): void => {
    updateReferences((current) => {
      const currentIndex = current.findIndex((item) => item.id === references[index]?.id);
      const nextIndex = currentIndex + delta;
      if (currentIndex < 0 || nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      [next[currentIndex], next[nextIndex]] = [next[nextIndex]!, next[currentIndex]!];
      return next;
    });
  };
  return <section aria-busy={admitting}><label className={(admitting ? 'cursor-wait opacity-60 ' : 'cursor-pointer ') + 'focus-ring-within inline-flex min-h-11 items-center rounded border border-control bg-input px-3 text-[13px] text-primary'}>{admitting ? 'Checking Local References…' : 'Add Local Reference'}<input accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={admitting} multiple onChange={(event) => { void add(Array.from(event.target.files ?? [])); event.currentTarget.value = ''; }} ref={addInputRef} type="file" /></label><p className="mt-2 text-[12px] text-secondary">PNG, JPEG, or WebP previews stay on this device. Up to 24 files and 32 MB total are allowed. V1 binds their digest and metadata; it does not visually analyze reference pixels.</p>{admitting ? <p className="mt-2 text-[12px] text-secondary" id="creative-studio-reference-admission-status" role="status">Wait for local reference verification to finish before continuing.</p> : null}{feedback.length > 0 ? <ul className="mt-2 space-y-2" role="status">{feedback.map((message) => <li className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary" key={message}>{message}</li>)}</ul> : null}<ul className="mt-4 space-y-2">{references.map((reference, index) => <li className="flex min-h-11 flex-wrap items-center gap-2 rounded border border-border bg-panel-raised p-2" key={reference.id}><img alt={`Reference preview: ${reference.name}`} className="h-10 w-10 shrink-0 rounded border border-border object-cover" src={reference.url} /><span className="min-w-28 flex-1 truncate text-[13px] text-primary">{reference.name}</span><label className="text-[12px] text-secondary">Role<select aria-label={`Role for ${reference.name}`} className="focus-ring ml-2 min-h-11 rounded border border-control bg-input px-2 text-primary" onChange={(event) => updateReferences((current) => current.map((item) => item.id === reference.id ? { ...item, role: event.target.value as StudioReferenceRoleV1 } : item))} value={reference.role}>{referenceRoles.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}</select></label><button aria-label={`Review ${reference.name}`} className="focus-ring min-h-11 px-2 text-[12px] text-secondary hover:bg-hover" onClick={(event) => onReview(reference, event.currentTarget)} ref={(element) => { if (element) reviewButtonRefs.current.set(reference.id, element); else reviewButtonRefs.current.delete(reference.id); }} type="button">Review</button><button aria-label={`Remove ${reference.name}`} className="focus-ring min-h-11 min-w-11 text-secondary hover:bg-hover" onClick={() => removeReference(reference, index)} type="button"><Trash2 className="mx-auto h-4 w-4" /></button><button aria-label={`Move ${reference.name} earlier`} className="focus-ring min-h-11 px-2 text-[12px] text-secondary disabled:opacity-40" disabled={index === 0} onClick={() => moveReference(index, -1)} type="button">Up</button><button aria-label={`Move ${reference.name} later`} className="focus-ring min-h-11 px-2 text-[12px] text-secondary disabled:opacity-40" disabled={index === references.length - 1} onClick={() => moveReference(index, 1)} type="button">Down</button></li>)}</ul></section>;
}

function ReferenceDialog({ reference, onOpenChange }: { reference: Reference | null; onOpenChange: (open: boolean) => void }) {
  const doneRef = useRef<HTMLButtonElement>(null);
  return <Dialog initialFocusRef={doneRef} onOpenChange={onOpenChange} open={reference !== null} overlayClassName="!z-[70]" surfaceClassName="!z-[71]" title="Review Reference">{reference ? <img alt={`Reference preview: ${reference.name}`} className="max-h-[50vh] w-full rounded border border-border object-contain" src={reference.url} /> : null}<p className="mt-3 text-[13px] text-secondary">{reference?.name} is a local reference only. Its bytes are not sent anywhere.</p><div className="mt-5 flex justify-end"><button className="focus-ring min-h-11 rounded border border-control px-4 text-[13px] text-primary" onClick={() => onOpenChange(false)} ref={doneRef} type="button"><Check className="mr-2 inline h-4 w-4" />Done</button></div></Dialog>;
}
