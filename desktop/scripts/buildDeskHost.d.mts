export const DESK_HOST_ENTRY: string;
export const DESK_HOST_OUT: string;
export const DESK_HOST_BUNDLE: string;
/** `bundle`: the file to start. `question`: the thread beside it that checks what may go to Claude. `outside`: the modules it takes from Node. */
export function buildDeskHost(how: { readonly root: string; readonly out?: string; readonly tools?: string | null }): Promise<{ readonly bundle: string; readonly question: string; readonly outside: readonly string[]; readonly files: number; readonly bytes: number; readonly copied: number }>;
