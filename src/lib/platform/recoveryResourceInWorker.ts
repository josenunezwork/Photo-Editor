import type {
  DecodeRecoveryPixelResourceOutcome,
  VerifyRecoveryPixelResourceOutcome,
} from './recoveryResourceClient';
import {
  decodeRecoveryPixelResource, encodeRecoveryPixelResource,
  type DecodedRecoveryPixelResource, type DecodeRecoveryPixelResourceInput, type EncodedRecoveryPixelResource, type EncodeRecoveryPixelResourceInput,
} from './recoveryResourceCodec';

/**
 * What `recoveryResourceClient` comes to inside a worker, where its own workers cannot start and it always runs the codec in
 * place. Worker builds take this file for it (`sharedCodecWorkersInWorkerPass`), so no worker carries the unused pool.
 */
export async function encodeRecoveryPixelResourceAsync({ transferInput, ...input }: EncodeRecoveryPixelResourceInput & { readonly transferInput?: boolean }): Promise<EncodedRecoveryPixelResource> {
  // A result stored raw is the input itself, so a caller that keeps its pixels gets a copy.
  return encodeRecoveryPixelResource(transferInput ? input : { ...input, pixels: input.pixels.slice() });
}

export async function decodeRecoveryPixelResourceOutcomeAsync(
  input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<DecodeRecoveryPixelResourceOutcome> {
  try {
    const decoded = decodeRecoveryPixelResource(input);
    return decoded ? { status: 'ok', decoded } : { status: 'corrupt' };
  } catch {
    return { status: 'corrupt' };
  }
}

export async function decodeRecoveryPixelResourceAsync(input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean }): Promise<DecodedRecoveryPixelResource | null> {
  const outcome = await decodeRecoveryPixelResourceOutcomeAsync(input);
  return outcome.status === 'ok' ? outcome.decoded : null;
}

export async function verifyRecoveryPixelResourceAsync(
  input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<VerifyRecoveryPixelResourceOutcome> {
  const outcome = await decodeRecoveryPixelResourceOutcomeAsync(input);
  return outcome.status === 'ok' ? 'ok' : 'corrupt';
}
