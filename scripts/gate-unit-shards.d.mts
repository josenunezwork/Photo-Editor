export interface UnitInventoryRow { file: string; projectName?: string }
export interface ShardCapacity { source: number; process: number; parallel: boolean }
export interface UnitShard { id: string; files: string[]; browser: boolean }
export function shardCapacity(cores: number, memory: number, sourceWorkers: number): ShardCapacity;
export function balanceFiles(files: string[], count: number, durations?: Record<string, number>): string[][];
export function planUnitShards(inventory: UnitInventoryRow[], selected: string[], capacity: ShardCapacity, source: (file: string) => string, durations?: Record<string, number>): UnitShard[];
export function validateUnitReport(report: string, expected: string[], root: string): void;
export function loadUnitDurations(root: string): Record<string, number>;
export function retainUnitDurations(root: string, reports: string[]): void;
