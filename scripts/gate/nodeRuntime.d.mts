export function qualifiedNodeVersion(root: string): string;
export function findInstalledNode(
  version: string,
  options?: { readonly home?: string; readonly probe?: (binary: string) => string | null },
): string | null;
export function resolveQualifiedNodeAction(options: {
  readonly currentVersion: string;
  readonly requiredVersion: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly findNode?: (version: string) => string | null;
  readonly label?: string;
}):
  | { readonly kind: 'ok' }
  | { readonly kind: 'reexec'; readonly nodePath: string; readonly pathPrefix: string }
  | { readonly kind: 'error'; readonly message: string };
export function ensureQualifiedNode(options: {
  readonly root: string;
  readonly scriptPath: string;
  readonly argv: string[];
  readonly label?: string;
}): { readonly reexeced: boolean; readonly status: number };
