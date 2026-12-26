import { isGeneralImageUpstreamSafetyOrPolicyBlock } from '@/lib/automation/generalImage/imageReceipt';
import type { GeneralImageProvider, GeneralImageProviderRefusal } from '@/lib/automation/generalImage/imageProviderRefusal';
import { parseGeneralImageImageServiceDescriptor } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure, isImageNoRoomRefusal, isImageQuotaRefusal } from './imageServiceFailure';
import type { GeneralImageImageService } from './mixedBackend';

export const IMAGE_PROVIDER_COOLDOWN_MS = 15 * 60_000;
/** A service that is only full for the moment is asked again soon. */
export const IMAGE_NO_ROOM_COOLDOWN_MS = 90_000;

const dispatchRefusals = new WeakMap<ImageServiceFailure, GeneralImageProviderRefusal>();
export function imageProviderDispatchRefusal(failure: ImageServiceFailure): GeneralImageProviderRefusal | undefined {
  return dispatchRefusals.get(failure);
}

function refusalReason(error: ImageServiceFailure): GeneralImageProviderRefusal['reason'] | null {
  // A subscription can be full or used up before anything leaves; its marked refusal rests the provider either way.
  if (isImageNoRoomRefusal(error)) return error.dispatch === 'unknown' ? null : 'no-room';
  if (error.dispatch === 'notSent' && isImageQuotaRefusal(error)) return 'quota';
  if (error.dispatch !== 'sent' || error.kind === 'content' || isGeneralImageUpstreamSafetyOrPolicyBlock(error.receipt?.upstreamFailure)) return null;
  if (error.kind === 'billing') return 'billing';
  if (isImageQuotaRefusal(error)) return 'quota';
  return error.receipt?.usageStatus === 'not-billed-provider-docs' && error.receipt.chargedMicros === 0 ? 'not-billed' : null;
}

type ImageRoute = Readonly<{ provider: GeneralImageProvider; service: GeneralImageImageService }>;

