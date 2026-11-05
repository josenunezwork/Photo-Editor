import type { GeneralImagePreparedModelContract } from './modelContract';

/**
 * Test view of what a prepared contract tells the model, independent of its prompt-cache layout: the role-static instructions plus the
 * per-turn guidance, and the task-stable plus per-turn metadata. Content assertions read these; layout assertions read the contract parts.
 */
export const modelText = (contract: GeneralImagePreparedModelContract): string => contract.turnGuidance ? `${contract.instructions} ${contract.turnGuidance}` : contract.instructions;
/** Typed like the JSON.parse it replaces in content assertions. */
export const modelMetadata = (contract: GeneralImagePreparedModelContract): ReturnType<typeof JSON.parse> => ({ ...JSON.parse(contract.metadata) as Record<string, unknown>, ...JSON.parse(contract.turnMetadata) as Record<string, unknown> });
export const modelMetadataText = (contract: GeneralImagePreparedModelContract): string => `${contract.metadata}\n${contract.turnMetadata}`;
