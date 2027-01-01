export const DESK_HOST_ENTRY: string;
export const DESK_HOST_OUT: string;
export const DESK_HOST_BUNDLE: string;
/** `bundle`: the file to start. `question`: the thread beside it that checks what may go to Claude. `outside`: the modules they take from Node. For a test: `tools`, `limits` and `entry`. */
export function buildDeskHost(how: { readonly root: string; readonly out?: string; readonly tools?: string | null; readonly limits?: string | null; readonly entry?: string }): Promise<{ readonly bundle: string; readonly question: string; readonly outside: readonly string[]; readonly files: number; readonly bytes: number; readonly copied: number }>;
