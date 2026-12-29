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

export async function decodeRecoveryPixelResourceAsync(input: DecodeRecoveryPixelResourceInput & { readonly transferInput?: boolean }): Promise<DecodedRecoveryPixelResource | null> {
  try {
    return decodeRecoveryPixelResource(input);
  } catch {
    return null;
  }
}
