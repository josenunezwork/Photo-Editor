/**
 * Compile-time Agent Run boundary. The UI ships by default; the local
 * companion is deliberately limited to an explicitly enabled dev server.
 */
export function resolveAgentRunBuildFlags(
  command: 'serve' | 'build',
  environment: Readonly<Record<string, string | undefined>>,
): Readonly<{ __AGENT_RUNS__: boolean; __LOCAL_AI_COMPANION__: boolean }> {
  return Object.freeze({
    __AGENT_RUNS__: environment.GIMPSHOP_AGENT_RUNS !== '0',
    __LOCAL_AI_COMPANION__:
      command === 'serve' && environment.GIMPSHOP_LOCAL_AI === '1',
  });
}
