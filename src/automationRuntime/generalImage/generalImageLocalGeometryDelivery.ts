import type { GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { sameFrameSize } from '@/lib/automation/generalImage/framing';
import { LOCAL_FRAME_COPY } from '@/lib/automation/generalImage/localFrameCopy';
import { GENERAL_IMAGE_OPERATION_COPY as OPERATION_COPY } from '@/lib/automation/generalImage/operationPlanCopy';
import { PERSPECTIVE_STRAIGHTEN_COPY } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import type {
  GeneralImageCandidate, GeneralImageDelivery, GeneralImageDeliveryGateResult, GeneralImageJournalEntry, GeneralImageMeasurement,
  GeneralImagePixels, GeneralImageRequirement, GeneralImageTaskInput, GeneralImageTaskPhase, GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import { needsConnection } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY, generalImageUpscaleRefusal, issueGeneralImageUpscaleKeep, type GeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import { measureGeneralImageUpscale, type GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import { generalImageDeliveryGateError } from './generalImageBestEffortDelivery';
import { checkedGeneralImageDeliveryGateResult, generalImageDeliveryGateVetoCopy, GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY } from './generalImageWorkerDeliveryGate';
import { renderLocalUpscaleProgram, type LocalGeometryPlan } from './generalImageLocalGeometry';
import type { GeneralImageGateDisposition } from './generalImageTaskDelivery';
import type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';
import type { GeneralImageTaskLifecycle } from './generalImageTaskKeep';

interface LocalGeometryDeliveryPorts<RequestToken> {
  readonly view: () => GeneralImageTaskView;
  readonly input: () => GeneralImageTaskInput | null;
  readonly hasPendingDirection: () => boolean;
  readonly nextCandidateNumber: () => number;
  readonly retainDelivery: (taskId: string, candidateId: string) => void;
  readonly onRetainedFrame: GeneralImageTaskControllerOptions['onRetainedFrame'];
  readonly upscale: GeneralImageUpscaler | undefined;
  readonly framedCandidates: WeakMap<GeneralImagePixels, GeneralImageRetainedFrame>;
  readonly upscaleKeeps: WeakMap<GeneralImagePixels, GeneralImageUpscaleKeep>;
  readonly deliveryGate: NonNullable<GeneralImageTaskControllerOptions['deliveryPolicy']>['gate'];
  readonly markWorkerUsed: () => void;
  readonly rememberGate: (pixels: GeneralImagePixels, gate: GeneralImageDeliveryGateResult) => void;
  readonly lifecycle: GeneralImageTaskLifecycle;
  readonly live: (run: number) => boolean;
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly fail: (run: number, reason: 'planner-unsupported', text: string, phase: 'unsupported') => void;
  readonly waitIfHeld: (run: number, current: () => boolean) => Promise<boolean>;
  readonly beginRequest: () => RequestToken;
  readonly endRequest: (request: RequestToken) => void;
  readonly journal: (stage: GeneralImageJournalEntry['stage'], text: string, candidateId?: string, measurement?: GeneralImageMeasurement) => void;
  readonly armDeadline: (taskId: string) => void;
  readonly endDeadline: () => void;
  readonly candidateRequirements: (ids: readonly string[], candidateId: string) => readonly GeneralImageRequirement[];
  readonly deliveryOf: (candidate: GeneralImageCandidate, basis: GeneralImageDelivery['basis'], reason: string | null, pick: { gate: GeneralImageDeliveryGateResult; rank: readonly number[] }) => GeneralImageDelivery;
  readonly settledGate: (candidate: GeneralImageCandidate) => GeneralImageDeliveryGateResult;
  readonly deliveryGateDisposition: (candidate: GeneralImageCandidate, gate: GeneralImageDeliveryGateResult) => GeneralImageGateDisposition;
  readonly recordTask: (phase: GeneralImageTaskPhase) => void;
}

export function createGeneralImageLocalGeometryDelivery<RequestToken>(ports: LocalGeometryDeliveryPorts<RequestToken>) {
  const stageMeasuredFrame = ({ program, draft, marginsMissed }: Extract<LocalGeometryPlan, { kind: 'frame' }>, current: () => boolean) => {
    const { pixels, frame, measured, opaquePixels } = draft;
    const size = frame.requestedSize ?? pixels;
    const perspective = program.reframe.kind === 'perspective';
    const resize = frame.resizeSource !== undefined;
    const frameCopy = perspective
      ? frame.perspectiveFullView ? PERSPECTIVE_STRAIGHTEN_COPY.fullViewDraft : PERSPECTIVE_STRAIGHTEN_COPY.draft
      : LOCAL_FRAME_COPY.draft;
    const summary = frameCopy(size.width, size.height);
    const reviewSummary = perspective ? summary : measured.includes('subject-fill') ? LOCAL_FRAME_COPY.checkedPlacement : LOCAL_FRAME_COPY.checkedSize;
    const totalPixels = pixels.width * pixels.height;
    const source = ports.input()?.assets.find(asset => asset.role === 'source') ?? null;
    const measuredDelta = source && sameFrameSize(source, pixels) ? measureGeneralImageCandidate(source, pixels, null) : null;
    const requirementIds = Object.freeze(ports.view().requirements.map(requirement => requirement.id));
    const candidate: GeneralImageCandidate = Object.freeze({
      id: `candidate-${ports.nextCandidateNumber()}`,
      pixels,
      frame: frame.transform,
      ...(resize ? { resize: true as const } : {}),
      summary,
      reviewSummary,
      layerProgram: true,
      review: 'unreviewed',
      reviewRevision: ports.view().intentRevision,
      hardChecks: 'passed',
      requirementIds,
      // A request drawn here was read in full and its placement measured, so it is done unless the margins asked for were
      // out of reach; `review` still says nobody has looked at it. A correction is drawn alone from the photo and may
      // drop what came before.
      metRequirementIds: perspective || resize || !marginsMissed && program.intent[0]?.say === ports.input()?.goal ? requirementIds : [],
      ...(marginsMissed ? { verificationNotes: Object.freeze([LOCAL_FRAME_COPY.marginsMissed[marginsMissed]]) } : {}),
      measurement: Object.freeze(
        measuredDelta ?? { changedPixels: totalPixels, totalPixels, meanAbsoluteDelta: 0, maxOutsideMaskDelta: null, opaquePixels },
      ),
    });
    const gate: GeneralImageDeliveryGateResult = Object.freeze({ pass: true, failures: Object.freeze([]), measured });
    ports.rememberGate(pixels, gate);
    ports.framedCandidates.set(pixels, frame);
    ports.onRetainedFrame?.(pixels, frame);
    if (!current()) return null;
    ports.set({
      phase: 'reviewing',
      summary,
      experiments: Math.max(1, ports.view().experiments),
      layerProgram: program,
      steerEpoch: program.steerEpoch,
      candidates: Object.freeze([candidate]),
      selectedCandidateId: candidate.id,
    });
    return candidate;
  };

  const finishMeasuredDraft = (candidate: GeneralImageCandidate, current: () => boolean, accepted = false) => {
    if (!current()) return;
    const phase = accepted ? 'ready' : 'partial';
    const terminalReason = accepted ? 'accepted' : 'planner-complete';
    const summary = accepted ? candidate.reviewSummary : OPERATION_COPY.needsReview;
    ports.lifecycle.running = false;
    ports.endDeadline();
    ports.retainDelivery(ports.view().taskId!, candidate.id);
    ports.set({
      phase,
      terminalReason,
      summary,
      requirements: ports.candidateRequirements(candidate.metRequirementIds, candidate.id),
      delivery: ports.deliveryOf(candidate, accepted ? 'accepted' : 'best-effort', accepted ? null : terminalReason, {
        gate: ports.settledGate(candidate),
        rank: [],
      }),
      activeRequirementIds: [],
      selectedCandidateId: candidate.id,
      ...(accepted && (candidate.frame?.perspective || candidate.resize)
        ? { layerProgramVerdict: Object.freeze({ state: 'clean' as const, doubts: Object.freeze([]) }) } : {}),
      ...(accepted ? { incumbentCandidateId: candidate.id } : {}),
    });
    if (current()) ports.recordTask(phase);
  };

  const runLocalUpscale = async (plan: Extract<LocalGeometryPlan, { kind: 'upscale' }>, run: number) => {
    const captured = ports.input()!;
    const source = captured.assets.find(asset => asset.role === 'source')!;
    const binding = captured.binding!;
    const currentTaskId = ports.view().taskId!;
    const revision = ports.view().intentRevision;
    const controller = ports.lifecycle.abort!;
    const current = () =>
      ports.live(run) && ports.input() === captured && ports.view().taskId === currentTaskId && ports.view().intentRevision === revision && !ports.hasPendingDirection();
    const target = plan.program.reframe;
    const blocked =
      captured.assets.length !== 1
      || captured.areaEdit
      || captured.canonicalRegionKey
      || captured.canonicalRegion
      || captured.selectedMethods?.length
        ? UPSCALE_COPY.scope
        : generalImageUpscaleRefusal(source, target);
    if (blocked) {
      ports.fail(run, 'planner-unsupported', blocked, 'unsupported');
      return;
    }
    ports.armDeadline(currentTaskId);
    ports.set({ phase: 'experimenting', summary: UPSCALE_COPY.preparing, pendingPaidTurn: null, experiments: 1 });
    if (!current()) return;
    ports.journal('experiment', UPSCALE_COPY.preparing);
    if (!current()) return;
    const active = ports.beginRequest();
    try {
      const upscale =
        ports.upscale
        ?? (typeof document === 'undefined'
          ? null
          : (await import('@/ui/canvas/segmentation-lazy/localUpscaleRuntime')).upscaleGeneralImageOnDevice);
      if (!current()) return;
      if (!upscale) {
        ports.fail(run, 'planner-unsupported', UPSCALE_COPY.unavailable, 'unsupported');
        return;
      }
      const pixels = await renderLocalUpscaleProgram(plan, source, upscale, controller.signal);
      if (!current()) return;
      if (!pixels) {
        ports.fail(run, 'planner-unsupported', UPSCALE_COPY.unavailable, 'unsupported');
        return;
      }
      if (ports.view().holdRequested && !(await ports.waitIfHeld(run, current))) return;
      const fidelity = pixels.width === target.width && pixels.height === target.height ? measureGeneralImageUpscale(source, pixels) : null;
      if (!fidelity || fidelity.meanAbsoluteDelta > 12) {
        ports.fail(run, 'planner-unsupported', UPSCALE_COPY.fidelity, 'unsupported');
        return;
      }
      const { sharpnessRequested } = plan;
      const summary = UPSCALE_COPY.ready(target.width, target.height, sharpnessRequested);
      const ids = Object.freeze(ports.view().requirements.map(requirement => requirement.id));
      const candidate: GeneralImageCandidate = Object.freeze({
        id: `candidate-${ports.nextCandidateNumber()}`,
        pixels,
        upscale: true,
        layerProgram: true,
        summary,
        reviewSummary: summary,
        review: 'unreviewed',
        reviewRevision: revision,
        hardChecks: 'passed',
        requirementIds: ids,
        // Whether it is also sharper is not measured (`sharpnessUnverified`).
        metRequirementIds: !sharpnessRequested && plan.program.intent[0]?.say === captured.goal ? ids : [],
        measurement: Object.freeze({
          changedPixels: target.width * target.height,
          totalPixels: target.width * target.height,
          meanAbsoluteDelta: fidelity.meanAbsoluteDelta,
          maxOutsideMaskDelta: null,
          opaquePixels: fidelity.opaquePixels,
        }),
      });
      let gate: GeneralImageDeliveryGateResult = Object.freeze({
        pass: true,
        failures: Object.freeze([]),
        measured: Object.freeze(['upscale-source-fidelity']),
      });
      const deliveryGate = ports.deliveryGate;
      if (deliveryGate && captured.sharePreviews) {
        ports.markWorkerUsed();
        const checked = await Promise.resolve()
          .then(() =>
            deliveryGate(
              { ...candidate, pixels: fidelity.pixels },
              {
                taskId: currentTaskId,
                intentEpoch: revision,
                source,
                target: null,
                signal: controller.signal,
              },
            ),
          )
          .then(checkedGeneralImageDeliveryGateResult, generalImageDeliveryGateError);
        if (!current()) return;
        if (ports.deliveryGateDisposition(candidate, checked) === 'fail') {
          ports.fail(run, 'planner-unsupported', generalImageDeliveryGateVetoCopy(checked), 'unsupported');
          return;
        }
        gate = checked;
      }
      ports.rememberGate(pixels, gate);
      ports.upscaleKeeps.set(pixels, issueGeneralImageUpscaleKeep(binding, source, pixels));
      const unchecked = ports.deliveryGateDisposition(candidate, gate) === 'hold-people-unchecked';
      const delivered = unchecked ? Object.freeze({ ...candidate, reviewSummary: GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY }) : candidate;
      const phase = sharpnessRequested ? 'partial' : 'ready';
      const terminalReason = unchecked ? 'people-unchecked' : sharpnessRequested ? 'planner-complete' : 'accepted';
      ports.lifecycle.running = false;
      ports.endDeadline();
      ports.retainDelivery(currentTaskId, candidate.id);
      ports.set({
        phase,
        terminalReason,
        summary: delivered.reviewSummary,
        layerProgram: plan.program,
        steerEpoch: plan.program.steerEpoch,
        candidates: Object.freeze([delivered]),
        selectedCandidateId: candidate.id,
        activeRequirementIds: [],
        ...(sharpnessRequested ? { unmet: Object.freeze([UPSCALE_COPY.sharpnessUnverified]) } : {}),
        delivery: ports.deliveryOf(delivered, phase === 'partial' ? 'best-effort' : 'accepted', phase === 'partial' ? 'planner-complete' : null, {
          gate,
          rank: [],
        }),
      });
      if (!current()) return;
      ports.journal('review', delivered.reviewSummary, candidate.id, candidate.measurement);
      ports.recordTask(phase);
    } catch (error) {
      if (current()) ports.fail(run, 'planner-unsupported', needsConnection(error) ? MODEL_START_COPY.message : UPSCALE_COPY.unavailable, 'unsupported');
    } finally {
      ports.endRequest(active);
    }
  };

  return { stageMeasuredFrame, finishMeasuredDraft, runLocalUpscale };
}