export function createImageProviderFallback(
  providers: readonly GeneralImageProvider[],
  createService: (provider: GeneralImageProvider, observe: (error: unknown) => void) => GeneralImageImageService,
  now = Date.now,
) {
  const cooling = new Map<GeneralImageProvider, { refusal: GeneralImageProviderRefusal; until: number }>();
  const cooldown = (provider: GeneralImageProvider) => {
    const entry = cooling.get(provider);
    if (entry && entry.until > now()) return entry.refusal;
    if (entry) cooling.delete(provider);
    return undefined;
  };
  const observe = (provider: GeneralImageProvider, error: unknown): void => {
    if (!(error instanceof ImageServiceFailure)) return;
    const knownRefusal = dispatchRefusals.get(error);
    if (knownRefusal && cooldown(provider) === knownRefusal) return;
    const reason = refusalReason(error);
    if (!reason) return;
    const refusal = { provider, reason };
    cooling.set(provider, { refusal, until: now() + (reason === 'no-room' ? IMAGE_NO_ROOM_COOLDOWN_MS : IMAGE_PROVIDER_COOLDOWN_MS) });
    // A failure that sent nothing carries no refusal: the wire refuses that pair.
    if (error.dispatch === 'sent') dispatchRefusals.set(error, refusal);
  };
  const routes: readonly ImageRoute[] = providers.map(provider => ({
    provider,
    service: createService(provider, error => observe(provider, error)),
  }));

  /**
   * The first service in order that is not resting. In an order with agy, a running task names the service it was
   * approved for and keeps it, on an exact match only, when an earlier one is back from its rest; if that service cannot
   * take it, the answer is the usual one.
   */
  async function resolve(signal: AbortSignal, approvedService?: unknown) {
    const approved = approvedService && providers.includes('agy') ? parseGeneralImageImageServiceDescriptor(approvedService) : null;
    const own = approved && await available(routes.filter(route => route.provider === approved.provider), signal);
    return own && JSON.stringify(own.descriptor) === JSON.stringify(approved) ? own : available(routes, signal);
  }

  async function available(candidates: readonly ImageRoute[], signal: AbortSignal) {
    for (const route of candidates) {
      signal.throwIfAborted();
      if (cooldown(route.provider)) continue;
      try {
        const descriptor = parseGeneralImageImageServiceDescriptor(await route.service.status(signal));
        if (!cooldown(route.provider) && descriptor?.provider === route.provider) return { ...route, descriptor };
      } catch (error) {
        if (signal.aborted) throw error;
      }
    }
    return null;
  }

  async function dispatch<T>(request: Pick<GeneralImageServiceRequest, 'imageService' | 'maxCostMicros' | 'cropOnly'>, signal: AbortSignal, run: (service: GeneralImageImageService) => Promise<T>): Promise<T> {
    const route = await resolve(signal, request.imageService).catch(() => { throw new ImageServiceFailure('unknown', 'notSent'); });
    if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
    // Status can change after the worker admitted this task and reserved its spend. Only the exact consent may dispatch.
    const disclosed = parseGeneralImageImageServiceDescriptor(request.imageService);
    if (!route || cooldown(route.provider) || JSON.stringify(disclosed) !== JSON.stringify(route.descriptor)) {
      throw new ImageServiceFailure('model-unavailable', 'notSent');
    }
    const { maxCostMicros } = request;
    const configuredCeiling = route.descriptor.maxCostMicrosPerCall;
    const ceilingAllowed = request.cropOnly === true
      ? Number.isSafeInteger(maxCostMicros) && maxCostMicros > 0 && maxCostMicros <= configuredCeiling
      : maxCostMicros === configuredCeiling;
    if (!ceilingAllowed) {
      throw new ImageServiceFailure('model-unavailable', 'notSent');
    }
    try { return await run(route.service); }
    catch (error) { observe(route.provider, error); throw error; }
  }

  const reference = routes.find(route => route.service.imageEditWithOriginalReference)?.service;
  const service: GeneralImageImageService = {
    async status(signal, approvedService) {
      const route = await resolve(signal, approvedService);
      if (!route) throw new ImageServiceFailure('model-unavailable', 'notSent');
      return route.descriptor;
    },
    imageEdit: (request, signal, onPartial) => dispatch(request, signal, adapter => adapter.imageEdit(request, signal, onPartial)),
    ...(routes.some(route => route.service.imageEditMany) ? {
      imageEditMany: (request, count, signal, onPartial) => dispatch(request, signal, adapter => {
        if (!adapter.imageEditMany) throw new ImageServiceFailure('model-unavailable', 'notSent');
        return adapter.imageEditMany(request, count, signal, onPartial);
      }),
    } : {}),
    // A direct picture is priced for its own call, below the service's ceiling, as a crop is.
    ...(routes.some(route => route.service.directPicture) ? {
      directPicture: (request, signal) => dispatch({ imageService: request.imageService, maxCostMicros: request.maxCostMicros, cropOnly: true }, signal, adapter => {
        if (!adapter.directPicture) throw new ImageServiceFailure('model-unavailable', 'notSent');
        return adapter.directPicture(request, signal);
      }),
    } : {}),
    ...(reference?.originalReferenceCapability ? { originalReferenceCapability: () => reference.originalReferenceCapability!() } : {}),
    ...(reference ? {
      imageEditWithOriginalReference: (request, signal, call) => dispatch(request, signal, adapter => {
        if (!adapter.imageEditWithOriginalReference) throw new ImageServiceFailure('model-unavailable', 'notSent');
        return adapter.imageEditWithOriginalReference(request, signal, call);
      }),
    } : {}),
  };
  return {
    service,
    refusal: (activeProvider: string | undefined) => {
      for (const provider of providers) {
        const refusal = cooldown(provider);
        if (refusal && provider !== activeProvider) return refusal;
      }
      return undefined;
    },
  };
}
