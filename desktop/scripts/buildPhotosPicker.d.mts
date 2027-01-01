export declare const PICKER_NAME: string;
export declare const PICKER_TARGET: string;
export type Run = (command: string, args: readonly string[]) => { status: number | null; stdout?: string };
export declare function pickerCompileArgs(source: string, output: string): string[];
export declare function findSwiftc(run: Run, platform?: NodeJS.Platform): string | null;
export declare function buildPhotosPicker(deps: {
  desktopDir: string;
  outDir: string;
  run: Run;
  platform?: NodeJS.Platform;
  strict?: boolean;
  log?: (line: string) => void;
}): { built: boolean; output?: string; reason?: 'no-swiftc' | 'compile-failed'; fatal?: boolean };
