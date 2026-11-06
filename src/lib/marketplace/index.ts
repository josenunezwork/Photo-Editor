/**
 * Marketplace-ready batch core: profiles, layout, the single resample and
 * white composite, the checker, set consistency, shadow presets and the
 * report schema. Pure TypeScript with no DOM, GL or I/O; the batch CLI and
 * the worker's Python cutout stage live outside `src/lib`.
 */
export * from './checker';
export * from './layout';
export * from './morphology';
export * from './profiles';
export * from './report';
export * from './resample';
export * from './setSummary';
export * from './shadowPresets';
export * from './subject';
export * from './types';
