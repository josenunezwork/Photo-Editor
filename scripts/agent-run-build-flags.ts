/**
 * Compile-time Agent Run boundary. The UI ships by default; the local
 * companion is deliberately limited to an explicitly enabled dev server; the
 * browser provider transports (ADR 0046) are limited to the agentic artifact.
 */
export function resolveAgentRunBuildFlags(
  command: 'serve' | 'build',
  environment: Readonly<Record<string, string | undefined>>,
): Readonly<{
  __AGENT_RUNS__: boolean;
  __LOCAL_AI_COMPANION__: boolean;
  __AGENTIC_PROVIDERS__: boolean;
}> {
  return Object.freeze({
    __AGENT_RUNS__: environment.GIMPSHOP_AGENT_RUNS !== '0',
    __LOCAL_AI_COMPANION__:
      command === 'serve' && environment.GIMPSHOP_LOCAL_AI === '1',
    // Fail closed: anything other than the exact opt-in string leaves the
    // BYO-key browser transports dead-code-eliminated, which is what keeps the
    // standalone and hosted artifacts free of a provider endpoint string at all.
    __AGENTIC_PROVIDERS__: environment.VITE_AGENTIC_BUILD?.trim().toLowerCase() === 'true',
  });
}
