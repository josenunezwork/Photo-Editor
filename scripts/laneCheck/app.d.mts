export interface AppDescription {
  readonly commit: string;
  readonly edited: readonly string[];
  readonly key: string;
  readonly name: string;
}

export interface BuiltApp extends AppDescription {
  readonly dir: string;
  readonly cached: boolean;
}

export function refuseHeldOut(path: unknown): unknown;
export function describeApp(root: string, ref?: string | null): AppDescription;
export function unpackSource(root: string, about: AppDescription, work: string): Promise<void>;
export function buildApp(root: string, ref: string | null, log: (message: string) => void): Promise<BuiltApp>;
export function serve(dir: string): Promise<{ readonly url: string; readonly stop: () => void }>;
