export const EXPECTED_ADDON_ABI: number;
export const DEFAULT_ADDON_PATH: string;
export const DEFAULT_BUILD_SCRIPT: string;
export const DEFAULT_SOURCE: string;
export const BUILD_TIMEOUT_MS: number;

export type ProbeResult = { ok: true } | { ok: false; reason: string };
export type ToolchainResult = { ok: true; prefix: string } | { ok: false; reason: string };
export interface BuildResult { status: number | null; timedOut: boolean; stderr: string }
export interface EnsureDeps {
  env: Record<string, string | undefined>;
  addonPath: string;
  buildScript: string;
  timeoutMs: number;
  probeAddon: (addonPath: string) => ProbeResult;
  isOlderThanSource: (addonPath: string) => boolean;
  findToolchain: (env: Record<string, string | undefined>) => ToolchainResult;
  runBuild: (buildScript: string, addonPath: string, prefix: string, timeoutMs: number) => BuildResult;
  log: (line: string) => void;
}
export type EnsureOutcome =
  | 'skipped-env' | 'ready' | 'built' | 'no-toolchain' | 'build-failed' | 'build-timeout' | 'built-unloadable' | 'error';

export function isSilenced(env: Record<string, string | undefined>): boolean;
export function probeAddonInChild(addonPath: string): ProbeResult;
export function addonOlderThanSource(addonPath: string): boolean;
export function findToolchainOnMachine(env: Record<string, string | undefined>): ToolchainResult;
export function runBuildScript(buildScript: string, addonPath: string, prefix: string, timeoutMs: number): BuildResult;
export function defaultDeps(): EnsureDeps;
export function ensureJpegTurbo(overrides?: Partial<EnsureDeps>): EnsureOutcome;
export function main(overrides?: Partial<EnsureDeps>): EnsureOutcome;
