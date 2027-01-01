import type { BuildOptions } from 'esbuild';

export declare const ENGINE_ENTRY: string;
export declare const ENGINE_BUNDLE: string;
export declare const ENGINE_OUT: string;
export declare const ENGINE_BANNER: string;
export declare function isHoldoutPath(value: unknown): boolean;
export declare function isExcluded(path: string): boolean;
export declare function engineFiles(tracked: readonly string[]): string[];
export interface EngineCopy { from: string; to: string }
export declare function engineLayout(root: string, files: readonly string[]): { out: string; bundle: string; copies: EngineCopy[]; workers: EngineCopy[] };
export declare function engineBuildOptions(root: string, entry?: EngineCopy): BuildOptions;
export declare function importWarnings<Warning extends { id: string; text: string }>(warnings: readonly Warning[]): Warning[];
