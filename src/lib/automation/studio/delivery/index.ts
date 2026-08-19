/**
 * DT7 delivery matrix (Designer Team program, ADR 0043).
 *
 * Zero-authority data and pure arithmetic: catalogue,
 * reflow, per-size compile, production manifest, export queue and handoff
 * writers. Nothing here publishes, and importing it grants nothing.
 *
 * Not re-exported from `studio/index.ts`: that barrel is the shipped V1 Studio
 * surface, and pulling the delivery graph into it would drag the V2 compiler
 * into every module that wants a studio receipt type.
 */
export * from './deliverableCatalogue';
export * from './reflowSpecV2';
export * from './reflowV2';
export * from './deliveryPlan';
export * from './productionManifest';
export * from './deliveryPublication';
export * from './deliveryExport';
export * from './svgHandoff';
export * from './tokensHandoff';
