/** Public names of the project record (ADR 0294, 0298). The page loads this with `import()`. */

// Key shape, validators and digest domains.
export * from './recordPrimitives';
// Where a photo is and what a look result was made from.
export * from './photoIdentity';
// The result basis, its two digests and what makes a result out of date.
export * from './resultBasis';
// Remembered choices, tied to the existing never-adjust and allowed-override tables.
export * from './rememberedFix';
// One measurement's result, the catalogue and readiness.
export * from './verifierResult';
// One stored evidence row per result and stage.
export * from './resultEvidence';
// Which taught steps changed a result, and the digest each has in the run's saved plan.
export * from './actedSteps';
// The append-only project record and its look counts.
export * from './recordEvents';
// The export rows: each file an export wrote, and its account.
export * from './exportEvents';
// Sent and spent rows for a group sent to the image engine.
export * from './engineSendEvents';
// Photo and run state machines, draft bytes and run limits.
export * from './lookStates';
// The spot-check sample.
export * from './sampleOrder';
// Photo features, photo latest, run bindings and record meta rows.
export * from './recordStores';
// The only reader and writer of the seven stores.
export * from './projectRecordDb';
// One evidence row from a stored look receipt.
export * from './lookEvidenceAdapter';
// Catch-up of a look run into the record, and the full-size row.
export * from './recorder';
// Removal of a project's rows at its permanent delete.
export * from './deleteProjectRecord';
// The page's one record handle.
export * from './projectRecordHandle';
// Which results stand in the first row, and the look counter of one result.
export * from './firstRowPolicy';
export * from './lookCounter';
// Which recorded choice of a photo stands.
export * from '@/lib/automation/project/decide/standingChoices';
// What the record says about repeated choices, and using and forgetting them.
export * from './rememberLedger';
export * from './applyRememberedFixes';
export * from './forgetRememberedFix';
