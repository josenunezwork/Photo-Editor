/**
 * Lazy first-use entrypoint for the `project-capability-v1` runtime.
 *
 * Nothing in the boot or install-precache module graph imports this module; future method-runner
 * and proof callers load the compiler and browser Worker sandbox through `loadCapabilityRuntime()`
 * only when a saved look carries custom capability steps.
 *
 * Fail direction: delegates all untrusted parsing, compilation, and sandbox errors fail-closed to
 * the underlying capability modules.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityProtocol.ts` defines the closed
 * capability contract.
 */
export type {
  CapabilityDefinition,
  CapabilityDefinitionInput,
  CapabilityInputKind,
  CapabilityLimits,
  CapabilityMaskSelfTest,
  CapabilityMeasurementSelfTest,
  CapabilityMeasurementSpec,
  CapabilityModelError,
  CapabilityOutputKind,
  CapabilityOutputValidation,
  CapabilityRegionBound,
  CapabilityRegionScope,
  CapabilitySandboxErrorCode,
  CapabilitySelfTest,
  CapabilityStage,
  CapabilityValidatedResult,
  CapabilityVerdictSelfTest,
} from './capabilityProtocol';

export type {
  CapabilityBrowserSandboxOptions,
  CapabilityBrowserSession,
  CapabilityExecutionMetrics,
  CapabilityMaskRunOutput,
  CapabilityPhotoInput,
  CapabilitySetRastersInput,
} from './capabilityBrowserSandbox';

export async function loadCapabilityRuntime() {
  const [protocol, compiler, std, browserSandbox] = await Promise.all([
    import('./capabilityProtocol'),
    import('./capabilityCompiler'),
    import('./capabilityStd'),
    import('./capabilityBrowserSandbox'),
  ]);
  return Object.freeze({
    ...protocol,
    ...compiler,
    ...std,
    ...browserSandbox,
  });
}
