export declare const PRODUCT_NAME: string;
export declare const EXPECTED_FUSES: Readonly<Record<string, boolean>>;
export declare const VITE_CLI: string;
export declare const PACKER_FILES: readonly string[];
export declare const DESK_HOST_FILES: readonly string[];
export interface PackageStep {
  id: string;
  kind: 'guard' | 'run' | 'exists' | 'fuses' | 'launchservices' | 'no-builder' | 'no-updater' | 'single-instance' | 'report';
  paths?: string[];
  command?: string;
  args?: string[];
  cwd?: string;
  env?: Readonly<Record<string, string>>;
  expectJson?: boolean;
  requireChecks?: string[];
  path?: string;
  app?: string;
  binary?: string;
  engine?: string;
  expected?: Readonly<Record<string, boolean>>;
}
export interface SmokeLine { ok?: boolean; checks?: Readonly<Record<string, unknown>> }
export declare function isHoldoutPath(value: unknown): boolean;
export declare function packageEnv(base: Readonly<Record<string, string | undefined>>): Record<string, string>;
export declare function packagePlan(options: { root: string; desktopDir: string }): PackageStep[];
export declare function missingChecks(parsed: SmokeLine | null | undefined, required: readonly string[] | undefined): string[];
export declare function failedChecks(parsed: SmokeLine | null): string;
export declare function openArgs(app: string, stdoutPath: string, stderrPath: string): string[];
export declare function asarPaths(buffer: Buffer): string[] | null;
export declare function filesNaming(files: readonly string[], who: { readonly home: string; readonly account: string }, read: (file: string) => Buffer): string[];
export declare function updaterFindings(appFiles: readonly string[], asarFiles: readonly string[] | null): string[];
