/**
 * Composes separate planner (`routine`, `repair`) and critic (`critic`, `expert-critic`) model providers behind one
 * `GeneralImageWorkerBackend`. Both providers are checked on status, closed together, and stamped onto each turn's
 * receipt; requests pass through uncloned so WeakMap-bound review and Python tool contexts stay intact.
 */
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { generalImageRouteProvider } from '@/lib/automation/generalImage/modelRouting';
import type {
  GeneralImageModelReceipt,
  GeneralImageModelRoutingPolicy,
  GeneralImagePlannerProviderId,
} from '@/lib/automation/generalImage/types';
import { bindHybridRoutingPolicy, createHybridRoutingPolicy } from './policyIdentity';
import type { GeneralImageWorkerBackend } from './service';

interface ResolvedHybridPolicies {
  readonly hybridPolicy: GeneralImageModelRoutingPolicy;
  readonly plannerPolicy: GeneralImageModelRoutingPolicy;
  readonly criticPolicy: GeneralImageModelRoutingPolicy;
  readonly ready: boolean;
}

function stampReceipt(
  receipt: GeneralImageModelReceipt,
  hybridPolicyId: string,
  provider: GeneralImagePlannerProviderId,
): GeneralImageModelReceipt {
  return { ...receipt, policyId: hybridPolicyId, provider };
}

/** Routes routine/repair turns to `planner` and critic/expert-critic turns to `critic`, keeping receipts per provider. */
export function createGeneralImageHybridBackend(
  options: Readonly<{ planner: GeneralImageWorkerBackend; critic: GeneralImageWorkerBackend }>,
): GeneralImageWorkerBackend {
  let cached: ResolvedHybridPolicies | null = null;

  const resolvePolicies = async (signal: AbortSignal): Promise<{
    readonly plannerStatus: Awaited<ReturnType<GeneralImageWorkerBackend['status']>>;
    readonly criticStatus: Awaited<ReturnType<GeneralImageWorkerBackend['status']>>;
    readonly resolved: ResolvedHybridPolicies;
  }> => {
    const [plannerStatus, criticStatus] = await Promise.all([
      options.planner.status(signal),
      options.critic.status(signal),
    ]);
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    const hybridPolicy = createHybridRoutingPolicy(plannerStatus.modelRouting, criticStatus.modelRouting);
    const ready = plannerStatus.providerReady && criticStatus.providerReady;
    const resolved: ResolvedHybridPolicies = Object.freeze({
      hybridPolicy,
      plannerPolicy: plannerStatus.modelRouting,
      criticPolicy: criticStatus.modelRouting,
      ready,
    });
    if (ready) cached = resolved;
    return { plannerStatus, criticStatus, resolved };
  };

  return {
    async status(signal) {
      const { plannerStatus, criticStatus, resolved } = await resolvePolicies(signal);
      // Collection sample selection and variant selection assume one homogeneous model policy; disable them in hybrid mode.
      const { collectionSelection: _collectionSelection, providerState: _plannerProviderState, engineProblem: _plannerEngineProblem, newerModels: plannerNewerModels = [], ...baseStatus } = plannerStatus;
      // A limited critic stops review turns as surely as a limited planner stops planning; report whichever is set.
      // When the hybrid is not ready, only the side that is not ready explains why; a ready side's advisory limit would mask it.
      const providerState = resolved.ready
        ? plannerStatus.providerState ?? criticStatus.providerState
        : (plannerStatus.providerReady ? undefined : plannerStatus.providerState) ?? (criticStatus.providerReady ? undefined : criticStatus.providerState);
      // A side that cannot serve names why (a missing tool or key); a ready side's problem would mask it.
      const engineProblem = (plannerStatus.providerReady ? undefined : plannerStatus.engineProblem) ?? (criticStatus.providerReady ? undefined : criticStatus.engineProblem);
      const newerModels = [...new Set([...plannerNewerModels, ...criticStatus.newerModels ?? []])];
      return {
        ...baseStatus,
        provider: resolved.hybridPolicy.plannerProvider,
        model: resolved.hybridPolicy.routine.model,
        providerReady: resolved.ready,
        modelRouting: resolved.hybridPolicy,
        ...(providerState ? { providerState } : {}),
        ...(engineProblem ? { engineProblem } : {}),
        ...(newerModels.length ? { newerModels } : {}),
      };
    },
    async propose(request, signal, deadlineAt) {
      if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      const route = request.routing.route;
      const isCritic = request.role === 'critic' && (route === 'critic' || route === 'expert-critic');
      const isPlanner = request.role === 'planner' && (route === 'routine' || route === 'repair');
      if (!isCritic && !isPlanner) {
        throw new GeneralImageModelTurnError('provider-refused');
      }
      const current = cached ?? (await resolvePolicies(signal)).resolved;
      if (!current.ready) {
        throw new GeneralImageModelTurnError('model-provider-unavailable');
      }
      if (request.routingPolicyId !== current.hybridPolicy.policyId) {
        throw new GeneralImageModelTurnError('provider-refused');
      }
      const targetBackend = isCritic ? options.critic : options.planner;
      const subPolicy = isCritic ? current.criticPolicy : current.plannerPolicy;
      const routeProvider = generalImageRouteProvider(current.hybridPolicy, route);
      bindHybridRoutingPolicy(request, current.hybridPolicy.policyId, subPolicy.policyId);
      try {
        const result = await targetBackend.propose(request, signal, deadlineAt);
        return {
          ...result,
          receipt: stampReceipt(result.receipt, current.hybridPolicy.policyId, routeProvider),
        };
      } catch (error) {
        if (error instanceof GeneralImageModelTurnError && error.receipt !== null) {
          throw new GeneralImageModelTurnError(
            error.reason,
            stampReceipt(error.receipt, current.hybridPolicy.policyId, routeProvider),
            error.detail,
            error.refusalCause,
            undefined,
            error.problem,
          );
        }
        throw error;
      }
    },
    ...(options.planner.imageEditWithOriginalReference
      ? { imageEditWithOriginalReference: (request, signal, reference) => options.planner.imageEditWithOriginalReference!(request, signal, reference) } satisfies Pick<GeneralImageWorkerBackend, 'imageEditWithOriginalReference'>
      : {}),
    ...(options.planner.imageEditMany
      ? { imageEditMany: (request, count, signal, onPartial) => onPartial ? options.planner.imageEditMany!(request, count, signal, onPartial) : options.planner.imageEditMany!(request, count, signal) } satisfies Pick<GeneralImageWorkerBackend, 'imageEditMany'>
      : {}),
    imageEdit: (request, signal, onPartial) => onPartial ? options.planner.imageEdit(request, signal, onPartial) : options.planner.imageEdit(request, signal),
    async warmup() {
      await Promise.all([options.planner.warmup?.(), options.critic.warmup?.()]);
    },
    async close() {
      const results = await Promise.allSettled([
        Promise.resolve().then(() => options.planner.close?.()),
        Promise.resolve().then(() => options.critic.close?.()),
      ]);
      const rejected = results.find(result => result.status === 'rejected');
      if (rejected && rejected.status === 'rejected') throw rejected.reason;
    },
  };
}
