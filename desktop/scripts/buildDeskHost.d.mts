export const DESK_HOST_ENTRY: string;
export const DESK_HOST_OUT: string;
export const DESK_HOST_BUNDLE: string;
/** `bundle`: the file to start. `outside`: the modules it takes from Node. */
export function buildDeskHost(how: { readonly root: string; readonly out?: string; readonly tools?: string | null; readonly limits?: string | null }): Promise<{ readonly bundle: string; readonly outside: readonly string[]; readonly files: number; readonly bytes: number; readonly copied: number }>;
