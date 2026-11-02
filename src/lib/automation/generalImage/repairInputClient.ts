import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseGeneralImageRepairActivation, parseGeneralImageRepairActivationRequest } from './repairInputProtocol';
import type { GeneralImageRepairActivationRequest, GeneralImageRepairActivation } from './repairInputTypes';

/** Only the paired activation endpoint can register a one-use REPAIR input; parsed DTOs carry no authority. */
export function createGeneralImageRepairInputClient(request: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>) {
  const budget = { maxDepth: 12, maxNodes: 3000, maxStringCodeUnits: 400000, maxUtf8Bytes: 1000000 };
  return {
    async activateRepairInput(input: GeneralImageRepairActivationRequest, signal: AbortSignal): Promise<GeneralImageRepairActivation> {
      const sent = parseGeneralImageRepairActivationRequest(input);
      if (!sent) throw new Error('Invalid reviewed repair activation.');
      if (signal.aborted) throw new DOMException('Repair activation cancelled.', 'AbortError');
      const result = parseGeneralImageRepairActivation(await request('repair-input/activate', sent, signal));
      if (!result) throw new Error('The image worker returned an invalid repair activation.');
      for (const key of Object.keys(sent) as (keyof typeof sent)[]) {
        if (canonicalStableJson(sent[key], budget) !== canonicalStableJson(result[key], budget)) throw new Error('The image worker returned a substituted repair activation.');
      }
      if (signal.aborted) throw new DOMException('Repair activation cancelled.', 'AbortError');
      return result;
    },
  };
}
