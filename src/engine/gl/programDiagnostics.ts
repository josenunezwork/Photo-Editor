/** Opt-in development measurements share the compositor performance clock. */
export interface ProgramTiming {
  key: string;
  issuedAt: number;
  issueMs: number;
  statusMs: number;
  firstDrawMs: number | null;
}

export interface FrameTiming {
  startedAt: number;
  submittedAt: number;
  cpuMs: number;
  revision: number | null;
}

export const programDiagnostics = {
  enabled: false,
  programs: [] as ProgramTiming[],
  frames: [] as FrameTiming[],
  warmup: null as { queued: number; pending: boolean; programs: ReadonlyArray<{ key: string; state: string }> } | null,
};

export function startProgramTiming(key: string): ProgramTiming | undefined {
  if (!import.meta.env.DEV || !programDiagnostics.enabled) return;
  const timing: ProgramTiming = { key, issuedAt: performance.now(), issueMs: 0, statusMs: 0, firstDrawMs: null };
  programDiagnostics.programs.push(timing);
  if (programDiagnostics.programs.length > 256) programDiagnostics.programs.shift();
  return timing;
}

export function recordFrameTiming(startedAt: number, revision: number | null): void {
  if (!import.meta.env.DEV || !programDiagnostics.enabled) return;
  const submittedAt = performance.now();
  programDiagnostics.frames.push({ startedAt, submittedAt, cpuMs: submittedAt - startedAt, revision });
  if (programDiagnostics.frames.length > 256) programDiagnostics.frames.shift();
}
