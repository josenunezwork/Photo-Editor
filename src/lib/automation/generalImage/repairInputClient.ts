import { parseGeneralImageLocalRepairActivation, parseGeneralImageLocalRepairActivationRequest } from './localRepairInputProtocol';
import type { GeneralImageLocalRepairActivationRequest, GeneralImageLocalRepairActivation } from './localRepairInputTypes';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseGeneralImageRepairActivation, parseGeneralImageRepairActivationRequest } from './repairInputProtocol';
import type { GeneralImageRepairActivationRequest, GeneralImageRepairActivation } from './repairInputTypes';

/** Only the paired activation endpoint can register a one-use REPAIR input; parsed DTOs carry no authority. */
export function createGeneralImageRepairInputClient(request: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>) {
  const budget = { maxDepth: 12, maxNodes: 3000, maxStringCodeUnits: 400000, maxUtf8Bytes: 1000000 };
  async function activate<Request extends GeneralImageRepairActivationRequest | GeneralImageLocalRepairActivationRequest, Result extends Request>(input: Request, signal: AbortSignal, path: string, parseRequest: (value: unknown) => Request | null, parseResult: (value: unknown) => Result | null): Promise<Result> {
    const sent = parseRequest(input);
    if (!sent) throw new Error('Invalid reviewed repair activation.');
    if (signal.aborted) throw new DOMException('Repair activation cancelled.', 'AbortError');
    const result = parseResult(await request(path, sent, signal));
    if (!result) throw new Error('The image worker returned an invalid repair activation.');
    for (const key of Object.keys(sent) as (keyof Request)[]) {
      if (canonicalStableJson(sent[key], budget) !== canonicalStableJson(result[key], budget)) throw new Error('The image worker returned a substituted repair activation.');
    }
    if (signal.aborted) throw new DOMException('Repair activation cancelled.', 'AbortError');
    return result;
  }
  return {
    activateRepairInput(input: GeneralImageRepairActivationRequest, signal: AbortSignal): Promise<GeneralImageRepairActivation> {
      return activate(input, signal, 'repair-input/activate', parseGeneralImageRepairActivationRequest, parseGeneralImageRepairActivation);
    },
    activateLocalRepairInput(input: GeneralImageLocalRepairActivationRequest, signal: AbortSignal): Promise<GeneralImageLocalRepairActivation> {
      return activate(input, signal, 'repair-input/local-activate', parseGeneralImageLocalRepairActivationRequest, parseGeneralImageLocalRepairActivation);
    },
  };
}
