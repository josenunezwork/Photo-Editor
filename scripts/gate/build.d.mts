export declare const ROLLDOWN_BY_DEFAULT: boolean;
export declare const ROLLDOWN_DEFAULT_REASON: string;
export declare const BUILD_HEAP_FLAG: string;
export declare function viteBin(root: string, name: 'vite' | 'rolldown-vite', exists?: (path: string) => boolean): string | null;
export declare function chooseBuilder(
  env: Record<string, string | undefined>,
  root: string,
  find?: (root: string, name: 'vite' | 'rolldown-vite') => string | null,
): { name: 'vite' | 'rolldown-vite'; bin: string | null; note: string };
