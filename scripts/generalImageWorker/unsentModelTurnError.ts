import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';

/**
 * A refusal the worker adapter can prove happened before any provider dispatch in the turn. The service releases its
 * hold, so a turn that may have been sent must never use this: its charge would vanish from the person's limit.
 */
export class UnsentModelTurnError extends GeneralImageModelTurnError {}

/** A refusal met while the turn was still being written for the provider. Only for code that runs before any attempt. */
export async function refusedBeforeSending<T>(build: () => Promise<T>): Promise<T> {
  try {
    return await build();
  } catch (error) {
    if (!(error instanceof GeneralImageModelTurnError) || error.receipt !== null) throw error;
    throw new UnsentModelTurnError(error.reason, null, error.detail, error.refusalCause, error.diagnostic, error.problem);
  }
}
