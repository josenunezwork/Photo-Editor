export const PYTHON_ENV_VAR: 'ENGINE_GUARD_PYTHON';
export const PYTHON_CANDIDATES: readonly string[];

export interface ResolveIsolatedPythonOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly candidates?: readonly string[];
  readonly probe?: (candidate: string, env?: NodeJS.ProcessEnv) => string | null;
  readonly useCache?: boolean;
}

export function probeIsolatedPython(candidate: string, env?: NodeJS.ProcessEnv): string | null;
export function clearPythonResolutionCache(): void;
export function resolveIsolatedPython(options?: ResolveIsolatedPythonOptions): string;
